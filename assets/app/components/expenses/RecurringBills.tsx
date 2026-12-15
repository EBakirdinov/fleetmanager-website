import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarClock, CircleAlert, Plus, Repeat2, Trash2, Pencil, Receipt } from "lucide-react";
import {
  KpiCard, StatusPill, Btn, ActionsMenu, Modal,
  DrawerField, DrawerSelect, DrawerTextarea, DrawerFieldRow,
} from "../../lib/ui";
import {
  apiListRecurringExpenses, apiCreateRecurringExpense, apiUpdateRecurringExpense,
  apiDeleteRecurringExpense, apiRecordRecurringPayment, apiListDrivers, ApiError,
  type RecurringExpenseItem, type TruckItem, type TrailerItem, type DriverItem,
} from "../../lib/api";
import { useRefData } from "../../lib/data";
import { useAuth } from "../../lib/auth";
import { can } from "../../lib/permissions";
import { formatDate } from "../../lib/validators";
import {
  categoryLabel, frequencyLabel, billDueLabel, billDueColor, money, unitLabels,
  paymentLabel,
} from "../../lib/expenses";

/**
 * Recurring commitments — the bills the fleet owes before a wheel turns.
 *
 * A tab of the Expenses page, in a file of its own rather than inline. It
 * shares none of that page's top section: its three tiles replace the
 * ledger's seven and its toolbar is a vendor search rather than a date range,
 * so inlining it would mean threading `tab === "recurring"` through the KPI
 * row, the filter bar, the filter memo, the fetch and the pagination footer —
 * six conditionals in machinery that has nothing to do with bills.
 *
 * ── Nothing here spends money ───────────────────────────────────────────
 *
 * A schedule is a forecast until its due date. Then the API's daily
 * app:recurring-expense:record-due job posts one ledger row, dated to the
 * period it settles, and rolls the bill on. Record payment does the same
 * thing early or at a different amount. Neither moves any money.
 *
 * ── Fetched whole ───────────────────────────────────────────────────────
 *
 * One unpaginated request, the bargain the Service intervals tab already
 * makes. A fleet has dozens of commitments, not thousands, and the tiles have
 * to total the whole set rather than a page — a headline figure that changed
 * when you paged forward would be worse than none. Filtering and searching
 * are therefore local, which also keeps the closed-set filters away from
 * BaseRepository's LIKE matching.
 */

type DueFilter = "" | "past_due" | "due_soon" | "scheduled";

/** Blank in the allocation select: the bill belongs to the company. */
const COMPANY_OVERHEAD = "";

