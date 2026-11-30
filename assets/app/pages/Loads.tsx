import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import {
  Package, Truck as TruckIcon, CheckCircle, Clock, FileCheck, Plus, Trash2,
  CircleDollarSign, Gauge,
} from "lucide-react";
import {
  KpiCard, StatusPill, Btn, ActionsMenu,
} from "../lib/ui";
import {
  apiListLoads, apiDeleteLoad, ApiError, type LoadItem,
} from "../lib/api";
import { formatDate } from "../lib/validators";
import {
  LOAD_STATUS_LABEL, LOAD_STATUS_COLOR, driverLabel, brokerLabel, loadRefLabel, laneOf, rpm,
} from "../lib/loads";
import { money, num } from "../lib/expenses";

/**
 * The load's number over who tendered it.
 *
 * Two facts in one cell because they are read together: a dispatcher taking a
 * call needs the number being quoted at them and the name of whoever is
 * quoting it, and on a board this wide neither earns a column of its own.
 *
 * `loadRefLabel` leads with the broker's own load number and falls back to
 * this carrier's reference — see its docblock for why that way round. The
 * broker is muted because it is context for the number above it, not a second
 * identifier, and it truncates with the full name on hover: `display_name`
 * carries the DBA ("TQL (Total Quality Logistics)") and runs well past any
 * width this column can afford.
 */
function ReferenceCell({ load }: { load: LoadItem }) {
  const broker = brokerLabel(load.broker);

  return (
    <div className="flex flex-col gap-0.5 text-xs font-mono leading-tight">
      <span className="text-primary font-semibold">{loadRefLabel(load)}</span>
      <span
        className="block max-w-[180px] truncate text-muted-foreground"
        title={load.broker ? broker : undefined}
      >
        {broker}
      </span>
    </div>
  );
}

/**
 * The lane, as "Dallas, TX → Oklahoma City, OK".
 *
 * `laneOf` prefers the geocoded stops and falls back to the old
 * origin/destination text for loads whose stops were never geocoded. The
 * fallback is rendered muted so the two are distinguishable at a glance:
 * one is a lane, the other is whatever somebody typed.
 */
function LaneCell({ load }: { load: LoadItem }) {
  const lane = laneOf(load);
  if (!lane) return <span className="text-muted-foreground">—</span>;

  return (
    <div
      className={`flex items-center gap-1.5 ${lane.mapped ? "" : "text-muted-foreground"}`}
      title={lane.mapped ? undefined : "No geocoded stop — showing the entered addresses"}
    >
      <span className="truncate max-w-[160px]">{lane.from}</span>
      <span className="text-muted-foreground flex-shrink-0">→</span>
      <span className="truncate max-w-[160px]">{lane.to}</span>
    </div>
  );
}

/**
 * Truck over trailer, two lines in one cell.
 *
 * Read through optional chaining, not a truthiness test: the API drops null
 * members, and a load whose equipment is entirely unknown serializes as an
 * empty JSON **array**. `load.equipment ? … : "—"` would take the wrong
 * branch on every driverless load.
 */
function EquipmentCell({ load }: { load: LoadItem }) {
  const truck   = load.equipment?.truck_number;
  const trailer = load.equipment?.trailer_number;

  if (!truck && !trailer) return <span className="text-xs text-muted-foreground">—</span>;

  return (
    <div className="flex flex-col gap-0.5 text-xs font-mono leading-tight">
      <span className="text-foreground">{truck ?? "—"}</span>
      <span className="text-muted-foreground">{trailer ?? "—"}</span>
    </div>
  );
}

/**
 * How far the trip runs — the loaded legs plus the deadhead to pickup, the
 * same figure the RPM column's `tot` line divides by.
 *
 * A dash rather than a zero when the load has never been routed. These miles
 * are written only by LoadStopManager::refreshRouteCache, which needs every
 * stop geocoded and a map provider connected, so a load legitimately having
 * none is the common case — and "nobody has measured this" must not render
 * the same as "this travelled no distance".
 *
 * `est.` marks straight-line mileage, which runs under real road miles.
 */
