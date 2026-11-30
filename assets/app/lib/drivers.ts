/**
 * The labels and colors for `Driver::STATUS_*`.
 *
 * Unlike the load lifecycle these are not served by `/api/data` — the API has
 * no `Driver::STATUSES` const, only `CURRENT_STATUSES` — so the set lives here.
 * Every lookup falls through to the raw value rather than rendering blank.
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
 * `suspended` and `on_leave` are still employed — they stay in the API's
 * `CURRENT_STATUSES` and keep their truck, because a fortnight of leave must
 * not cost someone their assignment. But they are not driving, and a truck row
 * that shows only their name reads as though they were. Anywhere
 * `Truck.assignedDriver` is rendered, use this to decide whether the status
 * needs saying out loud.
 *
 * `terminated` and the `"0"` soft-delete marker shouldn't reach a truck row at
 * all — DriverManager and DriverController release the truck on the way out —
 * but they answer false here too, so a row that predates that fix still reads
 * correctly rather than silently.
 */
export function driverIsDriving(status: string | null | undefined): boolean {
  return status === "active" || status === "off_duty";
}
