import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CircleDollarSign, PiggyBank, Plus, Trash2, Pencil, CheckCircle,
  RotateCcw, Wallet,
} from "lucide-react";
import {
  KpiCard, StatusPill, Btn, ActionsMenu, SlideDrawer, Modal,
  DrawerSection, DrawerField, DrawerSelect, DrawerTextarea, DrawerFieldRow,
  FilterSelect, DateRangeFilter,
} from "../lib/ui";
import {
  apiListExpenses, apiExpenseSummary, apiCreateExpense, apiUpdateExpense,
  apiDeleteExpense, apiExpenseVendors, apiListTrucks, apiListTrailers,
  apiListDrivers, apiUploadAttachment, ApiError,
  type ExpenseItem, type ExpenseSummary, type ExpenseFilters,
  type VendorTotal, type TruckItem, type TrailerItem, type DriverItem,
} from "../lib/api";
import { useRefData } from "../lib/data";
import { useAuth } from "../lib/auth";
import { can } from "../lib/permissions";
import DocumentTiles, { AttachmentsCell, type ScopedAttachment, type StagedDocument } from "../components/DocumentTiles";
import RecurringBills from "../components/expenses/RecurringBills";
import { formatDate } from "../lib/validators";
import {
  categoryLabel, categoryColor, categoryIcon, paymentLabel, payTypeLabel,
  reviewLabel, reviewColor, sourceLabel, money, num, unitSavings, monthRange,
  unitLabels, unitKey,
} from "../lib/expenses";

type Tab = "ledger" | "driver_pay" | "by_unit" | "vendors" | "recurring";

const PAGE_SIZE = 25;

/**
 * The catalog resource an integration declares when it can produce expenses.
 * Same string ImportDropdown matches on, and the reason the Sources filter
 * does not have to know any provider's name.
 */
const EXPENSE_RESOURCE = "expenses";

/**
 * Sentinel for the Sources filter's "Manual entry" option.
 *
 * Not a slug, because a manual row's source column is NULL — "no provider"
 * cannot be expressed as a provider. The API has a separate `manual_only`
 * flag for exactly this, and the filter memo translates to it below.
 */
const MANUAL_SOURCE = "__manual";

/** Which KPI tiles the row shows, and in what order. */
const KPI_CATEGORIES = ["fuel", "maintenance", "tolls", "permits_fees"];

/**
 * Payroll's category in the ledger.
 *
 * Driver pay is a block of expenses rather than a table of its own, which is
 * what lets the Driver Pay tab read separately while Total Expenses goes on
 * counting it. The two halves of that are in `listFilters` below: this tab
 * asks for only this category, the ledger tab asks for everything but it, and
 * the summary request is left alone by both.
 *
 * Which kind of payment a row is lives in `subcategory` — see payTypeLabel.
 */
const DRIVER_PAY = "driver_pay";

/**
 * The permission the tab answers to.
 *
 * Settlements, not expenses: RolePresets gives a Dispatcher the ledger and no
 * settlements access at all, which is a deliberate decision about who sees
 * what the fleet pays its drivers. The API enforces it — a caller without
 * this holds gets no driver_pay rows from any read route — and hiding the tab
 * here just stops us offering a door that opens onto nothing.
 */
const DRIVER_PAY_PERMISSION = "settlements.view";

/**
 * What the ledger's three document kinds are called. The set itself is the
 * API's, served in RefData — these are only the names, the same division of
 * labour DocumentsSection makes for a load's paperwork.
 */
const DOC_LABELS: Record<string, string> = {
  receipt: "Receipt",
  invoice: "Invoice",
  other:   "Other",
};

const DOC_HINTS: Record<string, string> = {
  receipt: "Handed over at the pump or the counter",
  invoice: "What the vendor billed afterwards",
  other:   "Permits, scale tickets, warranty cards",
};

const DOC_FALLBACK_TYPES = ["receipt", "invoice", "other"];

/** The maintenance record's own kinds, for paperwork read through from a visit. */
const MAINT_DOC_LABELS: Record<string, string> = {
  invoice:    "Invoice",
  work_order: "Work Order",
  photo:      "Photos",
  other:      "Other",
};

/**
 * Everything filed for a row: its own documents and, for a row a maintenance
 * visit produced, the visit's. One shop invoice should light the paperclip
 * whichever screen it was attached on.
 */
function rowDocuments(e: ExpenseItem): ScopedAttachment[] {
  return [
    ...(e.documents ?? []).map(doc => ({ scope: "expense" as const, doc })),
    ...(e.maintenance_documents ?? []).map(doc => ({ scope: "maintenance" as const, doc })),
  ];
}

/**
 * The visit's paperwork, shown on its ledger row. Read-only: the record owns
 * these files, so they are attached and removed on the Maintenance screen.
 * Only the kinds that have something filed get a tile — empty Work Order and
 * Photos tiles here would read as things the ledger is asking for.
 */
function MaintenanceDocuments({ expense }: { expense: ExpenseItem }) {
  const docs = expense.maintenance_documents ?? [];
  if (!docs.length) return null;
  const types = Array.from(new Set(docs.map(d => d.type)));

  return (
    <div className="mt-4">
      <div className="text-xs font-mono text-muted-foreground mb-2">
        From the maintenance record · manage on the Maintenance screen
      </div>
      <DocumentTiles
        scope="maintenance"
        mode="live"
        cols={3}
        types={types}
        labels={MAINT_DOC_LABELS}
        editable={false}
        parentId={0}
        documents={docs}
        onChanged={() => {}}
      />
    </div>
  );
}