function TripMilesCell({ load }: { load: LoadItem }) {
  const miles = load.total_miles;
  if (miles === null || miles === undefined || miles <= 0) {
    return <span className="text-xs text-muted-foreground">—</span>;
  }

  return (
    <span className="text-xs font-mono text-foreground">
      {num(miles)}
      {load.miles_source === "estimated" && (
        <span className="text-muted-foreground/60 ml-1">est.</span>
      )}
    </span>
  );
}

/**
 * Loaded over total rate per mile.
 *
 * Both are dashes rather than zeros whenever the figure would be meaningless
 * — no rate (the caller may not hold `loads.view_rate`), or no miles because
 * the load was never routed.
 *
 * `est.` marks figures computed from estimated mileage: that is straight-line
 * distance, which runs under real road miles, so the RPM derived from it
 * reads high. Until trucks report a position there is no deadhead leg, so
 * `total_miles` equals `loaded_miles` and the two lines show the same number.
 */
function RpmCell({ load }: { load: LoadItem }) {
  const loaded = rpm(load.rate, load.loaded_miles);
  const total  = rpm(load.rate, load.total_miles);

  if (!loaded && !total) return <span className="text-xs text-muted-foreground">—</span>;

  return (
    <div className="flex flex-col gap-0.5 text-xs font-mono leading-tight">
      <span className="text-foreground">
        {loaded ?? "—"} <span className="text-muted-foreground/60">ld</span>
      </span>
      <span className="text-muted-foreground">
        {total ?? "—"} <span className="text-muted-foreground/60">
          {load.miles_source === "estimated" ? "tot est." : "tot"}
        </span>
      </span>
    </div>
  );
}

/**
 * What the Total Revenue and Avg. RPM tiles report, over whichever loads the
 * status chips currently show — so the tiles summarise the table beneath them
 * rather than a different set of loads.
 *
 * Cancelled loads are left out of both figures, the exclusion
 * LoadRepository::brokerRollup() already applies server-side: a cancelled
 * load's rate is money the company never earned. They have no chip of their
 * own, so this only ever subtracts from the "all" view.
 *
 * RPM is weighted — total revenue over total miles, not the mean of the
 * per-load figures — which is how the API computes `rate_per_mile`. Its
 * numerator counts only loads that also carry miles: folding in a priced but
 * unrouted load would add revenue with no distance under it and inflate the
 * rate for the whole fleet.
 *
 * `countable` is what the tiles are honest about themselves with. Both figures
 * have real gaps — a load nobody has priced, a load nobody has routed — and a
 * headline that silently averages over a fraction of the fleet is worse than
 * one that says which fraction.
 */
function revenueStats(loads: LoadItem[]) {
  let countable = 0, revenue = 0, priced = 0;
  let ratedRevenue = 0, ratedMiles = 0, rated = 0, estimated = false;

  for (const l of loads) {
    if (l.status === "cancelled") continue;
    countable++;

    const rate = l.rate;
    if (rate === null || rate === undefined || rate <= 0) continue;
    revenue += rate;
    priced++;

    const miles = l.total_miles;
    if (miles === null || miles === undefined || miles <= 0) continue;
    ratedRevenue += rate;
    ratedMiles   += miles;
    // Both halves, not just the miles — a load that has been routed but never
    // priced contributes nothing to a rate per mile, so counting it here would
    // name a bigger sample than the figure actually rests on.
    rated++;
    if (l.miles_source === "estimated") estimated = true;
  }

  return {
    countable, revenue, priced, rated, estimated,
    // rpm() already returns null rather than "$0.00" when either side is
    // missing, which is exactly the distinction these tiles need.
    avgRpm: rpm(ratedRevenue, ratedMiles),
  };
}

