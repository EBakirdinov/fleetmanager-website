import { useEffect, useState } from "react";
import {
  apiRoute, apiGetFleetLocations,
  type RouteSummary, type DeadheadOriginSource,
} from "../../lib/api";
import type { LoadMapPin } from "./LoadMap";

/**
 * Section 1's KPI strip: the routed figures, and the reading each one gets.
 *
 * The backend returns one object covering the whole strip (RoutingService),
 * so there is a single request behind all six cells rather than one per cell.
 * Everything here is formatting — what the strip shows is decided by what the
 * route call could compute, not by this module.
 *
 * Shared by the Add page and the control page: both render the same strip from
 * the same endpoint, and a second copy would be a second place to drift.
 */

export interface RouteKpis {
  emptyMiles:    string | null;
  loadedMiles:   string | null;
  totalMiles:    string | null;
  totalDuration: string | null;
  etaToPickup:   string | null;
  etaToDelivery: string | null;

  /** Second lines: each leg's share of the trip, and when an ETA lands. */
  emptyShare:    string | null;
  loadedShare:   string | null;
  etaPickupAt:   string | null;
  etaDeliveryAt: string | null;

  /**
   * How the figures were arrived at, or null while there is no answer yet.
   *
   * The strip prints this rather than leaving it implicit: `estimated` means
   * straight-line distance at an assumed speed, 15–25% under real road
   * miles, and a reader cannot tell that from the numbers themselves.
   */
  source:        RouteSummary["source"] | null;

  /**
   * Which provider produced the figures, named by the integration catalog.
   * Null under the estimate — there was no provider to name.
   */
  provider:      string | null;

  /**
   * The loaded route's encoded shape for the map, or null when there is
   * nothing measured to draw. Rides along in the KPI object so every page
   * that spreads the KPIs into Section 1 hands the map its line for free.
   */
  routePolyline: string | null;

  /** The deadhead leg's shape, drawn dashed. Null when it was estimated. */
  deadheadPolyline: string | null;
}

/**
 * What every estimated figure says for itself. One constant rather than three
 * copies: this line appears beside the KPI strip, the RPM cells and the Rate
 * & Cost header, and three wordings of the same caveat read as three
 * different caveats.
 *
 * It names the fix rather than the arithmetic — how far off the number is
 * matters less to the reader than what to switch on to stop seeing it.
 */
export const ESTIMATED_NOTE = "Approximate — enable Google APIs for exact mileage";

export const EMPTY_KPIS: RouteKpis = {
  emptyMiles: null, loadedMiles: null, totalMiles: null, totalDuration: null,
  etaToPickup: null, etaToDelivery: null,
  emptyShare: null, loadedShare: null, etaPickupAt: null, etaDeliveryAt: null,
  source: null, provider: null, routePolyline: null, deadheadPolyline: null,
};

export function toRouteKpis(r: RouteSummary | null): RouteKpis {
  if (!r) return EMPTY_KPIS;

  // The deadhead alone estimated while the loaded miles were routed. The
  // strip's pin still names the provider, so these two cells carry the
  // caveat themselves. When everything is estimated the pin already says so.
  const deadheadOnlyEst = r.source === "routed" && r.empty_source === "estimated";
  const est = deadheadOnlyEst ? " est." : "";

  return {
    emptyMiles:    r.empty_miles == null ? null : formatMiles(r.empty_miles) + est,
    loadedMiles:   formatMiles(r.loaded_miles),
    totalMiles:    formatMiles(r.total_miles) + est,
    totalDuration: formatDuration(r.duration_sec),
    etaToPickup:   r.eta_pickup_sec == null ? null : formatDuration(r.eta_pickup_sec),
    etaToDelivery: formatDuration(r.eta_delivery_sec),

    emptyShare:    share(r.empty_miles, r.total_miles),
    loadedShare:   share(r.loaded_miles, r.total_miles),
    etaPickupAt:   r.eta_pickup_sec == null ? null : formatArrival(r.eta_pickup_sec),
    etaDeliveryAt: formatArrival(r.eta_delivery_sec),

    source:        r.source,
    provider:      r.provider ?? null,
    routePolyline: r.polyline ?? null,
    deadheadPolyline: r.empty_polyline ?? null,
  };
}

