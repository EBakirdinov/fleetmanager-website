import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ArrowLeft, ChevronRight, RefreshCw, Send } from "lucide-react";
import { Btn } from "../lib/ui";
import { captionCls } from "../lib/cells";
import {
  apiGetLoad, apiUpdateLoad, apiUpdateLoadStop, apiWeather, apiListBrokers, ApiError,
  type LoadItem, type LoadStopItem, type BrokerItem,
} from "../lib/api";
import { driverLabel } from "../lib/loads";
import { useRefData } from "../lib/data";
import { useAuth } from "../lib/auth";
import { isHidden, MODULES } from "../lib/permissions";

import BasicInfoSection, {
  type WeatherPreview, type DeadheadOrigin,
} from "../components/loads/BasicInfoSection";
import EditableSection from "../components/EditableSection";
import LoadSummaryStrip from "../components/loads/LoadSummaryStrip";
import PickupDetailsSection, {
  emptyPickupForm, pickupFormToStopPayload, type PickupFormState,
} from "../components/loads/PickupDetailsSection";
import DeliveryDetailsSection, {
  emptyDeliveryForm, deliveryFormToStopPayload, type DeliveryFormState,
} from "../components/loads/DeliveryDetailsSection";
import EquipmentSection, {
  emptyEquipmentForm, equipmentFormToPayload, type EquipmentFormState,
} from "../components/loads/EquipmentSection";
import { linesFromApi } from "../components/loads/accessorials";
import RateCostSection, {
  rateCostFormToPayload, type RateCostFormState,
} from "../components/loads/RateCostSection";
import BrokerSection, {
  emptyBrokerForm, brokerFormToPayload, type BrokerFormState,
} from "../components/loads/BrokerSection";
import NotesSection, {
  emptyNotesForm, notesFormToPayload, type NotesFormState,
} from "../components/loads/NotesSection";
import SendToDriverModal from "../components/loads/SendToDriverModal";
import StatusTimeline from "../components/loads/StatusTimeline";
import AdditionalInfoSection from "../components/loads/AdditionalInfoSection";
import DocumentsSection from "../components/loads/DocumentsSection";
import LoadDriverSection from "../components/driverInbox/LoadDriverSection";
import type { LoadMapPin } from "../components/loads/LoadMap";
import { toWeatherPreview } from "../components/loads/weatherPreview";
import { routeMilesSource, toRouteKpis, useRouteSummary, useTruckPin } from "../components/loads/routeSummary";

/**
 * Load control page — the detail view and the edit form in one.
 *
 * Sections run 1–9 here. The numbering is the page's, not the components':
 * Assignment (5 on the Add page) has no place on this page yet, and the
 * status rail is part of Route Overview rather than a section of its own, so
 * what remains closes up instead of leaving holes in the sequence.
 *
 * There is no separate read-only page. Each section renders the very same
 * component the Add page uses, wrapped in an EditableSection that holds a
 * draft and flips the section between reading and editing. Two consequences
 * worth stating, because they are the reason for the shape:
 *
 *   • A field added to a section shows up here, correctly, with no work.
 *   • Saves are per section and go to the endpoint that owns those fields —
 *     the stop sections PATCH their stop, everything else PATCHes the load.
 *     A dispatcher fixing a phone number never risks overwriting the rate
 *     someone else changed while the page was open.
 *
 * Stops are still the first pickup and the last delivery here, even on a load
 * the Add page built with more: editing one in place is a PATCH to a stop
 * that exists, while adding or dropping one after the fact needs POST and
 * DELETE routes that LoadStopController does not expose yet.
 */