export default function Expenses() {
  const { data: ref } = useRefData();
  const { user } = useAuth();

  const canSeeDriverPay = can(user, DRIVER_PAY_PERMISSION);

  const [tab, setTab] = useState<Tab>("ledger");

  // ─── Filters ───────────────────────────────────────────────────────
  // Default to this month, which is what the reference screen opens on and
  // what somebody checking "how are we doing" means by "expenses".
  const thisMonth = useMemo(() => monthRange(), []);
  const [dateFrom,      setDateFrom]      = useState(thisMonth.from);
  const [dateTo,        setDateTo]        = useState(thisMonth.to);
  const [category,      setCategory]      = useState("");
  const [paymentMethod, setPaymentMethod] = useState("");
  const [reviewStatus,  setReviewStatus]  = useState("");
  const [source,        setSource]        = useState("");
  /**
   * The Unit filter, holding `truck:<id>` or `trailer:<id>`.
   *
   * One control rather than two, because a cost belongs to one unit and
   * offering a Trucks select beside a Trailers select invites picking both —
   * which the API reads as an AND and almost always matches nothing.
   */
  const [unit,          setUnit]          = useState("");
  const [search,        setSearch]        = useState("");
  const [page,          setPage]          = useState(1);

  // ─── Data ──────────────────────────────────────────────────────────
  const [items,   setItems]   = useState<ExpenseItem[]>([]);
  const [summary, setSummary] = useState<ExpenseSummary | null>(null);
  const [vendors, setVendors] = useState<VendorTotal[]>([]);
  // Held by the page rather than fetched inside the Add modal: the Unit
  // filter needs the same two rosters, and fetching them twice would be two
  // more requests for the same lists.
  const [trucks,   setTrucks]   = useState<TruckItem[]>([]);
  const [trailers, setTrailers] = useState<TrailerItem[]>([]);
  const [pages,   setPages]   = useState(1);
  const [total,   setTotal]   = useState(0);
  const [loading, setLoading] = useState(true);
  const [error,   setError]   = useState<string | null>(null);

  const [selected, setSelected] = useState<ExpenseItem | null>(null);
  const [adding,   setAdding]   = useState(false);
  const [editing,  setEditing]  = useState<ExpenseItem | null>(null);
  const [toast,    setToast]    = useState<{ ok: boolean; msg: string } | null>(null);

  /**
   * Changing a filter sends you back to page 1.
   *
   * Done in the setter rather than in an effect on `filters`: an effect would
   * run *after* loadData had already fired with the stale page, costing a
   * wasted request and a visible flash of the wrong rows. Here both pieces of
   * state change in the same render and only one fetch happens.
   */
  function filterSetter<T>(set: (value: T) => void): (value: T) => void {
    return (value: T) => { set(value); setPage(1); };
  }

  const filters: ExpenseFilters = useMemo(() => ({
    date_from:      dateFrom || undefined,
    date_to:        dateTo   || undefined,
    category:       category      ? [category]      : undefined,
    payment_method: paymentMethod ? [paymentMethod] : undefined,
    review_status:  reviewStatus  ? [reviewStatus]  : undefined,
    source:         source && source !== MANUAL_SOURCE ? [source] : undefined,
    manual_only:    source === MANUAL_SOURCE || undefined,
    // One control, two API params. The server filters either association the
    // same generic way, so only the chosen one is sent.
    truck:          unit.startsWith("truck:")   ? Number(unit.slice(6)) : undefined,
    trailer:        unit.startsWith("trailer:") ? Number(unit.slice(8)) : undefined,
    search:         search || undefined,
  }), [dateFrom, dateTo, category, paymentMethod, reviewStatus, source, unit, search]);

  /**
   * The filters for the *list* request, which are not the page's filters.
   *
   * Only Driver pay narrows by category. The Expense ledger lists every
   * expense, payroll included, so its row count matches Total Expenses; the
   * Driver pay tab is the same rows read as payroll, not a second copy of
   * them. By unit keeps the whole ledger too — a payment to a driver is a cost
   * of the truck they drive.
   *
   * Nothing is counted twice: every total comes from /summary, which is sent
   * `filters` untouched and sums each row once, whichever tab is showing it.
   */
  const listFilters: ExpenseFilters = useMemo(() => {
    if (tab === "driver_pay") return { ...filters, category: [DRIVER_PAY] };

    return filters;
  }, [filters, tab]);

  // Changing tabs changes how many rows there are, so page 3 of the ledger is
  // not page 3 of anything else. Same arrangement as EmployeeRetention.
  useEffect(() => { setPage(1); }, [tab]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // The totals come from their own endpoint rather than being summed off
      // the page — a headline figure that changed when you paged forward
      // would be worse than having none at all.
      const [pageData, summaryData, truckList, trailerList] = await Promise.all([
        apiListExpenses({ ...listFilters, page, count: PAGE_SIZE }),
        apiExpenseSummary(filters),
        // Unfiltered on purpose: the Unit filter has to go on offering every
        // unit, including the one whose rows the current filters exclude.
        apiListTrucks(),
        apiListTrailers(),
      ]);
      setItems(pageData.items);
      setPages(pageData.pages || 1);
      setTotal(pageData.total || 0);
      setSummary(summaryData);
      setTrucks(truckList);
      setTrailers(trailerList);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Failed to load expenses.");
    } finally {
      setLoading(false);
    }
  }, [filters, listFilters, page]);

  useEffect(() => { loadData(); }, [loadData]);

  // Keep an open drawer pointed at the freshest copy of its row. Attaching a
  // document refetches the ledger, and the drawer holds a snapshot — without
  // this it would go on showing the tiles as they were before the upload.
  useEffect(() => {
    setSelected(prev => (prev ? items.find(i => i.id === prev.id) ?? prev : prev));
    // The edit form's document tiles read from the row the same way. Its
    // fields are only seeded on open, so a refresh never clobbers typing.
    setEditing(prev => (prev ? items.find(i => i.id === prev.id) ?? prev : prev));
  }, [items]);

  // Vendors is its own aggregate and only the Vendors tab wants it.
  useEffect(() => {
    if (tab !== "vendors") return;
    let cancelled = false;
    apiExpenseVendors(filters)
      .then((v) => { if (!cancelled) setVendors(v); })
      .catch(() => { if (!cancelled) setVendors([]); });
    return () => { cancelled = true; };
  }, [tab, filters]);

  /**
   * Recurring bills is a forecast, not a slice of the ledger: it brings its
   * own tiles, its own toolbar and its own unpaginated fetch, so the page's
   * are suppressed rather than made to mean something else.
   */
  const isRecurring = tab === "recurring";

  function showToast(ok: boolean, msg: string) {
    setToast({ ok, msg });
    setTimeout(() => setToast(null), 3000);
  }

  function resetFilters() {
    setPage(1);
    setDateFrom(thisMonth.from);
    setDateTo(thisMonth.to);
    setCategory("");
    setPaymentMethod("");
    setReviewStatus("");
    setSource("");
    setUnit("");
    setSearch("");
  }

  async function handleDelete(expense: ExpenseItem) {
    if (!window.confirm(`Delete this ${categoryLabel(expense.category)} expense?`)) return;
    try {
      await apiDeleteExpense(expense.id);
      showToast(true, "Expense deleted.");
      setSelected(null);
      await loadData();
    } catch (e) {
      showToast(false, e instanceof ApiError ? e.message : "Delete failed.");
    }
  }

  /**
   * Edit opens the same form the row was added with, prefilled. Only for rows
   * a person typed in: an imported row's amount, date and merchant belong to
   * its provider and are refreshed on every sync, so it gets the drawer, where
   * the parts that are yours (notes, review, documents) can be changed.
   */
  function handleEdit(expense: ExpenseItem) {
    if (expense.source) { setSelected(expense); return; }
    setSelected(null);
    setEditing(expense);
  }

  async function handleVerify(expense: ExpenseItem) {
    try {
      await apiUpdateExpense(expense.id, { reviewStatus: "verified" });
      showToast(true, "Marked verified.");
      await loadData();
    } catch (e) {
      showToast(false, e instanceof ApiError ? e.message : "Could not update.");
    }
  }

  // ─── KPI row ───────────────────────────────────────────────────────
  // Doubles as the category filter, the way every other list page in this
  // app works. The other five filters live in the bar below.
  const grandTotal = summary ? money(summary.total) : null;

  // The permission that hides amounts hides them everywhere, so the tiles
  // have to cope with having no figure to show.
  const amountsHidden = summary !== null && grandTotal === null;

  /**
   * What the fuel card took off retail, and what that came to per gallon.
   *
   * The per-gallon figure is the one worth comparing one month against the
   * next: dollars saved go up simply by buying more fuel, so a bare total
   * says as much about mileage as it does about the card. Computed here from
   * the two totals rather than averaging the rows — a cheap gallon and an
   * expensive one do not weigh the same.
   */
  const savings = summary ? money(summary.savings) : null;
  const gallons = Number(summary?.fuel_quantity ?? 0);
  const savingsPerUnit = savings && gallons > 0
    ? money(String(Number(summary?.savings ?? 0) / gallons))
    : null;

  /**
   * Where a row can have come from.
   *
   * Driven off the catalog's `imports` declaration rather than the whole
   * integration list: Google Maps, SendGrid and Twilio are integrations too,
   * and none of them can ever produce an expense — offering them as sources
   * would be offering filters that match nothing, forever.
   *
   * Providers are listed whether or not they are currently connected, on
   * purpose. Disconnecting a fuel card does not delete the expenses it
   * already produced, and those rows have to stay findable.
   */
  const sourceOptions = useMemo(() => [
    { value: MANUAL_SOURCE, label: "Manual entry" },
    ...(ref?.integrations ?? [])
      .filter((i) => (i.imports ?? []).includes(EXPENSE_RESOURCE))
      .map((i) => ({ value: i.slug, label: i.name })),
  ], [ref]);

  /**
   * Trucks and trailers in one list, each labelled with its kind.
   *
   * Prefixed rather than grouped: the two numbering schemes are independent,
   * so "2051" on its own does not say which kind of unit it is, and
   * FilterSelect renders a flat list of options.
   */
  const unitOptions = useMemo(() => [
    ...trucks.map((t) => ({
      value: `truck:${t.id}`,
      label: `Truck ${t.truck_number ?? `#${t.id}`}`,
    })),
    ...trailers.map((t) => ({
      value: `trailer:${t.id}`,
      label: `Trailer ${t.trailer_number ?? `#${t.id}`}`,
    })),
  ], [trucks, trailers]);

  return (
    <div className="flex flex-col gap-4">
      {/* ─── KPI row ─────────────────────────────────────────────── */}
      {/* Wraps rather than squeezing, as the six-tile rows on Drivers and
          Workers do: six figures at this size do not fit a narrow window.

          Hidden on Recurring bills, which brings its own three tiles: what
          the fleet has *spent* and what it is *committed to* are different
          questions, and stacking both rows would ask the reader to work out
          which is which. */}
      {!isRecurring && (
      <div className="flex gap-3 flex-wrap">
        <KpiCard
          label="Total Expenses"
          value={amountsHidden ? "—" : (grandTotal ?? "—")}
          sub={summary ? `${summary.count} transaction${summary.count === 1 ? "" : "s"}` : undefined}
          icon={CircleDollarSign}
          accent="#6b7e96"
          active={category === ""}
          onClick={() => { setCategory(""); setPage(1); }}
        />
        {KPI_CATEGORIES.map((key) => {
          const row   = summary?.by_category?.[key];
          const value = row ? money(row.amount) : null;
          const share = row && summary && Number(summary.total) > 0
            ? `${((Number(row.amount) / Number(summary.total)) * 100).toFixed(1)}% of total`
            : row ? `${row.count} transaction${row.count === 1 ? "" : "s"}` : "No spend";

          return (
            <KpiCard
              key={key}
              label={categoryLabel(key)}
              value={amountsHidden ? "—" : (value ?? "$0.00")}
              sub={share}
              icon={categoryIcon(key)}
              accent={categoryColor(key)}
              active={category === key}
              onClick={() => { setCategory(category === key ? "" : key); setPage(1); }}
            />
          );
        })}
        {/* Switches tabs rather than narrowing the ledger, because payroll
            has a tab of its own with payroll's columns. Hidden
            outright without the permission: a "Driver Pay $0.00" tile would
            read as "the fleet pays nobody" rather than "not your business". */}
        {canSeeDriverPay && (() => {
          const row   = summary?.by_category?.[DRIVER_PAY];
          const value = row ? money(row.amount) : null;

          return (
            <KpiCard
              label={categoryLabel(DRIVER_PAY)}
              value={amountsHidden ? "—" : (value ?? "$0.00")}
              sub={row
                ? `${row.count} payment${row.count === 1 ? "" : "s"}`
                : "No payments"}
              icon={Wallet}
              accent={categoryColor(DRIVER_PAY)}
              active={tab === "driver_pay"}
              onClick={() => { setTab("driver_pay"); setCategory(""); }}
            />
          );
        })()}
        {/* Not a filter, unlike its neighbours: "savings" is a column on the
            rows rather than a category of them, so there is nothing to narrow
            the ledger to. No onClick, so the tile is inert. */}
        <KpiCard
          label="Fuel Savings"
          value={amountsHidden ? "—" : (savings ?? "$0.00")}
          sub={savingsPerUnit
            ? `${savingsPerUnit}/gal avg`
            : gallons > 0 ? `${num(gallons)} gal purchased` : "No fuel purchases"}
          icon={PiggyBank}
          accent="#10b981"
        />
      </div>
      )}

      {/* ─── Tabs ────────────────────────────────────────────────── */}
      <div className="flex items-center gap-1 border-b border-border">
        {([
          ["ledger",  "Expense ledger"],
          // Payroll, for the roles allowed to see it. Filtered out rather
          // than greyed like the two unbuilt tabs below: this one exists, it
          // is simply not this caller's.
          ...(canSeeDriverPay ? [["driver_pay", "Driver pay"]] : []),
          ["by_unit", "By unit"],
          ["vendors", "Vendors"],
          ["recurring", "Recurring bills"],
        ] as [Tab, string][]).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`px-3 py-2 text-xs font-mono transition-colors border-b-2 -mb-px ${
              tab === key
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            {label}
          </button>
        ))}
        {/* Not built yet. Shown rather than hidden so the shape of the page
            is honest about what is coming. */}
        {["Mile log", "Reminders"].map((label) => (
          <span
            key={label}
            title="Not available yet"
            className="px-3 py-2 text-xs font-mono text-muted-foreground/40 cursor-not-allowed"
          >
            {label}
          </span>
        ))}
      </div>

      {/* ─── Filter bar ──────────────────────────────────────────── */}
      {/* The ledger's filters — a date range over when money was spent, a
          source, a review status — have no meaning for a forecast. The
          Recurring bills tab carries its own toolbar instead. */}
      {!isRecurring && (
      <div className="bg-card border border-border rounded-md px-4 py-3 flex flex-wrap items-end gap-3">
        <DateRangeFilter from={dateFrom} to={dateTo} onChange={(f, t) => { setDateFrom(f); setDateTo(t); setPage(1); }} />
        <FilterSelect
          label="Methods"
          value={paymentMethod}
          onChange={filterSetter(setPaymentMethod)}
          options={(ref?.expensePaymentMethods ?? []).map((m) => ({ value: m, label: paymentLabel(m) }))}
        />
        <FilterSelect
          label="Status"
          value={reviewStatus}
          onChange={filterSetter(setReviewStatus)}
          options={(ref?.expenseReviewStatuses ?? []).map((s) => ({ value: s, label: reviewLabel(s) }))}
          width={130}
        />
        <FilterSelect
          label="Sources"
          value={source}
          onChange={filterSetter(setSource)}
          options={sourceOptions}
          width={140}
        />
        <FilterSelect
          label="Units"
          value={unit}
          onChange={filterSetter(setUnit)}
          options={unitOptions}
          width={150}
        />
        <label className="flex flex-col gap-1 flex-1 min-w-[160px]">
          <span className="text-[11px] font-mono text-muted-foreground">Search</span>
          <input
            type="search"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            placeholder="Description, vendor, card…"
            className="w-full rounded border border-border bg-input-background px-2 py-1.5 text-xs font-mono text-foreground placeholder:text-muted-foreground/45 focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/15"
          />
        </label>
        <Btn variant="outline" onClick={resetFilters}>
          <RotateCcw size={11} className="inline mr-1" />Reset
        </Btn>
      </div>
      )}

      {toast && (
        <div className={`flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-mono ${
          toast.ok
            ? "bg-emerald-500/10 border border-emerald-500/25 text-emerald-400"
            : "bg-red-500/10 border border-red-500/25 text-red-400"
        }`}>
          {toast.msg}
        </div>
      )}

      {/* ─── Content ─────────────────────────────────────────────── */}
      {/* Recurring bills owns its whole card — header, toolbar, table and
          the note about what Record payment does — so it replaces this one
          rather than being dropped inside it. */}
      {isRecurring ? (
        <RecurringBills trucks={trucks} trailers={trailers} onToast={showToast} onPaid={loadData} />
      ) : (
      <div className="bg-card border border-border rounded-md overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-foreground">
              {tab === "ledger" ? "Expenses"
                : tab === "driver_pay" ? "Driver pay"
                : tab === "by_unit" ? "By unit" : "Vendors"}
            </span>
            <span className="text-xs font-mono text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
              {tab === "ledger" || tab === "driver_pay" ? total
                : tab === "vendors" ? vendors.length : byUnit(items).length}
            </span>
          </div>
          <Btn variant="primary" onClick={() => setAdding(true)}>
            <Plus size={11} className="inline mr-1" />
            {tab === "driver_pay" ? "Add Payment" : "Add Expense"}
          </Btn>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-16 text-xs font-mono text-muted-foreground">Loading…</div>
        ) : error ? (
          <div className="flex flex-col items-center justify-center py-16 gap-3">
            <p className="text-xs font-mono text-red-400">{error}</p>
            <Btn variant="outline" onClick={loadData}>Retry</Btn>
          </div>
        ) : tab === "ledger" ? (
          <LedgerTable
            items={items}
            integrationName={(slug) => ref?.integrations.find((i) => i.slug === slug)?.name}
            onOpen={setSelected}
            onEdit={handleEdit}
            onVerify={handleVerify}
            onDelete={handleDelete}
          />
        ) : tab === "driver_pay" ? (
          <DriverPayTable
            items={items}
            onOpen={setSelected}
            onEdit={handleEdit}
            onVerify={handleVerify}
            onDelete={handleDelete}
          />
        ) : tab === "by_unit" ? (
          <ByUnitTable rows={byUnit(items)} />
        ) : (
          <VendorsTable rows={vendors} />
        )}

        {(tab === "ledger" || tab === "driver_pay") && !loading && !error && (
          <div className="flex items-center justify-between px-4 py-2.5 border-t border-border">
            <span className="text-xs font-mono text-muted-foreground">
              {total === 0
                ? tab === "driver_pay" ? "No payments in this range" : "No expenses in this range"
                : `Showing ${(page - 1) * PAGE_SIZE + 1}–${Math.min(page * PAGE_SIZE, total)} of ${total}`}
            </span>
            <div className="flex items-center gap-2">
              <Btn variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Btn>
              <span className="text-xs font-mono text-muted-foreground">{page} / {pages}</span>
              <Btn variant="outline" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Btn>
            </div>
          </div>
        )}
      </div>
      )}

      {selected && (
        <ExpenseDrawer
          expense={selected}
          integrationName={(slug) => ref?.integrations.find((i) => i.slug === slug)?.name}
          onClose={() => setSelected(null)}
          onEdit={selected.source ? undefined : () => handleEdit(selected)}
          onSaved={async () => { setSelected(null); await loadData(); showToast(true, "Expense updated."); }}
          onRefresh={loadData}
          onDelete={() => handleDelete(selected)}
          onError={(msg) => showToast(false, msg)}
        />
      )}

      {(adding || editing) && (
        <AddExpenseModal
          // Keyed so switching from one row's edit to another's starts fresh.
          key={editing ? `edit-${editing.id}` : "add"}
          expense={editing ?? undefined}
          categories={ref?.expenseCategories ?? []}
          paymentMethods={ref?.expensePaymentMethods ?? []}
          payTypes={ref?.driverPaymentTypes ?? []}
          // Opened from the Driver pay tab, it opens as a payment: the whole
          // point of that tab is not having to find the category first.
          initialCategory={tab === "driver_pay" ? DRIVER_PAY : undefined}
          trucks={trucks}
          trailers={trailers}
          onClose={() => { setAdding(false); setEditing(null); }}
          onRefresh={loadData}
          onSaved={async () => {
            const wasPayment = editing ? editing.category === DRIVER_PAY : tab === "driver_pay";
            const verb = editing ? "updated" : "added";
            setAdding(false);
            setEditing(null);
            await loadData();
            showToast(true, wasPayment ? `Payment ${verb}.` : `Expense ${verb}.`);
          }}
          onError={(msg) => showToast(false, msg)}
        />
      )}
    </div>
  );
}

// ─── Ledger table ────────────────────────────────────────────────────────────

function LedgerTable({ items, integrationName, onOpen, onEdit, onVerify, onDelete }: {
  items: ExpenseItem[];
  integrationName: (slug: string) => string | undefined;
  onOpen: (e: ExpenseItem) => void;
  onEdit: (e: ExpenseItem) => void;
  onVerify: (e: ExpenseItem) => void;
  onDelete: (e: ExpenseItem) => void;
}) {
  const headers = ["Date", "Category", "Description", "Vendor", "Method", "Amount", "Savings", "Receipt", "Status", "Odometer", "Source", ""];

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1220px]">
        <thead>
          <tr className="border-b border-border bg-muted/40">
            {headers.map((h, i) => (
              <th key={`${h}-${i}`} className="text-left px-3 py-2.5 text-xs font-mono text-muted-foreground tracking-wider whitespace-nowrap">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((e) => {
            const Icon   = categoryIcon(e.category);
            const amount = money(e.amount, e.currency);

            // The fuel detail's own figure where there is one, the row's
            // discount otherwise: a discounted toll has no gallons but still
            // saved money, and showing it a dash would hide that.
            const fuel    = e.fuel_detail;
            const saved   = money(fuel?.savings_amount ?? e.discount_amount, e.currency);
            const perUnit = unitSavings(fuel?.unit_price, fuel?.retail_unit_price, e.currency);

            return (
              <tr
                key={e.id}
                onClick={() => onOpen(e)}
                className="border-b border-border/50 hover:bg-muted/40 transition-colors cursor-pointer"
              >
                <td className="px-3 py-2.5 whitespace-nowrap text-xs font-mono text-foreground">
                  {formatDate(e.occurred_on)}
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap">
                  <span className="inline-flex items-center gap-1.5 text-xs font-mono text-foreground">
                    <Icon size={11} style={{ color: categoryColor(e.category) }} />
                    {rowCategoryLabel(e)}
                  </span>
                </td>
                <td className="px-3 py-2.5">
                  <div className="text-xs font-mono text-foreground">{e.description ?? "—"}</div>
                  {unitLabels(e).length > 0 && (
                    <div className="text-[11px] text-muted-foreground mt-0.5">
                      {unitLabels(e).join(" · ")}
                    </div>
                  )}
                </td>
                <td className="px-3 py-2.5">
                  {/* A payment's payee sits where a purchase's vendor does. */}
                  <div className="text-xs font-mono text-foreground">
                    {e.category === DRIVER_PAY ? (driverName(e) ?? "—") : (e.vendor_name ?? "—")}
                  </div>
                  {(e.location_city || e.location_state) && (
                    <div className="text-[11px] text-muted-foreground mt-0.5">
                      {[e.location_city, e.location_state].filter(Boolean).join(", ")}
                    </div>
                  )}
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap">
                  <div className="text-xs font-mono text-foreground">{paymentLabel(e.payment_method)}</div>
                  {e.card_last4 && (
                    <div className="text-[11px] text-muted-foreground mt-0.5">•••• {e.card_last4}</div>
                  )}
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap text-xs font-mono font-semibold text-foreground">
                  {/* Absent, not zero: a caller without expenses.view_amounts
                      gets the row with the figures stripped. */}
                  {amount ?? <span className="text-muted-foreground/50">—</span>}
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap">
                  {saved ? (
                    <>
                      <div className="text-xs font-mono font-semibold text-emerald-400">{saved}</div>
                      {perUnit && (
                        <div className="text-[11px] text-muted-foreground mt-0.5">
                          {perUnit}/{fuel?.quantity_unit ?? "gal"}
                        </div>
                      )}
                    </>
                  ) : (
                    <span className="text-muted-foreground/50">—</span>
                  )}
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap">
                  {/* The count, not a bare clip: a row can now carry several
                      and "how many" is the question somebody chasing a
                      missing invoice is actually asking. */}
                  <AttachmentsCell files={rowDocuments(e)} labels={{ ...MAINT_DOC_LABELS, ...DOC_LABELS }} />
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap">
                  <StatusPill label={reviewLabel(e.review_status)} color={reviewColor(e.review_status)} />
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap text-xs font-mono text-muted-foreground">
                  {num(e.odometer_miles) ? `${num(e.odometer_miles)} mi` : "—"}
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap">
                  <span className={`text-[11px] font-mono ${e.source ? "text-primary" : "text-muted-foreground"}`}>
                    {sourceLabel(e.source, e.source ? integrationName(e.source) : undefined)}
                  </span>
                </td>
                <td className="px-3 py-2.5" onClick={(ev) => ev.stopPropagation()}>
                  <ActionsMenu
                    items={[
                      { label: "Edit", onClick: () => onEdit(e), icon: Pencil },
                      ...(e.review_status === "verified"
                        ? []
                        : [{ label: "Mark verified", onClick: () => onVerify(e), icon: CheckCircle }]),
                      { label: "Delete", onClick: () => onDelete(e), icon: Trash2, variant: "danger" as const },
                    ]}
                  />
                </td>
              </tr>
            );
          })}
          {items.length === 0 && (
            <tr>
              <td colSpan={headers.length} className="px-3 py-10 text-center text-xs font-mono text-muted-foreground">
                No expenses found
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

// ─── Driver pay ──────────────────────────────────────────────────────────────

/**
 * Payroll, read as payroll.
 *
 * The same rows LedgerTable renders — one `expense` each, category driver_pay
 * — but the columns a settlement is recognised by rather than the ones a fuel
 * purchase is: who was paid, which truck, what kind of payment, how much.
 * Vendor, savings, odometer and source all stay out; a payment to a driver
 * has no vendor and no gallons, and every row here is hand-entered until
 * settlements exist to post them.
 *
 * `Truck` reads the row's own truck, not the driver's current assignment. It
 * is filled from that assignment when the payment is written and then left
 * alone — a settlement from March has to go on naming the truck it was earned
 * in after the driver moves to another one.
 */
function DriverPayTable({ items, onOpen, onEdit, onVerify, onDelete }: {
  items: ExpenseItem[];
  onOpen: (e: ExpenseItem) => void;
  onEdit: (e: ExpenseItem) => void;
  onVerify: (e: ExpenseItem) => void;
  onDelete: (e: ExpenseItem) => void;
}) {
  const headers = ["Date", "Driver", "Truck", "Type", "Description", "Amount", "Method", "Receipt", "Status", ""];

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[980px]">
        <thead>
          <tr className="border-b border-border bg-muted/40">
            {headers.map((h, i) => (
              <th key={`${h}-${i}`} className="text-left px-3 py-2.5 text-xs font-mono text-muted-foreground tracking-wider whitespace-nowrap">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((e) => {
            const amount = money(e.amount, e.currency);
            const driver = driverName(e);
            const period = payPeriodLabel(e);

            return (
              <tr
                key={e.id}
                onClick={() => onOpen(e)}
                className="border-b border-border/50 hover:bg-muted/40 transition-colors cursor-pointer"
              >
                <td className="px-3 py-2.5 whitespace-nowrap text-xs font-mono text-foreground">
                  {formatDate(e.occurred_on)}
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap">
                  {/* A payment with nobody attached is a filing mistake worth
                      seeing rather than hiding behind a dash. */}
                  {driver
                    ? <span className="text-xs font-mono text-foreground">{driver}</span>
                    : <span className="text-xs font-mono text-amber-400">Unassigned</span>}
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap text-xs font-mono text-muted-foreground">
                  {e.truck?.truck_number ?? "—"}
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap">
                  <span className="text-xs font-mono text-foreground">{rowPayTypeLabel(e)}</span>
                </td>
                <td className="px-3 py-2.5">
                  <div className="text-xs font-mono text-foreground">{e.description ?? "—"}</div>
                  {period && (
                    <div className="text-[11px] text-muted-foreground mt-0.5">Pay period {period}</div>
                  )}
                  {e.load && (
                    <div className="text-[11px] text-muted-foreground mt-0.5">
                      Load {e.load.reference_number ?? `#${e.load.id}`}
                    </div>
                  )}
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap text-xs font-mono font-semibold text-foreground">
                  {/* Absent, not zero — same as the ledger. */}
                  {amount ?? <span className="text-muted-foreground/50">—</span>}
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap text-xs font-mono text-foreground">
                  {paymentLabel(e.payment_method)}
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap">
                  <AttachmentsCell files={rowDocuments(e)} labels={{ ...MAINT_DOC_LABELS, ...DOC_LABELS }} />
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap">
                  <StatusPill label={reviewLabel(e.review_status)} color={reviewColor(e.review_status)} />
                </td>
                <td className="px-3 py-2.5" onClick={(ev) => ev.stopPropagation()}>
                  <ActionsMenu
                    items={[
                      { label: "Edit", onClick: () => onEdit(e), icon: Pencil },
                      ...(e.review_status === "verified"
                        ? []
                        : [{ label: "Mark verified", onClick: () => onVerify(e), icon: CheckCircle }]),
                      { label: "Delete", onClick: () => onDelete(e), icon: Trash2, variant: "danger" as const },
                    ]}
                  />
                </td>
              </tr>
            );
          })}
          {items.length === 0 && (
            <tr>
              <td colSpan={headers.length} className="px-3 py-10 text-center text-xs font-mono text-muted-foreground">
                No driver payments found
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

// ─── Row labels ──────────────────────────────────────────────────────────────

/** The payee's name, `#id` when it has none, null when nobody is attached. */
function driverName(e: ExpenseItem): string | null {
  return e.driver
    ? `${e.driver.first_name ?? ""} ${e.driver.last_name ?? ""}`.trim() || `#${e.driver.id}`
    : null;
}

/** "Other — Yard rent" for a labelled Other expense, the plain category otherwise. */
function rowCategoryLabel(e: ExpenseItem): string {
  return e.category === "other" && e.subcategory
    ? `${categoryLabel(e.category)} — ${e.subcategory}`
    : categoryLabel(e.category);
}

/** "Other — Fuel bonus" for a described Other pay type, the plain type otherwise. */
function rowPayTypeLabel(e: ExpenseItem): string {
  return e.subcategory === "other" && e.pay_type_note
    ? `${payTypeLabel(e.subcategory)} — ${e.pay_type_note}`
    : payTypeLabel(e.subcategory);
}

/** "11/23/2026 – 11/30/2026", one end alone when only one is set, else null. */
function payPeriodLabel(e: ExpenseItem): string | null {
  const from = e.pay_period_start ? formatDate(e.pay_period_start) : "";
  const to   = e.pay_period_end   ? formatDate(e.pay_period_end)   : "";
  if (!from && !to) return null;
  return from && to ? `${from} – ${to}` : (from || to);
}

/**
 * Past drivers are left out of a picker: nobody is paid, or charged a cost
 * for, a driver who has left. `keepId` is the driver a row being edited
 * already names, kept so editing an old payment does not silently drop them.
 */
function pickableDrivers(drivers: DriverItem[], keepId: string): DriverItem[] {
  return drivers.filter((d) =>
    String(d.id) === keepId || (d.status !== "terminated" && !d.terminated_at));
}

// ─── By unit ─────────────────────────────────────────────────────────────────

interface UnitRow { key: string; label: string; count: number; total: number; hasAmounts: boolean }

/**
 * Groups the *current page*, and says so in the UI.
 *
 * A real per-unit report belongs on the server next to the summary endpoint;
 * grouping a page is a useful glance, not a report, and labelling it honestly
 * beats quietly presenting a partial total as a complete one. The Units filter
 * is the way to a whole-set figure for one unit — it narrows the KPI tiles,
 * which are server-side totals over everything that matches.
 *
 * Trucks and trailers share the list rather than splitting into two reports:
 * the question this answers is "what is each unit costing me", and a trailer is
 * a unit. See unitKey() for why a row carrying both books to the tractor.
 */
function byUnit(items: ExpenseItem[]): UnitRow[] {
  const rows = new Map<string, UnitRow>();

  for (const e of items) {
    const key   = unitKey(e);
    const label = unitLabels(e)[0] ?? "Unassigned";
    const row   = rows.get(key) ?? { key, label, count: 0, total: 0, hasAmounts: false };

    row.count += 1;
    if (e.amount !== undefined && e.amount !== null) {
      row.total += Number(e.amount);
      row.hasAmounts = true;
    }
    rows.set(key, row);
  }

  return Array.from(rows.values()).sort((a, b) => b.total - a.total);
}

function ByUnitTable({ rows }: { rows: UnitRow[] }) {
  return (
    <>
      <div className="px-4 py-2 border-b border-border bg-muted/20">
        <span className="text-[11px] font-mono text-muted-foreground">
          Grouped from the expenses on this page — page through to see the rest.
          A cost carrying both a truck and a trailer is counted once, on the truck.
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px]">
          <thead>
            <tr className="border-b border-border bg-muted/40">
              {["Unit", "Transactions", "Total"].map((h) => (
                <th key={h} className="text-left px-3 py-2.5 text-xs font-mono text-muted-foreground tracking-wider">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-b border-border/50 hover:bg-muted/40 transition-colors">
                <td className="px-3 py-2.5 text-xs font-mono text-foreground">{r.label}</td>
                <td className="px-3 py-2.5 text-xs font-mono text-muted-foreground">{r.count}</td>
                <td className="px-3 py-2.5 text-xs font-mono font-semibold text-foreground">
                  {r.hasAmounts ? money(String(r.total)) : <span className="text-muted-foreground/50">—</span>}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan={3} className="px-3 py-10 text-center text-xs font-mono text-muted-foreground">Nothing to group</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ─── Vendors ─────────────────────────────────────────────────────────────────

function VendorsTable({ rows }: { rows: VendorTotal[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[520px]">
        <thead>
          <tr className="border-b border-border bg-muted/40">
            {["Vendor", "Transactions", "Total spend"].map((h) => (
              <th key={h} className="text-left px-3 py-2.5 text-xs font-mono text-muted-foreground tracking-wider">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.vendor} className="border-b border-border/50 hover:bg-muted/40 transition-colors">
              <td className="px-3 py-2.5 text-xs font-mono text-foreground">{r.vendor}</td>
              <td className="px-3 py-2.5 text-xs font-mono text-muted-foreground">{r.count}</td>
              <td className="px-3 py-2.5 text-xs font-mono font-semibold text-foreground">
                {money(r.amount) ?? <span className="text-muted-foreground/50">—</span>}
              </td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr><td colSpan={3} className="px-3 py-10 text-center text-xs font-mono text-muted-foreground">No vendors in this range</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

// ─── Detail drawer ───────────────────────────────────────────────────────────

function ExpenseDrawer({ expense, integrationName, onClose, onEdit, onSaved, onRefresh, onDelete, onError }: {
  expense: ExpenseItem;
  integrationName: (slug: string) => string | undefined;
  onClose: () => void;
  /** Opens the full form. Absent for an imported row, whose figures its provider owns. */
  onEdit?: () => void;
  onSaved: () => void | Promise<void>;
  /** Reload the ledger without closing — the documents tiles need it. */
  onRefresh: () => void | Promise<void>;
  onDelete: () => void;
  onError: (msg: string) => void;
}) {
  const { user } = useAuth();
  const { data: ref } = useRefData();
  const [notes,  setNotes]  = useState(expense.notes ?? "");
  const [review, setReview] = useState(expense.review_status);
  const [saving, setSaving] = useState(false);

  const imported = Boolean(expense.source);
  const fuel     = expense.fuel_detail;

  // Shown as the hint under "Saved vs retail": the two prices are both on
  // screen already, but the number an owner quotes is the gap between them.
  const fuelPerUnit = fuel ? unitSavings(fuel.unit_price, fuel.retail_unit_price) : null;

  async function save() {
    setSaving(true);
    try {
      await apiUpdateExpense(expense.id, { notes, reviewStatus: review });
      await onSaved();
    } catch (e) {
      onError(e instanceof ApiError ? e.message : "Save failed.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <SlideDrawer
      open
      onClose={onClose}
      title={expense.description ?? rowCategoryLabel(expense)}
      badge={categoryLabel(expense.category).toUpperCase()}
      titleExtra={onEdit ? (
        <Btn variant="outline" onClick={onEdit}>
          <Pencil size={11} className="inline mr-1" />Edit details
        </Btn>
      ) : undefined}
      onSave={save}
      saving={saving}
      onDelete={onDelete}
    >
      <DrawerSection title="Expense">
        <DrawerFieldRow cols={2}>
          <DrawerField
            label={expense.category === DRIVER_PAY ? "Payment date" : "Date"}
            value={formatDate(expense.occurred_on)}
            readOnly
          />
          <DrawerField label="Amount" value={money(expense.amount, expense.currency) ?? "Hidden"} readOnly mono />
        </DrawerFieldRow>
        <DrawerFieldRow cols={2}>
          {/* Payroll has a payee, not a vendor, and the kind of payment is
              what the Vendor cell would otherwise hold nothing but a dash in
              place of. Same column, different question. */}
          {expense.category === DRIVER_PAY
            ? <DrawerField label="Pay type" value={rowPayTypeLabel(expense)} readOnly />
            : <DrawerField label="Vendor"   value={expense.vendor_name ?? "—"} readOnly />}
          <DrawerField label="Method"  value={paymentLabel(expense.payment_method)} readOnly />
        </DrawerFieldRow>
        {expense.category === DRIVER_PAY && (
          <DrawerField label="Pay period" value={payPeriodLabel(expense) ?? "—"} readOnly />
        )}
        <DrawerFieldRow cols={2}>
          <DrawerField
            label="Location"
            value={[expense.location_city, expense.location_state, expense.location_zip].filter(Boolean).join(", ") || "—"}
            readOnly
          />
          <DrawerField
            label="Odometer"
            value={num(expense.odometer_miles) ? `${num(expense.odometer_miles)} mi` : "—"}
            readOnly
          />
        </DrawerFieldRow>
        <DrawerFieldRow cols={3}>
          <DrawerField label="Truck"   value={expense.truck?.truck_number ?? "Unassigned"} readOnly />
          <DrawerField label="Trailer" value={expense.trailer?.trailer_number ?? "Unassigned"} readOnly />
          <DrawerField
            label="Driver"
            value={expense.driver ? `${expense.driver.first_name ?? ""} ${expense.driver.last_name ?? ""}`.trim() || "—" : "—"}
            readOnly
          />
        </DrawerFieldRow>
      </DrawerSection>

      {fuel && (
        <DrawerSection title="Fuel">
          <DrawerFieldRow cols={2}>
            <DrawerField label="Quantity" value={num(fuel.quantity, 3) ? `${num(fuel.quantity, 3)} ${fuel.quantity_unit ?? "gal"}` : "—"} readOnly mono />
            <DrawerField label="Grade"    value={fuel.fuel_grade ?? "—"} readOnly />
          </DrawerFieldRow>
          <DrawerFieldRow cols={2}>
            <DrawerField label="Price / unit"  value={money(fuel.unit_price) ?? "Hidden"} readOnly mono />
            <DrawerField label="Retail / unit" value={money(fuel.retail_unit_price) ?? "Hidden"} readOnly mono />
          </DrawerFieldRow>
          <DrawerFieldRow cols={2}>
            <DrawerField
              label="Saved vs retail"
              value={money(fuel.savings_amount) ?? "Hidden"}
              hint={fuelPerUnit ? `${fuelPerUnit} off every ${fuel.quantity_unit ?? "gal"}` : undefined}
              readOnly
              mono
            />
            <DrawerField label="Non-fuel"        value={money(fuel.non_fuel_amount) ?? "Hidden"} readOnly mono />
          </DrawerFieldRow>
        </DrawerSection>
      )}

      <DrawerSection title="Review">
        <DrawerSelect label="Status" value={review} onChange={setReview}>
          <option value="unverified">Unverified</option>
          <option value="verified">Verified</option>
          <option value="flagged">Flagged</option>
        </DrawerSelect>
        <DrawerTextarea label="Notes" value={notes} onChange={setNotes} rows={3} />
      </DrawerSection>

      {/* Between Review and Provenance on purpose: the paperwork is what a
          reviewer wants in front of them while deciding whether the row is
          verified, and it is not provenance — a receipt somebody photographed
          says nothing about which integration produced the row. */}
      <DrawerSection title="Documents">
        <DocumentTiles
          scope="expense"
          mode="live"
          cols={3}
          types={ref?.expenseDocumentTypes ?? DOC_FALLBACK_TYPES}
          labels={DOC_LABELS}
          hints={DOC_HINTS}
          editable={can(user, "expenses.upload_receipt")}
          parentId={expense.id}
          documents={expense.documents ?? []}
          onChanged={() => { void onRefresh(); }}
        />
        <MaintenanceDocuments expense={expense} />
      </DrawerSection>

      <DrawerSection title="Provenance">
        <DrawerField
          label="Source"
          value={sourceLabel(expense.source, expense.source ? integrationName(expense.source) : undefined)}
          readOnly
        />
        {imported && (
          <>
            <DrawerField label="Provider reference" value={expense.external_id ?? "—"} readOnly mono />
            <DrawerField
              label="Last synced"
              value={expense.imported_at ? formatDate(expense.imported_at.slice(0, 10)) : "—"}
              readOnly
            />
            <p className="text-[11px] text-muted-foreground px-1">
              Amounts, dates and the merchant come from the provider and are refreshed on
              every sync. The truck, trailer, driver, notes and review status are yours
              and are never overwritten.
            </p>
          </>
        )}
      </DrawerSection>
    </SlideDrawer>
  );
}

// ─── Add / edit ──────────────────────────────────────────────────────────────

function AddExpenseModal({ expense, categories, paymentMethods, payTypes, initialCategory, trucks, trailers, onClose, onSaved, onRefresh, onError }: {
  /** The row being edited. Absent when adding. */
  expense?: ExpenseItem;
  categories: string[];
  paymentMethods: string[];
  /** Kinds of driver payment, for the pay-type select. RefData's own set. */
  payTypes: string[];
  /** Which category to open on. The Driver pay tab opens on driver_pay. */
  initialCategory?: string;
  trucks: TruckItem[];
  trailers: TrailerItem[];
  onClose: () => void;
  onSaved: () => void | Promise<void>;
  /** Reload the page's rows without closing — live document tiles need it. */
  onRefresh: () => void | Promise<void>;
  onError: (msg: string) => void;
}) {
  const today = new Date().toISOString().slice(0, 10);
  const isEdit = expense !== undefined;
  const startCategory = expense?.category ?? initialCategory ?? "fuel";

  // Hooks rather than two more props: `categories` and `paymentMethods` are
  // passed in because the page already had them in hand, but the document
  // kinds and the caller's permission are needed nowhere else on the page.
  const { user } = useAuth();
  const { data: ref } = useRefData();
  const documentTypes = ref?.expenseDocumentTypes ?? DOC_FALLBACK_TYPES;
  const canAttach = can(user, "expenses.upload_receipt");

  const [category,    setCategory]    = useState(startCategory);
  const [payType,     setPayType]     = useState(
    expense?.category === DRIVER_PAY && expense.subcategory ? expense.subcategory : "settlement");
  // What "Other" means, in the user's words: the pay type's for a payment,
  // the category's for anything else. Two boxes because they are two columns.
  const [payTypeNote, setPayTypeNote] = useState(expense?.pay_type_note ?? "");
  const [otherLabel,  setOtherLabel]  = useState(
    expense?.category === "other" ? (expense.subcategory ?? "") : "");
  const [periodFrom,  setPeriodFrom]  = useState(expense?.pay_period_start ?? "");
  const [periodTo,    setPeriodTo]    = useState(expense?.pay_period_end ?? "");
  const [description, setDescription] = useState(expense?.description ?? "");
  const [amount,      setAmount]      = useState(expense?.amount ?? "");
  const [date,        setDate]        = useState(expense?.occurred_on ?? today);
  const [vendor,      setVendor]      = useState(expense?.vendor_name ?? "");
  const [method,      setMethod]      = useState(isEdit ? (expense.payment_method ?? "") : "credit_card");
  const [truckId,     setTruckId]     = useState(expense?.truck ? String(expense.truck.id) : "");
  const [trailerId,   setTrailerId]   = useState(expense?.trailer ? String(expense.trailer.id) : "");
  const [driverId,    setDriverId]    = useState(expense?.driver ? String(expense.driver.id) : "");
  const [odometer,    setOdometer]    = useState(expense?.odometer_miles != null ? String(expense.odometer_miles) : "");
  const [notes,       setNotes]       = useState(expense?.notes ?? "");
  const [saving,      setSaving]      = useState(false);
  const [docs,        setDocs]        = useState<StagedDocument[]>([]);

  // Trucks and trailers arrive as props — the page holds them for the Units
  // filter. Drivers are wanted nowhere else, so they stay local.
  const [drivers, setDrivers] = useState<DriverItem[]>([]);

  useEffect(() => {
    let cancelled = false;
    apiListDrivers()
      .then((d) => { if (!cancelled) setDrivers(d); })
      .catch(() => { /* the select just stays empty; the expense saves without it */ });
    return () => { cancelled = true; };
  }, []);

  // Current drivers only, plus whoever the row being edited already names.
  const driverOptions = useMemo(
    () => pickableDrivers(drivers, expense?.driver ? String(expense.driver.id) : ""),
    [drivers, expense],
  );

  /**
   * Driver pay is the same form asking a different set of questions.
   *
   * A payment has a payee rather than a vendor, no odometer reading and no
   * trailer, and it does have a kind and a pay period — so those three fields
   * come out and the pay type and period go in. Driver stops being optional:
   * a payment nobody received is not a record of anything, and it is the
   * column the whole tab reads by.
   */
  const isDriverPay = category === DRIVER_PAY;

  const valid = category !== ""
    && String(amount).trim() !== ""
    && !Number.isNaN(Number(amount))
    && date !== ""
    && (!isDriverPay || driverId !== "");

  /**
   * The truck the chosen driver is in.
   *
   * Shown as the Truck select's default so the common case needs no second
   * choice. The API fills the same value in when the field is left empty, so
   * this is a convenience rather than the rule — and it is only ever a
   * default: once stored the column is a snapshot, which is what keeps an
   * old payment naming the truck it was earned in.
   */
  const driverTruckId = useMemo(() => {
    const driver = drivers.find((d) => String(d.id) === driverId);
    return driver?.assigned_truck ? String(driver.assigned_truck.id) : "";
  }, [drivers, driverId]);

  const effectiveTruckId = isDriverPay && truckId === "" ? driverTruckId : truckId;

  /**
   * What goes in `subcategory`: the pay type for payroll, the user's label
   * for Other. Any other category keeps what the row already had (a service
   * type, a fuel grade) as long as the category is unchanged.
   */
  function subcategoryFor(): string | null {
    if (isDriverPay) return payType;
    if (category === "other") return otherLabel.trim() || null;
    return isEdit && expense.category === category ? (expense.subcategory ?? null) : null;
  }

  async function save() {
    if (!valid) return;
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        category,
        subcategory: subcategoryFor(),
        payTypeNote: isDriverPay && payType === "other" ? (payTypeNote.trim() || null) : null,
        payPeriodStart: isDriverPay && periodFrom ? periodFrom : null,
        payPeriodEnd:   isDriverPay && periodTo   ? periodTo   : null,
        description: description || null,
        amount: Number(amount),
        // The API takes a datetime; a hand-entered expense is dated, not timed.
        occurredAt: `${date}T12:00:00Z`,
        vendorName: isDriverPay ? null : (vendor || null),
        paymentMethod: method || null,
        truck: effectiveTruckId ? Number(effectiveTruckId) : null,
        trailer: isDriverPay || !trailerId ? null : Number(trailerId),
        driver: driverId ? Number(driverId) : null,
        odometerMiles: isDriverPay || !odometer ? null : Number(odometer),
        notes: notes || null,
      };

      if (isEdit) {
        // Review status is left as it was: editing a figure is not the same
        // as somebody confirming the row. Documents are live tiles here and
        // were filed as they were attached.
        await apiUpdateExpense(expense.id, payload);
      } else {
        const created = await apiCreateExpense({ ...payload, reviewStatus: "verified" });

        // The files could not be sent with the POST — they are uploaded
        // against an expense id, which did not exist until a moment ago.
        // Sequential rather than parallel so a rejected file reports itself
        // rather than being one of four simultaneous failures.
        for (const doc of docs) {
          await apiUploadAttachment("expense", created.id, doc.file, doc.type);
        }
      }

      await onSaved();
    } catch (e) {
      // The expense itself may well have been created — this also catches a
      // document the API refused — so the message says what to check rather
      // than claiming nothing was saved.
      onError(e instanceof ApiError ? e.message
        : isEdit ? "Could not save the changes." : "Could not add the expense.");
    } finally {
      setSaving(false);
    }
  }

  const title = isDriverPay
    ? (isEdit ? "Edit Driver Payment" : "Add Driver Payment")
    : (isEdit ? "Edit Expense" : "Add Expense");

  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      subtitle={isDriverPay
        ? "Record a payment to a driver. It counts towards total operating expenses."
        : "Record a cost against your fleet."}
      width={620}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Btn variant="outline" onClick={onClose}>Cancel</Btn>
          <Btn variant="primary" onClick={save} disabled={!valid || saving}>
            {saving ? "Saving…"
              : isEdit ? "Save Changes"
              : isDriverPay ? "Save Payment" : "Save Expense"}
          </Btn>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <DrawerFieldRow cols={2}>
          <DrawerSelect label="Category" value={category} onChange={setCategory} required>
            {categories.map((c) => <option key={c} value={c}>{categoryLabel(c)}</option>)}
          </DrawerSelect>
          <DrawerField
            label={isDriverPay ? "Payment date" : "Date"}
            type="date"
            value={date}
            onChange={setDate}
            required
          />
        </DrawerFieldRow>

        {/* "Other" says nothing on its own, so it gets a name of its own —
            the same box an "Other" recurring bill has. */}
        {category === "other" && (
          <DrawerField
            label="What is it? (optional)"
            value={otherLabel}
            onChange={setOtherLabel}
            maxLength={60}
            hint="e.g. Yard rent, Parking"
          />
        )}

        {/* The week a settlement covers, which is not the day it was paid.
            The payment date above is what every total is bucketed by. */}
        {isDriverPay && (
          <DrawerFieldRow cols={2}>
            <DrawerField
              label="Pay period start"
              type="date"
              value={periodFrom}
              onChange={setPeriodFrom}
              max={periodTo || undefined}
            />
            <DrawerField
              label="Pay period end"
              type="date"
              value={periodTo}
              onChange={setPeriodTo}
              min={periodFrom || undefined}
            />
          </DrawerFieldRow>
        )}

        <DrawerField
          label={isDriverPay ? "Payment description" : "Description"}
          value={description}
          onChange={setDescription}
          hint={isDriverPay ? "What the payment was for — e.g. \"Week 48 settlement\"" : undefined}
        />

        <DrawerFieldRow cols={2}>
          <DrawerField label="Amount" type="number" value={String(amount)} onChange={setAmount} required mono />
          <DrawerSelect label="Payment method" value={method} onChange={setMethod}>
            {isEdit && <option value="">—</option>}
            {paymentMethods.map((m) => <option key={m} value={m}>{paymentLabel(m)}</option>)}
          </DrawerSelect>
        </DrawerFieldRow>

        {isDriverPay ? (
          <DrawerFieldRow cols={2}>
            <DrawerSelect label="Pay type" value={payType} onChange={setPayType} required>
              {(payTypes.length > 0 ? payTypes : ["settlement", "other"]).map((t) => (
                <option key={t} value={t}>{payTypeLabel(t)}</option>
              ))}
            </DrawerSelect>
            <DrawerSelect label="Driver" value={driverId} onChange={setDriverId} required>
              <option value="">Select a driver</option>
              {driverOptions.map((d) => (
                <option key={d.id} value={String(d.id)}>
                  {`${d.first_name ?? ""} ${d.last_name ?? ""}`.trim() || `#${d.id}`}
                </option>
              ))}
            </DrawerSelect>
          </DrawerFieldRow>
        ) : (
          <DrawerFieldRow cols={2}>
            <DrawerField label="Vendor" value={vendor} onChange={setVendor} />
            <DrawerField label="Odometer (mi)" type="number" value={odometer} onChange={setOdometer} mono />
          </DrawerFieldRow>
        )}

        {/* An "Other" pay type gets the same: the Type column then reads
            "Other — Fuel bonus" instead of a bare "Other". */}
        {isDriverPay && payType === "other" && (
          <DrawerField
            label="Describe the pay type (optional)"
            value={payTypeNote}
            onChange={setPayTypeNote}
            maxLength={60}
            hint="e.g. Fuel bonus, Layover pay"
          />
        )}

        {isDriverPay ? (
          /* One unit, not three: a payment belongs to the truck the driver
             earned it in, and a trailer or an odometer reading says nothing
             about it. Defaulted from the driver above and overridable, for
             the week somebody was in a spare tractor. */
          <DrawerSelect label="Truck" value={effectiveTruckId} onChange={setTruckId}>
            <option value="">Unassigned</option>
            {trucks.map((t) => (
              <option key={t.id} value={String(t.id)}>{t.truck_number ?? `#${t.id}`}</option>
            ))}
          </DrawerSelect>
        ) : (
          /* Truck and trailer are independent, not a choice between the two: a
             tyre invoice covering the tractor and the box behind it is one cost
             against both units, and the API records it that way. */
          <DrawerFieldRow cols={3}>
            <DrawerSelect label="Truck" value={truckId} onChange={setTruckId}>
              <option value="">Unassigned</option>
              {trucks.map((t) => (
                <option key={t.id} value={String(t.id)}>{t.truck_number ?? `#${t.id}`}</option>
              ))}
            </DrawerSelect>
            <DrawerSelect label="Trailer" value={trailerId} onChange={setTrailerId}>
              <option value="">Unassigned</option>
              {trailers.map((t) => (
                <option key={t.id} value={String(t.id)}>{t.trailer_number ?? `#${t.id}`}</option>
              ))}
            </DrawerSelect>
            <DrawerSelect label="Driver" value={driverId} onChange={setDriverId}>
              <option value="">Unassigned</option>
              {driverOptions.map((d) => (
                <option key={d.id} value={String(d.id)}>
                  {`${d.first_name ?? ""} ${d.last_name ?? ""}`.trim() || `#${d.id}`}
                </option>
              ))}
            </DrawerSelect>
          </DrawerFieldRow>
        )}

        <DrawerTextarea label="Notes" value={notes} onChange={setNotes} rows={2} />

        {/* Headed, matching the drawer's section and the Add Service modal —
            without it the three tiles read as three more fields. Live when
            editing: the row exists, so a file is filed the moment it lands. */}
        <div>
          <div className="text-xs font-mono text-muted-foreground mb-2">Documents</div>
          {isEdit ? (
            <DocumentTiles
              scope="expense"
              mode="live"
              cols={3}
              types={documentTypes}
              labels={DOC_LABELS}
              hints={DOC_HINTS}
              editable={canAttach}
              parentId={expense.id}
              documents={expense.documents ?? []}
              onChanged={() => { void onRefresh(); }}
            />
          ) : (
            <DocumentTiles
              scope="expense"
              mode="staged"
              cols={3}
              types={documentTypes}
              labels={DOC_LABELS}
              hints={DOC_HINTS}
              editable={canAttach}
              staged={docs}
              onStagedChange={setDocs}
            />
          )}
        </div>
      </div>
    </Modal>
  );
}
