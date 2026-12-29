import type { DriverReportItem, DriverReportState, DriverReportType } from "./api";

/** Labels for driver reports. The keys mirror DriverReport's constants in the API. */

export const REPORT_TYPE_LABEL: Record<DriverReportType, string> = {
  inspection:  "Pre-trip inspection",
  maintenance: "Maintenance request",
  incident:    "Breakdown / incident",
};

export const REPORT_STATE_LABEL: Record<DriverReportState, string> = {
  open:         "Open",
  acknowledged: "Acknowledged",
  resolved:     "Resolved",
};

export const REPORT_STATE_COLOR: Record<DriverReportState, string> = {
  open:         "#ef4444",
  acknowledged: "#f59e0b",
  resolved:     "#10b981",
};

export const INSPECTION_ITEMS: { key: string; label: string; hint: string }[] = [
  { key: "lights",              label: "Lights",              hint: "Headlights, brake lights, turn signals, markers" },
  { key: "tires",               label: "Tires",               hint: "Pressure, tread, no cuts or bulges" },
  { key: "brakes",              label: "Brakes",              hint: "Air pressure holds, no leaks, parking brake" },
  { key: "coupling",            label: "Coupling",            hint: "Fifth wheel locked, glad hands, safety chains" },
  { key: "emergency_equipment", label: "Emergency equipment", hint: "Extinguisher, triangles, first aid" },
];

export const REPORT_CATEGORIES: Record<"maintenance" | "incident", { key: string; label: string }[]> = {
  maintenance: [
    { key: "engine",     label: "Engine" },
    { key: "brakes",     label: "Brakes" },
    { key: "tires",      label: "Tires" },
    { key: "electrical", label: "Electrical" },
    { key: "lights",     label: "Lights" },
    { key: "hvac",       label: "Heating / A/C" },
    { key: "trailer",    label: "Trailer" },
    { key: "other",      label: "Other" },
  ],
  incident: [
    { key: "breakdown", label: "Breakdown" },
    { key: "accident",  label: "Accident" },
    { key: "flat_tire", label: "Flat tire" },
    { key: "cargo",     label: "Cargo issue" },
    { key: "weather",   label: "Weather / road closure" },
    { key: "other",     label: "Other" },
  ],
};

export const VEHICLE_CONDITIONS: { key: string; label: string }[] = [
  { key: "drivable",        label: "Drivable" },
  { key: "needs_attention", label: "Drivable, needs attention" },
  { key: "not_drivable",    label: "Not drivable" },
];

export function categoryLabel(r: Pick<DriverReportItem, "type" | "category">): string | null {
  if (!r.category || r.type === "inspection") return null;
  return REPORT_CATEGORIES[r.type].find(c => c.key === r.category)?.label ?? r.category;
}

export function conditionLabel(key: string | null): string | null {
  if (!key) return null;
  return VEHICLE_CONDITIONS.find(c => c.key === key)?.label ?? key;
}

export function failedItems(r: Pick<DriverReportItem, "checklist">): string[] {
  return Object.entries(r.checklist ?? {})
    .filter(([, v]) => v === "fail")
    .map(([k]) => INSPECTION_ITEMS.find(i => i.key === k)?.label ?? k);
}

/** "Dec 24, 3:05 PM", in the viewer's own time zone. */
export function stamp(value: string | null | undefined): string {
  if (!value) return "";
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? value
    : d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}