export default function RecurringBills({ trucks, trailers, onToast, onPaid }: {
  trucks: TruckItem[];
  trailers: TrailerItem[];
  onToast: (ok: boolean, msg: string) => void;
  /** A payment wrote a ledger row, so the page's Total Expenses is stale. */
  onPaid: () => void | Promise<void>;
}) {
  const { data: ref } = useRefData();
  const { user } = useAuth();

  const [items,   setItems]   = useState<RecurringExpenseItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search,  setSearch]  = useState("");
  const [due,     setDue]     = useState<DueFilter>("");
  const [category, setCategory] = useState("");
  const [editing, setEditing] = useState<RecurringExpenseItem | null>(null);
  const [adding,  setAdding]  = useState(false);
  const [paying,  setPaying]  = useState<RecurringExpenseItem | null>(null);

  const canCreate = can(user, "expenses.create");
  const canEdit   = can(user, "expenses.edit");
  const canDelete = can(user, "expenses.delete");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setItems(await apiListRecurringExpenses());
    } catch (e) {
      onToast(false, e instanceof ApiError ? e.message : "Could not load recurring bills.");
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => { void load(); }, [load]);

  /** Every filter but the category strip's: what the chips count over. */
  const matching = useMemo(() => {
    const needle = search.trim().toLowerCase();

    return items.filter((i) => {
      if (due !== "" && i.due_state !== due) return false;
      if (needle === "") return true;

      return [i.vendor_name, i.description, billCategoryLabel(i)]
        .some((field) => (field ?? "").toLowerCase().includes(needle));
    });
  }, [items, search, due]);

  /**
   * One chip per category the fleet has a bill in, taken from the whole set
   * so a chip does not vanish when the search narrows it to zero — it shows
   * (0) instead, which says why the table is empty. The counts are over the
   * other filters, so each chip says how many rows clicking it would show.
   */
  const categoryChips = useMemo(() => {
    const counts = new Map<string, number>();
    for (const i of items) counts.set(i.category, 0);
    for (const i of matching) counts.set(i.category, (counts.get(i.category) ?? 0) + 1);

    return [...counts.entries()]
      .map(([key, count]) => ({ key, label: categoryLabel(key), count }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [items, matching]);

  // A category whose last bill was deleted falls back to All rather than
  // leaving an empty table with no chip lit to explain it.
  const activeCategory = categoryChips.some((c) => c.key === category) ? category : "";

  const visible = useMemo(
    () => activeCategory === "" ? matching : matching.filter((i) => i.category === activeCategory),
    [matching, activeCategory],
  );

  /**
   * The three tiles, over every commitment rather than the filtered view —
   * narrowing the list must not restate what the fleet is committed to.
   *
   * `monthly_amount` is computed by the API so the weekly-to-monthly
   * arithmetic has one definition. It rides the same permission as `amount`,
   * so a caller who may not see figures sums a list of absent values: hence
   * `amountsHidden`, and a dash rather than $0.00 — which would read as "this
   * fleet is committed to nothing".
   */
  const tiles = useMemo(() => {
    const pastDue = items.filter((i) => i.due_state === "past_due");
    const dueSoon = items.filter((i) => i.due_state === "due_soon");
    const total   = (rows: RecurringExpenseItem[], key: "amount" | "monthly_amount") =>
      rows.reduce((sum, r) => sum + Number(r[key] ?? 0), 0);

    const amountsHidden = items.length > 0 && items.every((i) => i.monthly_amount === undefined);

    return {
      amountsHidden,
      monthly: total(items, "monthly_amount"),
      pastDueCount: pastDue.length,
      pastDueTotal: total(pastDue, "amount"),
      dueSoonCount: dueSoon.length,
      dueSoonTotal: total(dueSoon, "amount"),
    };
  }, [items]);

  const scheduled = (value: number) =>
    tiles.amountsHidden ? "—" : `${money(String(value)) ?? "$0.00"} scheduled`;

  async function remove(bill: RecurringExpenseItem) {
    try {
      await apiDeleteRecurringExpense(bill.id);
      onToast(true, "Recurring bill removed. The payments it already recorded stay in the ledger.");
      await load();
    } catch (e) {
      onToast(false, e instanceof ApiError ? e.message : "Could not remove the bill.");
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {/* ─── Header ─────────────────────────────────────────────────── */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-sm font-medium text-foreground">Recurring commitments</h2>
        </div>
        {canCreate && (
          <Btn variant="primary" onClick={() => setAdding(true)}>
            <Plus size={11} className="inline mr-1" />New bill
          </Btn>
        )}
      </div>

      {/* ─── Tiles ──────────────────────────────────────────────────── */}
      <div className="flex gap-3 flex-wrap">
        <KpiCard
          label="Expected monthly commitments"
          value={tiles.amountsHidden ? "—" : (money(String(tiles.monthly)) ?? "$0.00")}
          sub="Normalized from active schedules"
          icon={Repeat2}
          accent="#3b82f6"
        />
        <KpiCard
          label="Past-due bills"
          value={tiles.pastDueCount}
          sub={scheduled(tiles.pastDueTotal)}
          icon={CircleAlert}
          accent={billDueColor("past_due")}
          active={due === "past_due"}
          onClick={() => setDue(due === "past_due" ? "" : "past_due")}
        />
        <KpiCard
          label="Due within 7 days"
          value={tiles.dueSoonCount}
          sub={scheduled(tiles.dueSoonTotal)}
          icon={CalendarClock}
          accent={billDueColor("due_soon")}
          active={due === "due_soon"}
          onClick={() => setDue(due === "due_soon" ? "" : "due_soon")}
        />
      </div>

      {/* ─── Toolbar + table ────────────────────────────────────────── */}
      <div className="bg-card border border-border rounded-md overflow-hidden">
        <div className="flex items-center gap-2 px-3 py-2.5 border-b border-border bg-muted/40">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search recurring vendor…"
            className="bg-background border border-border rounded px-2.5 py-1.5 text-xs font-mono text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:border-primary/50 w-56"
          />
          {/* A bare select rather than FilterSelect: that one stacks a label
              above its control for the ledger's filter bar, where six of them
              line up and need naming. One control in a card header does not,
              and the stacked label would make this strip two rows tall. */}
          <select
            value={due}
            onChange={(e) => setDue(e.target.value as DueFilter)}
            className={`bg-background border rounded px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:border-primary/50 ${
              due === "" ? "border-border text-muted-foreground" : "border-primary/50 text-foreground"
            }`}
          >
            <option value="">All bills</option>
            <option value="past_due">{billDueLabel("past_due")}</option>
            <option value="due_soon">{billDueLabel("due_soon")}</option>
            <option value="scheduled">{billDueLabel("scheduled")}</option>
          </select>
          <span className="text-xs font-mono text-muted-foreground ml-auto">
            {visible.length} schedule{visible.length === 1 ? "" : "s"}
          </span>
        </div>

        {categoryChips.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap px-3 py-2 border-b border-border">
            <CategoryChip
              label="All"
              count={matching.length}
              active={activeCategory === ""}
              onClick={() => setCategory("")}
            />
            {categoryChips.map((c) => (
              <CategoryChip
                key={c.key}
                label={c.label}
                count={c.count}
                active={activeCategory === c.key}
                // A second click on the lit chip goes back to All, the way
                // the tiles above toggle their due filter.
                onClick={() => setCategory(activeCategory === c.key ? "" : c.key)}
              />
            ))}
          </div>
        )}

        <BillsTable
          items={visible}
          filtered={items.length > 0}
          loading={loading}
          canEdit={canEdit}
          canCreate={canCreate}
          canDelete={canDelete}
          onManage={setEditing}
          onPay={setPaying}
          onDelete={remove}
        />

        <div className="px-3 py-2.5 border-t border-border text-xs font-mono text-muted-foreground">
          Payment actions record an expense; they do not move money or charge accounts.
        </div>
      </div>

      {(adding || editing) && (
        <BillModal
          bill={editing}
          categories={ref?.expenseCategories ?? []}
          frequencies={ref?.expenseFrequencies ?? []}
          paymentMethods={ref?.expensePaymentMethods ?? []}
          trucks={trucks}
          trailers={trailers}
          onClose={() => { setAdding(false); setEditing(null); }}
          onSaved={async (msg) => {
            setAdding(false);
            setEditing(null);
            onToast(true, msg);
            await load();
          }}
          onError={(msg) => onToast(false, msg)}
        />
      )}

      {paying && (
        <RecordPaymentModal
          bill={paying}
          paymentMethods={ref?.expensePaymentMethods ?? []}
          onClose={() => setPaying(null)}
          onSaved={async (msg) => { setPaying(null); onToast(true, msg); await Promise.all([load(), onPaid()]); }}
          onError={(msg) => onToast(false, msg)}
        />
      )}
    </div>
  );
}

// ─── Category strip ──────────────────────────────────────────────────────────

/** "Other — Yard rent" for a labelled Other bill, the plain category otherwise. */
function billCategoryLabel(bill: RecurringExpenseItem): string {
  return bill.category === "other" && bill.subcategory
    ? `${categoryLabel(bill.category)} — ${bill.subcategory}`
    : categoryLabel(bill.category);
}

/**
 * One choice out of many, so no check mark: ToggleButton's "✓" says "this one
 * is also on", and only one chip is ever lit. Same tint and border as that
 * control so the two read as one family.
 */
function CategoryChip({ label, count, active, onClick }: {
  label: string;
  count: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`px-2.5 py-1 rounded text-xs font-mono border transition-colors whitespace-nowrap ${
        active
          ? "bg-primary/15 border-primary/50 text-primary"
          : "border-border text-muted-foreground hover:text-foreground hover:border-muted-foreground/40"
      }`}
    >
      {label}
      <span className={active ? "text-primary/70" : "text-muted-foreground/60"}> ({count})</span>
    </button>
  );
}

// ─── Table ───────────────────────────────────────────────────────────────────

function BillsTable({ items, filtered, loading, canEdit, canCreate, canDelete, onManage, onPay, onDelete }: {
  items: RecurringExpenseItem[];
  /** True when there are bills, just none that pass the filters. */
  filtered: boolean;
  loading: boolean;
  canEdit: boolean;
  canCreate: boolean;
  canDelete: boolean;
  onManage: (bill: RecurringExpenseItem) => void;
  onPay: (bill: RecurringExpenseItem) => void;
  onDelete: (bill: RecurringExpenseItem) => void;
}) {
  const headers = [
    "Bill / Vendor", "Category", "Allocation", "Frequency",
    "Next due", "Status", "Expected amount", "",
  ];

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1040px]">
        <thead>
          <tr className="border-b border-border bg-muted/20">
            {headers.map((h, i) => (
              <th
                key={`${h}-${i}`}
                className="text-left px-3 py-2.5 text-xs font-mono text-muted-foreground tracking-wider whitespace-nowrap"
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((bill) => {
            // All three allocation fields absent is company overhead — rent
            // and software belong to the fleet, not to a unit.
            const units = unitLabels(bill);
            const amount = money(bill.amount, bill.currency);

            return (
              <tr
                key={bill.id}
                onClick={canEdit ? () => onManage(bill) : undefined}
                className={`border-b border-border/50 hover:bg-muted/40 transition-colors ${canEdit ? "cursor-pointer" : ""}`}
              >
                <td className="px-3 py-2.5">
                  <div className="text-xs font-mono text-foreground">{bill.vendor_name || "—"}</div>
                  {bill.description && (
                    <div className="text-xs font-mono text-muted-foreground/70 mt-0.5 truncate max-w-[240px]">
                      {bill.description}
                    </div>
                  )}
                </td>
                <td className="px-3 py-2.5 text-xs font-mono text-muted-foreground whitespace-nowrap">
                  {billCategoryLabel(bill)}
                </td>
                <td className="px-3 py-2.5 text-xs font-mono text-muted-foreground whitespace-nowrap">
                  {units.length > 0 ? units.join(", ") : "Company"}
                </td>
                <td className="px-3 py-2.5 text-xs font-mono text-muted-foreground whitespace-nowrap">
                  {frequencyLabel(bill.frequency)}
                </td>
                <td className="px-3 py-2.5 text-xs font-mono text-foreground whitespace-nowrap">
                  {formatDate(bill.next_due_on)}
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap">
                  <StatusPill label={billDueLabel(bill.due_state)} color={billDueColor(bill.due_state)} />
                </td>
                {/* A dash, never $0.00: absent means the caller may not see
                    figures, not that the bill is free. */}
                <td className="px-3 py-2.5 text-xs font-mono text-foreground text-right whitespace-nowrap">
                  {amount ?? "—"}
                </td>
                <td className="px-3 py-2.5 text-right" onClick={e => e.stopPropagation()}>
                  <ActionsMenu
                    items={[
                      ...(canCreate ? [{ label: "Record payment", icon: Receipt, onClick: () => onPay(bill) }] : []),
                      ...(canEdit   ? [{ label: "Manage", icon: Pencil, onClick: () => onManage(bill) }] : []),
                      ...(canDelete ? [{ label: "Delete", icon: Trash2, variant: "danger" as const, onClick: () => onDelete(bill) }] : []),
                    ]}
                  />
                </td>
              </tr>
            );
          })}

          {items.length === 0 && (
            <tr>
              <td colSpan={headers.length} className="px-3 py-10 text-center text-xs font-mono text-muted-foreground">
                {loading ? "Loading…" : filtered ? "No bills match these filters" : "No recurring bills yet"}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

// ─── Add / Manage ────────────────────────────────────────────────────────────

/**
 * One modal for both, the way the ledger's drawer edits what its modal
 * creates: the fields are identical, and a separate Manage form would be the
 * same twelve inputs waiting to drift out of step with these.
 */
function BillModal({
  bill, categories, frequencies, paymentMethods, trucks, trailers,
  onClose, onSaved, onError,
}: {
  bill: RecurringExpenseItem | null;
  categories: string[];
  frequencies: string[];
  paymentMethods: string[];
  trucks: TruckItem[];
  trailers: TrailerItem[];
  onClose: () => void;
  onSaved: (msg: string) => Promise<void> | void;
  onError: (msg: string) => void;
}) {
  const today = new Date().toISOString().slice(0, 10);

  const [category,    setCategory]    = useState(bill?.category ?? "insurance");
  const [label,       setLabel]       = useState(bill?.subcategory ?? "");
  const [vendor,      setVendor]      = useState(bill?.vendor_name ?? "");
  const [description, setDescription] = useState(bill?.description ?? "");
  const [amount,      setAmount]      = useState(bill?.amount ?? "");
  const [frequency,   setFrequency]   = useState(bill?.frequency ?? "monthly");
  const [nextDue,     setNextDue]     = useState(bill?.next_due_on ?? today);
  const [method,      setMethod]      = useState(bill?.payment_method ?? "");
  const [driverId,    setDriverId]    = useState(bill?.driver ? String(bill.driver.id) : "");
  const [saving,      setSaving]      = useState(false);

  // Trucks and trailers arrive as props — the page already holds them.
  // Drivers are wanted nowhere else on this tab, so they stay local.
  const [drivers, setDrivers] = useState<DriverItem[]>([]);

  useEffect(() => {
    let cancelled = false;
    apiListDrivers()
      .then((d) => { if (!cancelled) setDrivers(d); })
      .catch(() => { /* the select just stays empty; the bill saves without it */ });
    return () => { cancelled = true; };
  }, []);

  /**
   * One select for the allocation, because a bill is charged to one thing.
   * The value is prefixed so a truck and a trailer sharing an id cannot
   * collide, and blank is company overhead.
   */
  const [allocation, setAllocation] = useState(
    bill?.truck ? `truck:${bill.truck.id}` : bill?.trailer ? `trailer:${bill.trailer.id}` : COMPANY_OVERHEAD,
  );

  const valid = category !== ""
    && amount.trim() !== ""
    && !Number.isNaN(Number(amount))
    && frequency !== ""
    && nextDue !== "";

  async function save() {
    if (!valid) return;
    setSaving(true);
    try {
      const [kind, id] = allocation === COMPANY_OVERHEAD ? ["", ""] : allocation.split(":");

      const payload = {
        category,
        // Only an "Other" bill carries a label; switching away clears it.
        subcategory: category === "other" ? label.trim() || null : null,
        vendorName: vendor || null,
        description: description || null,
        amount: Number(amount),
        frequency,
        nextDueOn: nextDue,
        paymentMethod: method || null,
        truck:   kind === "truck"   ? Number(id) : null,
        trailer: kind === "trailer" ? Number(id) : null,
        driver:  driverId ? Number(driverId) : null,
      };

      if (bill) {
        await apiUpdateRecurringExpense(bill.id, payload);
        await onSaved("Recurring bill updated.");
      } else {
        await apiCreateRecurringExpense(payload);
        await onSaved("Recurring bill saved. It posts no cost until you record a payment.");
      }
    } catch (e) {
      onError(e instanceof ApiError ? e.message : "Could not save the recurring bill.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={bill ? "Manage recurring expense" : "Add recurring expense"}
      subtitle="Track monthly or weekly bills without creating paid transactions"
      width={620}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Btn variant="outline" onClick={onClose}>Cancel</Btn>
          <Btn variant="primary" onClick={save} disabled={!valid || saving}>
            {saving ? "Saving…" : "Save recurring bill"}
          </Btn>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-xs font-mono text-muted-foreground">
          On its due date, each bill posts its amount to the ledger and moves to the next cycle.
          Use Record payment to post it early or at a different amount.
        </p>

        <DrawerFieldRow cols={2}>
          <DrawerSelect label="Category" value={category} onChange={setCategory} required>
            {categories.map((c) => <option key={c} value={c}>{categoryLabel(c)}</option>)}
          </DrawerSelect>
          <DrawerField label="Vendor / payee" value={vendor} onChange={setVendor} />
        </DrawerFieldRow>

        {/* "Other" says nothing on its own, so it gets a name of its own. The
            payment it produces carries the same label into the ledger. */}
        {category === "other" && (
          <DrawerField
            label="What is it? (optional)"
            value={label}
            onChange={setLabel}
            maxLength={60}
            hint="e.g. Yard rent, Parking"
          />
        )}

        <DrawerFieldRow cols={2}>
          <DrawerField label="Expected amount (USD)" type="number" value={amount} onChange={setAmount} required mono />
          <DrawerSelect label="Frequency" value={frequency} onChange={setFrequency} required>
            {frequencies.map((f) => <option key={f} value={f}>{frequencyLabel(f)}</option>)}
          </DrawerSelect>
        </DrawerFieldRow>

        <DrawerFieldRow cols={2}>
          <DrawerField label="Next due date" type="date" value={nextDue} onChange={setNextDue} required />
          <DrawerSelect label="Allocation (optional)" value={allocation} onChange={setAllocation}>
            <option value={COMPANY_OVERHEAD}>Company overhead</option>
            {trucks.map((t) => (
              <option key={`truck:${t.id}`} value={`truck:${t.id}`}>
                Truck {t.truck_number ?? `#${t.id}`}
              </option>
            ))}
            {trailers.map((t) => (
              <option key={`trailer:${t.id}`} value={`trailer:${t.id}`}>
                Trailer {t.trailer_number ?? `#${t.id}`}
              </option>
            ))}
          </DrawerSelect>
        </DrawerFieldRow>

        <DrawerFieldRow cols={2}>
          <DrawerSelect label="Driver / employee (optional)" value={driverId} onChange={setDriverId}>
            <option value="">—</option>
            {drivers.map((d) => (
              <option key={d.id} value={String(d.id)}>
                {[d.first_name, d.last_name].filter(Boolean).join(" ") || `#${d.id}`}
              </option>
            ))}
          </DrawerSelect>
          <DrawerSelect label="Payment method (optional)" value={method} onChange={setMethod}>
            <option value="">—</option>
            {paymentMethods.map((m) => <option key={m} value={m}>{paymentLabel(m)}</option>)}
          </DrawerSelect>
        </DrawerFieldRow>

        {/* One box, as the design asks. It is what the list shows under the
            vendor and what the ledger row a payment produces is called. */}
        <DrawerTextarea label="Notes / description" value={description} onChange={setDescription} />
      </div>
    </Modal>
  );
}

// ─── Record payment ──────────────────────────────────────────────────────────

/**
 * A confirm step rather than a one-click action, because this is the only
 * control on the page that writes to the ledger — and because the amount that
 * actually arrived is often not the amount that was forecast.
 */
function RecordPaymentModal({ bill, paymentMethods, onClose, onSaved, onError }: {
  bill: RecurringExpenseItem;
  paymentMethods: string[];
  onClose: () => void;
  onSaved: (msg: string) => Promise<void> | void;
  onError: (msg: string) => void;
}) {
  const [amount, setAmount] = useState(bill.amount ?? "");
  const [paidOn, setPaidOn] = useState(bill.next_due_on);
  const [method, setMethod] = useState(bill.payment_method ?? "ach");
  const [saving, setSaving] = useState(false);

  // Absent means the caller cannot see figures. They can still record that
  // the bill was paid; the API falls back to the schedule's own amount.
  const amountsHidden = bill.amount === undefined;

  async function save() {
    setSaving(true);
    try {
      await apiRecordRecurringPayment(bill.id, {
        amount: amountsHidden || amount === "" ? undefined : Number(amount),
        occurredOn: paidOn,
        paymentMethod: method || undefined,
      });
      await onSaved(`Payment recorded. ${bill.vendor_name ?? "The bill"} moves to its next due date.`);
    } catch (e) {
      onError(e instanceof ApiError ? e.message : "Could not record the payment.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Record payment"
      subtitle="Posts one expense to the ledger and moves this bill to its next due date"
      width={520}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Btn variant="outline" onClick={onClose}>Cancel</Btn>
          <Btn variant="primary" onClick={save} disabled={saving}>
            {saving ? "Recording…" : "Record payment"}
          </Btn>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="text-xs font-mono text-muted-foreground">
          <div className="text-foreground">{bill.vendor_name || billCategoryLabel(bill)}</div>
          <div className="mt-1">
            {frequencyLabel(bill.frequency)} · due {formatDate(bill.next_due_on)}
          </div>
        </div>

        <DrawerFieldRow cols={2}>
          {!amountsHidden && (
            <DrawerField label="Amount paid" type="number" value={amount} onChange={setAmount} mono />
          )}
          <DrawerField label="Date paid" type="date" value={paidOn} onChange={setPaidOn} />
        </DrawerFieldRow>

        <DrawerSelect label="Payment method" value={method} onChange={setMethod}>
          {paymentMethods.map((m) => <option key={m} value={m}>{paymentLabel(m)}</option>)}
        </DrawerSelect>

        <p className="text-xs font-mono text-muted-foreground">
          This records an expense. It does not move money or charge an account.
        </p>
      </div>
    </Modal>
  );
}