/**
 * Whether the total — and every per-mile figure off it — is measured or
 * approximate. Estimated when the loaded route was, and also when only the
 * deadhead was: the total includes it.
 */
export function routeMilesSource(r: RouteSummary | null): RouteSummary["source"] | null {
  if (!r) return null;
  return r.source === "estimated" || r.empty_source === "estimated" ? "estimated" : r.source;
}

function formatMiles(mi: number): string {
  return `${Math.round(mi).toLocaleString()} mi`;
}

/**
 * "4h 20m" up to a day, "1d 8h" beyond it. Past a day the minutes are noise —
 * nobody plans a two-day run to the minute — and dropping them keeps the cell
 * to one line.
 */
function formatDuration(sec: number): string {
  const totalMin = Math.round(sec / 60);
  const days     = Math.floor(totalMin / 1440);
  const hours    = Math.floor((totalMin % 1440) / 60);
  const minutes  = totalMin % 60;

  if (days > 0)  return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

/**
 * Where a duration lands on the clock, counted from now — the question a
 * dispatcher actually asks of an ETA ("so what time does he get there?").
 */
function formatArrival(sec: number): string {
  const at = new Date(Date.now() + sec * 1000);
  // Composed from the two halves rather than one toLocaleString: that inserts
  // a comma before the time ("Sep 17, 2026, 8:45 PM"), which reads as a third
  // list item instead of a timestamp.
  const day  = at.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  const time = at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

  return `${day} ${time}`;
}

/** A leg's share of the trip. Silent when there is no trip to take a share of. */
function share(leg: number | null, total: number): string | null {
  if (leg == null || total <= 0) return null;

  return `${Math.round((leg / total) * 100)}% of total`;
}

// ─── Deadhead origin ─────────────────────────────────────────────────────────

/**
 * How each origin reads in the Deadhead cell — named, and unnamed.
 *
 * The second form exists because a point can arrive without a place: an ELD
 * that reports coordinates and no address string leaves us routing from
 * somewhere real that we cannot name, and "from  (truck position)" is worse
 * than saying only what we know.
 */
const ORIGIN_WORDING: Record<DeadheadOriginSource, { named: string; bare: string }> = {
  previous_load: { named: "prev. delivery",   bare: "from the previous delivery" },
  truck:         { named: "truck position",   bare: "from the truck's position" },
  manual:        { named: "set by dispatcher", bare: "from the origin set on this load" },
};

/**
 * The Deadhead cell's second line: the leg's share, and where it was measured
 * from.
 *
 * "8% of total · from Laredo, TX (prev. delivery Sep 9)". The share alone was
 * the whole hint until a load carried its own origin — and the share was never
 * the question being asked. "Is this figure measured from somewhere the truck
 * plausibly was on the day this load ran" is, and it is unanswerable unless
 * the cell says where and when.
 */
export function deadheadOriginHint(
  share:  string | null,
  label:  string | null,
  source: DeadheadOriginSource | null,
  at:     string | null,
): string | null {
  const parts: string[] = [];
  if (share) parts.push(share);

  if (source && label) {
    const when = at ? ` ${shortDate(at)}` : "";
    parts.push(`from ${label} (${ORIGIN_WORDING[source].named}${when})`);
  } else if (source) {
    parts.push(ORIGIN_WORDING[source].bare);
  }

  return parts.length === 0 ? null : parts.join(" · ");
}

/**
 * "Sep 9" from an ISO stamp, read off the date part rather than through the
 * Date constructor.
 *
 * A previous-delivery origin is dated midnight UTC, because it comes from a
 * DATE column. Handing that to `new Date()` in a browser west of UTC renders
 * the day before — so the day a load delivered would read as the day before it
 * delivered, for every user in North America.
 */
function shortDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return "";

  return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

// ─── Fetching ────────────────────────────────────────────────────────────────

/**
 * Route the load as it currently stands.
 *
 * Takes every stop in order, not just the ends: a load that collects, calls
 * somewhere in the middle and then delivers does not travel the direct line
 * between its first and last address, and the strip is where its mileage is
 * read off.
 *
 * All of them have to be pinned before there is anything to ask. Routing the
 * ones that happen to be geocoded would answer with a shorter trip than the
 * load is taking and show it as though it were the real figure — so a stop
 * still waiting on its address keeps the strip empty, and the hint under the
 * cells says which.
 *
 * The second argument is the deadhead origin, and it is the only way Deadhead
 * and ETA to Pickup can be filled in at all. On the control page that is the
 * point recorded on the load, not the truck's position now: the parameter is
 * still named `truck` because that is the key POST /api/route takes, and the
 * API deploys separately from this.
 *
 * Returns null while there is nothing to show, including when the map
 * integration is off: apiRoute answers 404 there and the hook stays quiet
 * rather than surfacing an error over a form the user is still filling in.
 */
export function useRouteSummary(
  stops:  (LoadMapPin | null | undefined)[],
  truck?: LoadMapPin | null,
): RouteSummary | null {
  const [summary, setSummary] = useState<RouteSummary | null>(null);

  const tLat = truck?.lat, tLng = truck?.lng;

  // The stop list is rebuilt on every render, so its identity is useless as a
  // dependency. Collapse it to the only thing the request depends on.
  const stopsKey = stops
    .map(s => (s?.lat == null || s?.lng == null ? "" : `${s.lat},${s.lng}`))
    .join("|");

  useEffect(() => {
    const coords = stopsKey.split("|");
    if (coords.length < 2 || coords.some(c => c === "")) {
      setSummary(null);
      return;
    }

    const routeStops = coords.map(c => {
      const [lat, lng] = c.split(",");
      return { lat: Number(lat), lng: Number(lng) };
    });

    let cancelled = false;
    // Debounced: an address typed a character at a time would otherwise bill
    // a routing request per keystroke once the stops are geocoded.
    const timer = setTimeout(() => {
      apiRoute(routeStops, tLat != null && tLng != null ? { lat: tLat, lng: tLng } : null)
        .then(r => { if (!cancelled) setSummary(r); })
        .catch(() => { if (!cancelled) setSummary(null); });
    }, 300);

    return () => { cancelled = true; clearTimeout(timer); };
  }, [stopsKey, tLat, tLng]);

  return summary;
}

/**
 * Where the assigned driver's truck is right now, from the fleet location
 * cache — the pin Section 1 draws for the truck.
 *
 * No longer the deadhead origin on the control page. That is recorded on the
 * load, because "where is this truck now" is the wrong question to ask of a
 * load that ran three weeks ago. Here it answers the question it is actually
 * good for: where to draw the tractor on the map.
 *
 * Matched on truck number where we have one, falling back to driver name. The
 * number is the better key — it is what the fleet cache is keyed on, while a
 * name match turns on the ELD and the local roster spelling it the same way.
 *
 * Silent on failure. Locations come from the ELD integration, so a fleet
 * without one simply has no truck pin, which is not an error state.
 */
export function useTruckPin(
  truckNumber: string | null | undefined,
  driverName?: string | null,
): LoadMapPin | null {
  const [pin, setPin] = useState<LoadMapPin | null>(null);

  useEffect(() => {
    if (!truckNumber && !driverName) { setPin(null); return; }

    let cancelled = false;
    apiGetFleetLocations()
      .then(items => {
        if (cancelled) return;
        const match = items.find(i =>
          (truckNumber && i.truckNumber === truckNumber)
          || (!truckNumber && driverName && i.driverName === driverName));
        setPin(match
          ? { lat: match.lat, lng: match.lng, label: match.truckNumber ?? match.driverName ?? "Truck" }
          : null);
      })
      .catch(() => { if (!cancelled) setPin(null); });

    return () => { cancelled = true; };
  }, [truckNumber, driverName]);

  return pin;
}
