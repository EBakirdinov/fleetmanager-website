import type { PayQuestion, PaySheet } from "./api";

/** Weekly driver pay wording, shared by the office page and the Driver Portal. */

/** What a pay rate is measured in, by pay type. */
export const PAY_RATE_UNIT: Record<string, string> = {
  "Per Mile": "$/mi", "Percentage": "%", "Flat per load": "$/load", "Hourly": "$/hr", "Salary": "$/period",
};

export function payRateLabel(s: Pick<PaySheet, "pay_type" | "pay_rate">): string {
  if (!s.pay_type) return "Pay type not set";
  if (s.pay_rate == null) return `${s.pay_type}, rate not set`;
  const n = Number(s.pay_rate);
  if (s.pay_type === "Percentage") return `${n}% of load rate`;
  const figure = n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 3 });
  return `$${figure}${(PAY_RATE_UNIT[s.pay_type] ?? "").slice(1)}`;
}

export function payTotal(v: string | number): string {
  return Number(v).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

export function payState(s: PaySheet): { label: string; color: string } {
  if (s.state === "paid") return { label: "Paid", color: "#10b981" };
  if (s.state === "approved") return { label: "Approved", color: "#0ea5e9" };
  return s.week_over ? { label: "Pending", color: "#f59e0b" } : { label: "Estimate", color: "#8b5cf6" };
}

function addDays(day: string, days: number): Date {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

export function shiftWeek(monday: string, weeks: number): string {
  return addDays(monday, weeks * 7).toISOString().slice(0, 10);
}

/** "Dec 21 – Dec 27" for the week starting on a Monday. */
export function weekLabel(monday: string): string {
  return [0, 6]
    .map(n => addDays(monday, n).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }))
    .join(" – ");
}

/** What a pay question is about. Mirrors DriverPayQuestion::TOPICS in the API. */
export const PAY_TOPICS: Record<string, string> = {
  missing_load: "Missing load", pay_calculation: "Pay calculation", reimbursement: "Reimbursement",
  deduction: "Deduction", payment_date: "Payment date", other: "Other",
};

export function questionState(q: PayQuestion): { label: string; color: string } {
  return q.resolved ? { label: "Resolved", color: "#10b981" } : { label: "Open", color: "#f59e0b" };
}
