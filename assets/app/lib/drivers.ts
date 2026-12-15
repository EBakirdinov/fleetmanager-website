/**
 * The labels and colors for `Driver::STATUS_*`.
 *
 * The set is the API's — `/api/data` serves `Driver::STATUSES` as
 * `driverStatuses` — and these are only how each one reads. Every lookup
 * falls through to the raw value rather than rendering blank.
 *
 * The retention page keeps its own vocabulary on purpose: there a terminated
 * driver reads as "Past driver", which is the right word on a page about why
 * people leave and the wrong one on the roster.
 */
export const DRIVER_STATUS_LABEL: Record<string, string> = {
  active:     "Active",
  off_duty:   "Off Duty",
  on_leave:   "On Leave",
  suspended:  "Suspended",
  terminated: "Terminated",
};

export const DRIVER_STATUS_COLOR: Record<string, string> = {
  active:     "#10b981",
  off_duty:   "#f59e0b",
  on_leave:   "#38bdf8",
  suspended:  "#ef4444",
  terminated: "#6b7e96",
};

/** Fallback for a status the maps don't know. */
export const DRIVER_STATUS_FALLBACK = "#6b7e96";

/**
 * Whether this driver should read as actually driving the truck they hold.
 *
 * `drivingStatuses` is `/api/data`'s driverDrivingStatuses
 * (Driver::DRIVING_STATUSES). A driver on leave or suspended keeps their
 * truck but is not driving it, and a truck row that shows only their name
 * reads as though they were — so anywhere `Truck.assignedDriver` is rendered,
 * use this to decide whether the status needs saying out loud. Until the list
 * arrives every driver reads as driving, so nothing is flagged on a guess.
 */
export function driverIsDriving(status: string | null | undefined, drivingStatuses: string[] | undefined): boolean {
  if (!drivingStatuses) return true;
  return drivingStatuses.includes(status ?? "");
}
