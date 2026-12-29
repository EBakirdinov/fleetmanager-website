import type { LoadItem, DriverItem, LoadStopItem, BrokerItem } from "./api";

/**
 * The labels for `Load::STATUSES`, which `/api/data` serves as `loadStatuses`.
 *
 * The set is the API's and the labels are the UI's, the same split
 * `loadDocumentTypes` and the ledger's enums use. Every lookup falls through
 * to the raw value, which is what keeps a history entry written before the
 * lifecycle was renamed — `pending`, `assigned`, `in_transit` — readable
 * instead of blank.
 */
export const LOAD_STATUS_LABEL: Record<string, string> = {
  booked:    "Booked",
  active:    "Active",
  delivered: "Delivered",
  completed: "Completed",
  cancelled: "Cancelled",
};

export const LOAD_STATUS_COLOR: Record<string, string> = {
  booked:    "#f59e0b",
  active:    "#10b981",
  delivered: "#8b5cf6",
  completed: "#0ea5e9",
  cancelled: "#ef4444",
};

/**
 * What drivers and dispatchers call each `LoadDocument::TYPES` entry, which
 * `/api/data` serves as `loadDocumentTypes`. Shared by the load page and the
 * Driver Portal.
 */
export const LOAD_DOCUMENT_LABEL: Record<string, string> = {
  rate_confirmation: "Rate Confirmation",
  bol:               "Bill of Lading",
  pod:               "Proof of Delivery",
  lumper:            "Lumper Receipt",
  scale_ticket:      "Scale Ticket",
  fuel_receipt:      "Fuel Receipt",
  detention:         "Detention Paperwork",
  seal_photo:        "Seal Intact Photo",
  parking:           "Parking Receipt",
  other:             "Other",
};

export function driverLabel(d: DriverItem | LoadItem["driver"]): string {
  if (!d) return "—";
  const name = [d.first_name, d.last_name].filter(Boolean).join(" ");
  return name || `Driver #${d.id}`;
}

/**
 * The broker, as one line: "TQL (Total Quality Logistics)".
 *
 * `display_name` is the server-built "Name (DBA)" form — the same string the
 * broker picker and the rate confirmation print — so it wins, and the bare
 * `name` is only for a row that predates the DBA field. "—" rather than ""
 * when nothing tendered the load: a cell has to say that it is empty.
 */
export function brokerLabel(b: BrokerItem | null | undefined): string {
  if (!b) return "—";
  return b.display_name || b.name || `#${b.id}`;
}

/**
 * The number a load goes by in a list, as "BL-99812".
 *
 * The broker's own number leads because it is the number the other side of
 * the deal quotes — what their AP matches an invoice against, and what a
 * shipper's guard asks for at the gate. `reference_number` is this carrier's
 * internal number and stands in for a load nobody has tendered yet, so a row
 * entered before the paperwork landed still shows something rather than a
 * dash. `||` not `??`: an empty string has to fall through too.
 */
export function loadRefLabel(load: LoadItem): string {
  return load.broker_load_number || load.reference_number || `#${load.id}`;
}

/**
 * The load's lane, as "Dallas, TX → Oklahoma City, OK".
 *
 * Built from the stops, never from `origin`/`destination`: those are a cache
 * of `facility_name ?: address`, so they hold values like "Acme Distribution
 * Center" or a full raw street address. The stops carry `city`/`state`
 * filled from the geocode, and the API orders them by `sequence`, so the
 * lane is the first pickup and the last delivery.
 *
 * Falls back to the old origin → destination text when a stop was never
 * geocoded — a column that used to show something must not start showing
 * nothing. Null only when there is nothing at all to show.
 */
export function laneOf(load: LoadItem): { from: string; to: string; mapped: boolean } | null {
  const stops = load.stops ?? [];

  const pickups    = stops.filter(s => s.type === "pickup");
  const deliveries = stops.filter(s => s.type === "delivery");
  const first = pickups[0] ?? null;
  const last  = deliveries.length ? deliveries[deliveries.length - 1] : null;

  const label = (s: LoadStopItem | null): string | null =>
    s && s.city && s.state ? `${s.city}, ${s.state}` : null;

  const from = label(first);
  const to   = label(last);

  if (from && to) {
    return { from, to, mapped: true };
  }

  if (load.origin || load.destination) {
    return { from: load.origin || "—", to: load.destination || "—", mapped: false };
  }

  return null;
}

/**
 * Rate per mile, as a display string.
 *
 * Null rather than "$0.00" whenever the figure would not mean anything: the
 * rate is absent for a caller without `loads.view_rate`, the load has not
 * been priced, or it has not been routed. "Nobody has measured this" and
 * "this ran for nothing" must not render the same.
 */
export function rpm(rate: number | null | undefined, miles: number | null | undefined): string | null {
  if (rate === null || rate === undefined || rate <= 0) return null;
  if (miles === null || miles === undefined || miles <= 0) return null;

  return `$${(rate / miles).toFixed(2)}`;
}