export default function Loads() {
  const navigate = useNavigate();

  const [items,        setItems]        = useState<LoadItem[]>([]);
  const [loading,      setLoading]      = useState(true);
  const [error,        setError]        = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [deleting,     setDeleting]     = useState(false);
  const [toast,        setToast]        = useState<{ ok: boolean; msg: string } | null>(null);

  async function loadData() {
    setLoading(true);
    setError(null);
    try {
      setItems(await apiListLoads());
    } catch {
      setError("Failed to load loads.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadData(); }, []);

  function showToast(ok: boolean, msg: string) {
    setToast({ ok, msg });
    setTimeout(() => setToast(null), 3000);
  }

  async function handleDelete(l: LoadItem) {
    const label = loadRefLabel(l);
    if (!window.confirm(`Delete ${label}? This cannot be undone.`)) return;
    setDeleting(true);
    try {
      await apiDeleteLoad(l.id);
      await loadData();
      showToast(true, "Load deleted");
    } catch (e) {
      showToast(false, e instanceof ApiError ? e.message : "Delete failed. Please try again.");
    } finally {
      setDeleting(false);
    }
  }

  /**
   * One tile per lifecycle state, each a filter. `cancelled` has no tile: it
   * is not a stage of the journey, it is the journey being called off, and a
   * chip counting it would sit beside four that count work in progress.
   * Cancelled loads are still in "Total Loads" and still reachable there.
   */
  const total     = items.length;
  const booked    = items.filter(l => l.status === "booked").length;
  const active    = items.filter(l => l.status === "active").length;
  const delivered = items.filter(l => l.status === "delivered").length;
  const completed = items.filter(l => l.status === "completed").length;

  const filtered = statusFilter === "all"
    ? items
    : items.filter(l => l.status === statusFilter);

  const stats = revenueStats(filtered);

  /**
   * Whether the caller holds `loads.view_rate`, read off the payload rather
   * than re-derived from their role: the API omits `rate` entirely without the
   * permission, so a payload carrying no rate anywhere is the API's own answer.
   *
   * Asked of every load rather than of `filtered`, so the money tiles don't
   * vanish when a chip happens to select only unpriced loads — that is a gap
   * in the data, which the tiles report, not a loss of permission.
   */
  const hasRates = items.some(l => l.rate !== null && l.rate !== undefined);

  return (
    <div className="flex flex-col gap-4">
      {/* KPIs */}
      <div className="flex gap-3 flex-wrap">
        <KpiCard label="Total Loads" value={total}     icon={Package}     accent="#6b7e96"                         active={statusFilter === "all"}       onClick={() => setStatusFilter("all")} />
        <KpiCard label="Booked"      value={booked}    icon={Clock}       accent={LOAD_STATUS_COLOR.booked}        active={statusFilter === "booked"}    onClick={() => setStatusFilter("booked")} />
        <KpiCard label="Active"      value={active}    icon={TruckIcon}   accent={LOAD_STATUS_COLOR.active}        active={statusFilter === "active"}    onClick={() => setStatusFilter("active")} />
        <KpiCard label="Delivered"   value={delivered} icon={CheckCircle} accent={LOAD_STATUS_COLOR.delivered}     active={statusFilter === "delivered"} onClick={() => setStatusFilter("delivered")} />
        <KpiCard label="Completed"   value={completed} icon={FileCheck}   accent={LOAD_STATUS_COLOR.completed}     active={statusFilter === "completed"} onClick={() => setStatusFilter("completed")} />
        {/* Statistics, not filters, unlike the five beside them — no onClick,
            so the tiles are inert. Hidden outright from a caller without
            loads.view_rate, who has no rate to total. */}
        {hasRates && (
          <>
            <KpiCard
              label="Total Revenue"
              value={stats.priced > 0 ? (money(String(stats.revenue)) ?? "—") : "—"}
              sub={stats.priced === 0
                ? "No priced loads"
                : stats.priced < stats.countable
                  ? `${stats.priced} of ${stats.countable} priced`
                  : undefined}
              icon={CircleDollarSign}
              accent="#10b981"
            />
            <KpiCard
              label="Avg. RPM"
              value={stats.avgRpm ?? "—"}
              sub={stats.rated === 0
                ? "No priced, routed loads"
                : `from ${stats.rated} of ${stats.countable} loads${stats.estimated ? " · est." : ""}`}
              icon={Gauge}
              accent="#3b82f6"
            />
          </>
        )}
      </div>

      {toast && (
        <div className={`flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-mono ${toast.ok ? "bg-emerald-500/10 border border-emerald-500/25 text-emerald-400" : "bg-red-500/10 border border-red-500/25 text-red-400"}`}>
          {toast.msg}
        </div>
      )}

      {/* Table */}
      <div className="bg-card border border-border rounded-md overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-foreground">Loads</span>
            <span className="text-xs font-mono text-muted-foreground bg-muted px-1.5 py-0.5 rounded">{filtered.length}</span>
          </div>
          <Btn variant="primary" onClick={() => navigate("/loads/new")}><Plus size={11} className="inline mr-1" />Add Load</Btn>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-16 text-xs font-mono text-muted-foreground">Loading…</div>
        ) : error ? (
          <div className="flex flex-col items-center justify-center py-16 gap-3">
            <p className="text-xs font-mono text-red-400">{error}</p>
            <Btn variant="outline" onClick={loadData}>Retry</Btn>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1260px]">
              <thead>
                <tr className="border-b border-border bg-muted/40">
                  {["Reference", "Lane", "Equipment", "Driver", "Pickup", "Delivery", "Rate", "Trip Miles", "RPM", "Status", ""].map(h => (
                    <th key={h} className="text-left px-3 py-2.5 text-xs font-mono text-muted-foreground tracking-wider whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.map(l => (
                  <tr
                    key={l.id}
                    onClick={() => navigate(`/loads/${l.id}`)}
                    onKeyDown={e => {
                      // A clickable row still has to be reachable without a
                      // mouse; Enter and Space are what a button would accept.
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        navigate(`/loads/${l.id}`);
                      }
                    }}
                    tabIndex={0}
                    aria-label={`Open load ${loadRefLabel(l)}`}
                    className="border-b border-border/50 hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring cursor-pointer transition-colors"
                  >
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <ReferenceCell load={l} />
                    </td>
                    <td className="px-3 py-2.5 text-xs text-foreground">
                      <LaneCell load={l} />
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <EquipmentCell load={l} />
                    </td>
                    <td className="px-3 py-2.5 text-xs text-foreground whitespace-nowrap">
                      {l.driver ? driverLabel(l.driver) : <span className="text-muted-foreground">Unassigned</span>}
                    </td>
                    <td className="px-3 py-2.5 text-xs font-mono text-muted-foreground whitespace-nowrap">
                      {l.pickup_date ? formatDate(l.pickup_date) : "—"}
                    </td>
                    <td className="px-3 py-2.5 text-xs font-mono text-muted-foreground whitespace-nowrap">
                      {l.delivery_date ? formatDate(l.delivery_date) : "—"}
                    </td>
                    <td className="px-3 py-2.5 text-xs font-mono text-foreground whitespace-nowrap">
                      {l.rate ? `$${Number(l.rate).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—"}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <TripMilesCell load={l} />
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <RpmCell load={l} />
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusPill
                        label={LOAD_STATUS_LABEL[l.status] ?? l.status}
                        color={LOAD_STATUS_COLOR[l.status] ?? "#6b7e96"}
                      />
                    </td>
                    {/* Opening the menu is not opening the load — the row's
                        own click has to stop at this cell. */}
                    <td className="px-3 py-2.5" onClick={e => e.stopPropagation()}>
                      <ActionsMenu items={[
                        { label: "Delete", onClick: () => handleDelete(l), icon: Trash2, variant: "danger" },
                      ]} />
                    </td>
                  </tr>
                ))}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={11} className="px-3 py-10 text-center text-xs font-mono text-muted-foreground">No loads found</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex items-center justify-between px-4 py-2.5 border-t border-border">
          <span className="text-xs font-mono text-muted-foreground">Showing {filtered.length} of {total} loads</span>
          {deleting && <span className="text-xs font-mono text-muted-foreground">Deleting…</span>}
        </div>
      </div>
    </div>
  );
}