export default function LoadEdit() {
  const { id }   = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();

  const [load,    setLoad]    = useState<LoadItem | null>(null);
  const { data: ref } = useRefData();
  const [loading, setLoading] = useState(true);
  const [error,   setError]   = useState<string | null>(null);
  const [sendOpen, setSendOpen] = useState(false);
  const [sendToast, setSendToast] = useState<string | null>(null);

  /**
   * Pins the user is producing right now by typing an address, before any
   * save. The saved stop's own coordinates are the fallback, so the map and
   * weather follow along while an address is being edited and snap back to
   * the record on refresh — the backend re-geocodes a stop when its address
   * changes, so after a save the two agree.
   */
  const [brokers, setBrokers] = useState<BrokerItem[]>([]);

  const [livePickupPin,   setLivePickupPin]   = useState<LoadMapPin | null>(null);
  const [liveDeliveryPin, setLiveDeliveryPin] = useState<LoadMapPin | null>(null);

  const [pickupWeather,   setPickupWeather]   = useState<WeatherPreview | null>(null);
  const [deliveryWeather, setDeliveryWeather] = useState<WeatherPreview | null>(null);

  const refresh = useCallback(async () => {
    if (!id) return;
    try {
      setLoad(await apiGetLoad(id));
      // The record is the truth again; drop the typed-ahead pins.
      setLivePickupPin(null);
      setLiveDeliveryPin(null);
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not load this record.");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { refresh(); }, [refresh]);

  // The directory, for the broker picker. Best-effort: a caller without the
  // brokers module still gets the load page, just without the picker's list.
  useEffect(() => {
    let cancelled = false;
    void apiListBrokers()
      .then(list => { if (!cancelled) setBrokers(list); })
      .catch(() => { /* picker stays empty */ });
    return () => { cancelled = true; };
  }, []);

  const pickupStop   = load ? firstStop(load, "pickup")  : null;
  const deliveryStop = load ? lastStop(load, "delivery") : null;

  const pickupPin   = livePickupPin   ?? pinOf(pickupStop);
  const deliveryPin = liveDeliveryPin ?? pinOf(deliveryStop);

  // Every stop in sequence — the trip the truck drives, which on a load that
  // calls somewhere in the middle is longer than the line between its ends.
  // The two the form can re-geocode take their live pin when there is one, so
  // editing an address re-routes against the new place rather than the saved
  // one. Stops without coordinates stay null: the route is then unmeasurable,
  // not shorter.
  const routePins = useMemo(
    () => (load?.stops ?? []).map(stop => {
      if (stop === pickupStop   && livePickupPin)   return livePickupPin;
      if (stop === deliveryStop && liveDeliveryPin) return liveDeliveryPin;

      return pinOf(stop);
    }),
    [load?.stops, pickupStop, deliveryStop, livePickupPin, liveDeliveryPin],
  );

  // Weather needs a place and a day, and answers with a four-day outlook
  // from that day. Window bounds sharpen it: with both set the response adds
  // a reading covering just the appointment hours.
  const pickupDate   = pickupStop?.date   ?? null;
  const pickupFrom   = pickupStop?.window_start ?? "";
  const pickupTo     = pickupStop?.window_end   ?? "";
  const deliveryDate = deliveryStop?.date ?? null;
  const deliveryFrom = deliveryStop?.window_start ?? "";
  const deliveryTo   = deliveryStop?.window_end   ?? "";
  const pickupLabel   = pickupStop?.address   ?? pickupPin?.label;
  const deliveryLabel = deliveryStop?.address ?? deliveryPin?.label;

  useEffect(() => {
    if (!pickupPin || !pickupDate) { setPickupWeather(null); return; }
    let cancelled = false;
    apiWeather(pickupPin.lat, pickupPin.lng, pickupDate, pickupFrom, pickupTo)
      .then(w => { if (!cancelled) setPickupWeather(toWeatherPreview(w, pickupLabel)); })
      .catch(() => { if (!cancelled) setPickupWeather(null); });
    return () => { cancelled = true; };
  }, [pickupPin?.lat, pickupPin?.lng, pickupDate, pickupFrom, pickupTo, pickupLabel]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!deliveryPin || !deliveryDate) { setDeliveryWeather(null); return; }
    let cancelled = false;
    apiWeather(deliveryPin.lat, deliveryPin.lng, deliveryDate, deliveryFrom, deliveryTo)
      .then(w => { if (!cancelled) setDeliveryWeather(toWeatherPreview(w, deliveryLabel)); })
      .catch(() => { if (!cancelled) setDeliveryWeather(null); });
    return () => { cancelled = true; };
  }, [deliveryPin?.lat, deliveryPin?.lng, deliveryDate, deliveryFrom, deliveryTo, deliveryLabel]); // eslint-disable-line react-hooks/exhaustive-deps

  // The truck pin answers "where is he now", which is a map question. Matched
  // on truck number where the load records one — that is the key the fleet
  // cache is built on — falling back to the driver's name.
  const assignedDriver = load?.driver ? driverLabel(load.driver) : null;
  const truckPin       = useTruckPin(load?.equipment?.truck_number ?? null, assignedDriver);

  // The deadhead is measured from the origin recorded on the load, which is a
  // different question and used to be answered with the line above. A load
  // picked up on the 9th and entered on the 30th was given the deadhead from
  // wherever its truck sat on the 30th — reported by the client, and the
  // reason these columns exist.
  const originPin = useMemo<LoadMapPin | null>(
    () => (load?.deadhead_origin_lat == null || load?.deadhead_origin_lng == null
      ? null
      : {
          lat:   load.deadhead_origin_lat,
          lng:   load.deadhead_origin_lng,
          label: load.deadhead_origin_label ?? "Deadhead origin",
        }),
    [load?.deadhead_origin_lat, load?.deadhead_origin_lng, load?.deadhead_origin_label],
  );

  // The routed figures behind Section 1's strip, the RPM cells under it, and
  // the per-mile hints in Rate & Cost.
  const route = useRouteSummary(routePins, originPin);
  const kpis  = toRouteKpis(route);

  if (loading) {
    return <Centered>Loading load…</Centered>;
  }
  if (error || !load) {
    return (
      <Centered>
        <div className="text-center">
          <p className="text-sm text-foreground">{error ?? "Load not found."}</p>
          <div className="mt-3">
            <Btn variant="outline" onClick={() => navigate("/loads")}>Back to loads</Btn>
          </div>
        </div>
      </Centered>
    );
  }

  const pickup   = pickupStop;
  const delivery = deliveryStop;
  const label    = load.reference_number || `#${load.id}`;

  // Saving a section then refetching keeps the page honest: the summary strip
  // and Additional Information are derived, and would otherwise sit stale
  // behind a section that just changed the numbers they derive from.
  const saveLoad = async (patch: Record<string, unknown>) => {
    await apiUpdateLoad(load.id, patch);
    await refresh();
  };
  // Section 1's deadhead origin. Three columns; the server stamps the
  // provenance and re-routes, and refresh() brings back what it recorded —
  // including the label, so the hint always describes the point the figure
  // was actually measured from.
  const saveOrigin = async (origin: DeadheadOrigin | null) =>
    saveLoad({
      deadheadOriginLat:   origin ? origin.lat   : null,
      deadheadOriginLng:   origin ? origin.lng   : null,
      deadheadOriginLabel: origin ? origin.label : null,
    });
  const saveStop = async (stop: LoadStopItem | null, patch: Record<string, unknown>) => {
    if (!stop) throw new Error("This load has no such stop yet — create it from the Add page.");
    await apiUpdateLoadStop(load.id, stop.id, patch);
    await refresh();
  };

  return (
    <div className="flex flex-col gap-3">
      {/* Page header */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-mono text-primary flex items-center gap-1.5">
            <Link to="/loads" className="hover:underline flex items-center gap-1">
              <ArrowLeft size={11} /> Loads
            </Link>
            <ChevronRight size={12} className="text-muted-foreground" />
            <span className="text-foreground">{label}</span>
          </div>
          <h1 className="text-lg font-semibold text-foreground mt-1">Load Details — {label}</h1>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <span className={`${captionCls} hidden sm:block`}>Sections save on their own</span>
          <Btn variant="outline" onClick={refresh}>
            <RefreshCw size={11} className="inline mr-1.5" /> Refresh
          </Btn>
          {/* Nothing to send to until the load has a driver. */}
          <Btn variant="primary" onClick={() => setSendOpen(true)} disabled={!load.driver}>
            <Send size={11} className="inline mr-1.5" /> Send to Driver
          </Btn>
        </div>
      </div>

      {/* §1 Route overview + the at-a-glance strip */}
      <div className="flex flex-col gap-3">
        <BasicInfoSection
          stops={[
            ...(pickupPin   ? [{ ...pickupPin,   kind: "pickup"   as const }] : []),
            ...(deliveryPin ? [{ ...deliveryPin, kind: "delivery" as const }] : []),
          ]}
          truck={truckPin}
          deadheadOriginLabel={load.deadhead_origin_label}
          deadheadOriginSource={load.deadhead_origin_source}
          deadheadOriginAt={load.deadhead_origin_at}
          onDeadheadOriginChange={saveOrigin}
          weather={[
            { label: "Pickup",   kind: "pickup",   data: pickupWeather   },
            { label: "Delivery", kind: "delivery", data: deliveryWeather },
          ]}
          aside={<StatusTimeline status={load.status} />}
          stopsAwaitingAddress={routePins.filter(p => !p).length}
          {...kpis}
        />
        <div className="bg-card border border-border rounded-lg overflow-hidden">
          <LoadSummaryStrip
            value={{
              reference:  load.reference_number,
              status:     load.status,
              rate:       load.rate === null || load.rate === undefined ? null : Number(load.rate),
              loadedMiles: route?.loaded_miles ?? null,
              totalMiles:  route?.total_miles  ?? null,
              milesSource: routeMilesSource(route),
              driverName: assignedDriver,
            }}
          />
        </div>
      </div>

      {/* §2 */}
      <EditableSection
        value={pickupFormOf(pickup)}
        onSave={draft => saveStop(pickup, pickupFormToStopPayload(draft))}
      >
        {(draft, patch) => (
          <PickupDetailsSection value={draft} onChange={patch} onGeocode={setLivePickupPin} />
        )}
      </EditableSection>

      {/* §3 */}
      <EditableSection
        value={deliveryFormOf(delivery)}
        onSave={draft => saveStop(delivery, deliveryFormToStopPayload(draft))}
      >
        {(draft, patch) => (
          <DeliveryDetailsSection value={draft} onChange={patch} onGeocode={setLiveDeliveryPin} />
        )}
      </EditableSection>

      {/* §4 — who the load is for. Before equipment and rate because the
          broker's terms, and its do-not-load flag, are what decide whether
          there is a load to spec at all. */}
      <EditableSection
        value={brokerFormOf(load)}
        onSave={draft => saveLoad(brokerFormToPayload(draft))}
      >
        {(draft, patch) => (
          <BrokerSection value={draft} onChange={patch} brokers={brokers} sectionNumber={4} />
        )}
      </EditableSection>

      {/* §5 */}
      <EditableSection
        value={equipmentFormOf(load)}
        onSave={draft => saveLoad(equipmentFormToPayload(draft))}
      >
        {(draft, patch) => <EquipmentSection value={draft} onChange={patch} sectionNumber={5} />}
      </EditableSection>

      {/* §6 and §7, half each — the same pairing the Add page makes, for the
          same reason: neither fills a page-wide row on its own. The ledger is
          a narrow column of figures with acres of empty band beside it, and
          the notes are three boxes that only need to be wide enough to write
          in. items-start so the collapsed ledger keeps its own height instead
          of stretching to match the notes beside it.

          Each half is its own EditableSection, so the one-section-at-a-time
          rule still holds: opening Notes leaves the ledger at rest. */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
        <EditableSection
          value={rateFormOf(load, ref?.accessorialPresets)}
          onSave={draft => saveLoad(rateCostFormToPayload(draft))}
        >
          {(draft, patch) => (
            <RateCostSection
              value={draft} onChange={patch} sectionNumber={6}
              totalMiles={route?.total_miles ?? null}
              milesSource={routeMilesSource(route)}
            />
          )}
        </EditableSection>

        {/* Stacked rather than three-up: a third of a half-width card is not
            a place to write a paragraph. */}
        <EditableSection
          value={notesFormOf(load)}
          onSave={draft => saveLoad(notesFormToPayload(draft))}
        >
          {(draft, patch) => (
            <NotesSection value={draft} onChange={patch} sectionNumber={7} columns={1} />
          )}
        </EditableSection>
      </div>

      {/* §8 — not wrapped in an EditableSection: an upload has nothing to
          draft. Choosing a file and then being asked to press Save only
          invites walking away believing it was kept, which is the same
          reasoning ImageUploadField gives for avatars. */}
      <DocumentsSection
        mode="live"
        sectionNumber={8}
        loadId={load.id}
        documents={load.documents ?? []}
        onChanged={refresh}
      />

      {/* §9 — the Driver Portal side of the load: messages and reports. */}
      {!isHidden(user, MODULES.drivers) && (
        <LoadDriverSection sectionNumber={9} loadId={load.id} driverId={load.driver?.id ?? null} />
      )}

      {/* §10 — provenance, so it stays last. */}
      <AdditionalInfoSection
        sectionNumber={10}
        value={{
          origin:      load.origin,
          destination: load.destination,
          totalMiles:  route?.total_miles ?? null,
          milesSource: routeMilesSource(route),
          companyName: load.company?.name,
          createdAt:   load.created_at,
          updatedAt:   load.updated_at,
        }}
      />

      <SendToDriverModal
        open={sendOpen}
        load={load}
        onClose={() => setSendOpen(false)}
        onSent={result => {
          // The dialog reports each channel itself; this is the one line the
          // page needs once the dialog is dismissed.
          const landed = [
            result.sent.email.ok ? "email" : null,
            result.sent.sms.ok ? "text" : null,
          ].filter(Boolean).join(" and ");
          setSendToast(`Load sent to the driver by ${landed}.`);
          setTimeout(() => setSendToast(null), 4000);
        }}
      />

      {sendToast && (
        <div className="fixed bottom-4 right-4 z-50 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-400 shadow-lg">
          {sendToast}
        </div>
      )}
    </div>
  );
}

// ─── API shape → section form state ─────────────────────────────────────────

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="bg-card border border-border rounded-lg py-16 flex items-center justify-center">
      <div className="text-sm text-muted-foreground">{children}</div>
    </div>
  );
}

/**
 * The run's two ends — the same pair the load caches into its own origin,
 * destination, pickup_date and delivery_date columns, and the same pair the
 * Add page routes between.
 *
 * It matters which one is picked once a load has more than two stops: the
 * first delivery of a three-drop run is a call on the way, not where the
 * freight ends up, and showing it here would put a different city in Delivery
 * Details than in the Destination the page reports two sections further down.
 * Stops arrive ordered by sequence, so first and last are travel order.
 */
function firstStop(load: LoadItem, type: string): LoadStopItem | null {
  return (load.stops ?? []).find(s => s.type === type) ?? null;
}

function lastStop(load: LoadItem, type: string): LoadStopItem | null {
  const stops = load.stops ?? [];
  for (let i = stops.length - 1; i >= 0; i--) {
    if (stops[i].type === type) return stops[i];
  }

  return null;
}

function pinOf(stop: LoadStopItem | null): LoadMapPin | null {
  if (!stop || stop.latitude == null || stop.longitude == null) return null;

  return { lat: stop.latitude, lng: stop.longitude, label: stop.facility_name ?? "" };
}

function pickupFormOf(stop: LoadStopItem | null): PickupFormState {
  if (!stop) return emptyPickupForm();

  return {
    facilityName:   stop.facility_name   ?? "",
    date:           stop.date            ?? "",
    address:        stop.address         ?? "",
    windowStart:    stop.window_start    ?? "",
    windowEnd:      stop.window_end      ?? "",
    contactPerson:  stop.contact_person  ?? "",
    hoursStart:     stop.hours_start     ?? "",
    hoursEnd:       stop.hours_end       ?? "",
    phone:          stop.phone           ?? "",
    schedulingType: stop.scheduling_type ?? "",
    references:     stop.references?.length ? stop.references : [""],
  };
}

function deliveryFormOf(stop: LoadStopItem | null): DeliveryFormState {
  if (!stop) return emptyDeliveryForm();

  return {
    facilityName:  stop.facility_name  ?? "",
    date:          stop.date           ?? "",
    address:       stop.address        ?? "",
    windowStart:   stop.window_start   ?? "",
    windowEnd:     stop.window_end     ?? "",
    contactPerson: stop.contact_person ?? "",
    phone:         stop.phone          ?? "",
    instructions:  stop.instructions   ?? "",
    references:    stop.references?.length ? stop.references : [""],
    podRequired:   stop.pod_required   ?? false,
    storeDc:       stop.store_dc       ?? "",
    schedulingType: stop.scheduling_type ?? "",
  };
}

/** Booleans arrive as true/false/null; the form speaks "yes"/"no"/"". */
const yesNo = (v?: boolean | null): "" | "yes" | "no" =>
  v === true ? "yes" : v === false ? "no" : "";

function equipmentFormOf(load: LoadItem): EquipmentFormState {
  return {
    ...emptyEquipmentForm(),
    loadType:       load.load_type         ?? "",
    trailerType:    load.trailer_type      ?? "",
    temperature:    load.temperature       ?? "",
    weightLbs:      load.weight_lbs == null ? "" : String(load.weight_lbs),
    palletsPieces:  load.pallets_pieces    ?? "",
    commodity:      load.commodity         ?? "",
    hazmat:         yesNo(load.hazmat),
    sealRequired:   yesNo(load.seal_required),
    strapsLoadBars: load.straps_load_bars  ?? "",
  };
}

/**
 * The breakdown is the stored lines laid over the full catalog, so every
 * named line is on screen whether or not this load has a row for it.
 */
function rateFormOf(load: LoadItem, presets?: Record<string, string>): RateCostFormState {
  return { lines: linesFromApi(load.accessorial_lines, presets) };
}

function brokerFormOf(load: LoadItem): BrokerFormState {
  return {
    ...emptyBrokerForm(),
    brokerId:         load.broker?.id ? String(load.broker.id) : "",
    brokerLoadNumber: load.broker_load_number ?? "",
  };
}

function notesFormOf(load: LoadItem): NotesFormState {
  return {
    ...emptyNotesForm(),
    specialInstructions: load.special_instructions ?? "",
    brokerNotes:         load.broker_notes         ?? "",
    internalComments:    load.internal_comments    ?? "",
  };
}
