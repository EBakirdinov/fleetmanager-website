import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Wrench, AlertTriangle, CalendarClock, CircleDollarSign, Plus, Trash2, Pencil,
  ChevronRight, ChevronDown,
} from "lucide-react";
import {
  KpiCard, StatusPill, Btn, ActionsMenu, Modal, SlideDrawer, DrawerSection,
  DrawerField, DrawerSelect, DrawerTextarea, DrawerFieldRow, FilterSelect,
} from "../lib/ui";
import {
  apiListMaintenance, apiMaintenanceDue, apiMaintenanceVendors,
  apiMaintenanceTrucks, apiCreateMaintenance, apiUpdateMaintenance,
  apiDeleteMaintenance, apiListTrucks, apiListTrailers,
  apiListMaintenanceSchedules, apiCreateMaintenanceSchedule,
  apiDeleteMaintenanceSchedule, apiUploadAttachment, ApiError,
  type MaintenanceItem, type MaintenanceDueItem, type MaintenanceVendorRow,
  type MaintenanceScheduleItem, type MaintenanceTruckRow, type TruckItem,
  type TrailerItem, type MaintenanceLine,
} from "../lib/api";
import { useAuth } from "../lib/auth";
import { can } from "../lib/permissions";
import { useRefData } from "../lib/data";
import DocumentTiles, { AttachmentsCell, type StagedDocument } from "../components/DocumentTiles";
import DriverReportsPanel from "../components/driverInbox/DriverReportsPanel";
import { formatDate } from "../lib/validators";
import {
  serviceLabel, dueLabel, dueColor, maintenanceStateLabel,
  maintenanceStateColor, kindLabel, money, num, unitLabels,
} from "../lib/expenses";

type Tab = "due" | "records" | "schedules" | "vendors" | "driver_reports";

/** A repair being typed into the Add Service modal, before it is a row. */
type ServiceLineDraft = { serviceType: string; description: string; cost: string };

/**
 * What a visit's four document kinds are called. The set itself is the API's,
 * served in RefData — these are only the names, the same division of labour
 * DocumentsSection makes for a load's paperwork.
 */
const DOC_LABELS: Record<string, string> = {
  invoice:    "Invoice",
  work_order: "Work Order",
  photo:      "Photos",
  other:      "Other",
};

const DOC_HINTS: Record<string, string> = {
  invoice:    "What the shop billed",
  work_order: "What the visit was opened against",
  photo:      "The condition being paid for, before and after",
  other:      "Warranty cards, parts lists, inspection reports",
};

const DOC_FALLBACK_TYPES = ["invoice", "work_order", "photo", "other"];

export default function Maintenance() {
  const { data: ref } = useRefData();
  const { user } = useAuth();

  // The modal is a write surface, so it is only offered to a role that could
  // actually save it. canSeeAmounts is a separate question on purpose: repair
  // costs are gated by an Expenses field permission, not a Maintenance one, so
  // a role can hold maintenance.edit and still be served a record with no
  // figures in it at all.
  const canEdit       = can(user, "maintenance.edit");
  const canSeeAmounts = can(user, "expenses.view_amounts");

  const [tab, setTab] = useState<Tab>("due");

  const [due,       setDue]       = useState<MaintenanceDueItem[]>([]);
  const [records,   setRecords]   = useState<MaintenanceItem[]>([]);
  const [schedules, setSchedules] = useState<MaintenanceScheduleItem[]>([]);
  const [vendors,   setVendors]   = useState<MaintenanceVendorRow[]>([]);
  const [trucks,    setTrucks]    = useState<TruckItem[]>([]);
  const [trailers,  setTrailers]  = useState<TrailerItem[]>([]);
  const [truckRows, setTruckRows] = useState<MaintenanceTruckRow[]>([]);

  const [openTruck,  setOpenTruck]  = useState<TruckItem | null>(null);
  const [completing, setCompleting] = useState<{ truck: TruckItem; due: MaintenanceDueItem } | null>(null);
  const [editing,    setEditing]    = useState<MaintenanceItem | null>(null);
  /** The record whose detail drawer is open — a row click, not the ⋮ menu. */
  const [viewing,    setViewing]    = useState<MaintenanceItem | null>(null);

  const [serviceType, setServiceType] = useState("");
  const [state,       setState]       = useState("");
  /**
   * The Unit filter on Service history, holding `truck:<id>` or `trailer:<id>`.
   *
   * One control rather than two: a record belongs to a truck, a trailer, or
   * both, and two selects would invite picking one of each — which the API
   * reads as an AND and matches only the combined work orders.
   */
  const [unit,        setUnit]        = useState("");

  const [loading, setLoading] = useState(true);
  const [error,   setError]   = useState<string | null>(null);
  const [adding,  setAdding]  = useState(false);
  const [addingSchedule, setAddingSchedule] = useState(false);
  const [toast,   setToast]   = useState<{ ok: boolean; msg: string } | null>(null);

  /**
   * Trucks and trailers in one list, each labelled with its kind.
   *
   * Prefixed rather than grouped: the two numbering schemes are independent,
   * so "2051" alone does not say which kind of unit it is.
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

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [dueRows, recordRows, scheduleRows, vendorRows, truckList, trailerList, truckRollup] = await Promise.all([
        apiMaintenanceDue(),
        apiListMaintenance({
          count: 100,
          service_type: serviceType ? [serviceType] : undefined,
          state: state ? [state] : undefined,
          // One control, two API params. Only the chosen one is sent.
          truck:   unit.startsWith("truck:")   ? Number(unit.slice(6)) : undefined,
          trailer: unit.startsWith("trailer:") ? Number(unit.slice(8)) : undefined,
        }),
        apiListMaintenanceSchedules(),
        apiMaintenanceVendors(),
        apiListTrucks(),
        apiListTrailers(),
        apiMaintenanceTrucks(),
      ]);
      setDue(dueRows);
      setRecords(recordRows);
      setSchedules(scheduleRows);
      setVendors(vendorRows);
      setTrucks(truckList);
      setTrailers(trailerList);
      setTruckRows(truckRollup);
      setOpenTruck((prev) => (prev ? truckList.find((t) => t.id === prev.id) ?? null : null));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Failed to load maintenance.");
    } finally {
      setLoading(false);
    }
  }, [serviceType, state, unit]);

  useEffect(() => { loadData(); }, [loadData]);

  // Keep an open Edit Service modal pointed at the freshest copy of its
  // record. Attaching a document refetches the records, and the modal holds a
  // snapshot — without this it would go on showing the tiles as they were
  // before the upload. The modal's `key` is the record id, so replacing the
  // object does not remount it and half-typed edits survive.
  useEffect(() => {
    setEditing(prev => (prev ? records.find(r => r.id === prev.id) ?? prev : prev));
    setViewing(prev => (prev ? records.find(r => r.id === prev.id) ?? prev : prev));
  }, [records]);

  function showToast(ok: boolean, msg: string) {
    setToast({ ok, msg });
    setTimeout(() => setToast(null), 3000);
  }

  const overdue  = due.filter((d) => d.due_state === "overdue");
  const dueSoon  = due.filter((d) => d.due_state === "due_soon");

  // Spend is summed from the vendor rollup, which is already server-side and
  // already excludes estimates — so this agrees with the ledger by
  // construction rather than by coincidence.
  const totalSpend = vendors.reduce((sum, v) => sum + Number(v.total || 0), 0);
  const openEstimates = vendors.reduce((sum, v) => sum + Number(v.open_estimates || 0), 0);

  async function handleDelete(record: MaintenanceItem) {
    if (!window.confirm("Delete this record? Its expense line will be retired too.")) return;
    try {
      await apiDeleteMaintenance(record.id);
      setViewing(null);
      showToast(true, "Record deleted.");
      await loadData();
    } catch (e) {
      showToast(false, e instanceof ApiError ? e.message : "Delete failed.");
    }
  }

  async function handleDeleteSchedule(schedule: MaintenanceScheduleItem) {
    if (!window.confirm(`Remove the ${serviceLabel(schedule.service_type)} interval?`)) return;
    try {
      await apiDeleteMaintenanceSchedule(schedule.id);
      showToast(true, "Interval removed.");
      await loadData();
    } catch (e) {
      showToast(false, e instanceof ApiError ? e.message : "Delete failed.");
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex gap-3">
        <KpiCard
          label="Overdue" value={overdue.length}
          sub={overdue.length ? "Needs attention" : "Nothing overdue"}
          icon={AlertTriangle} accent="#ef4444"
          active={tab === "due" && state === ""} onClick={() => setTab("due")}
        />
        <KpiCard
          label="Due Soon" value={dueSoon.length}
          sub="Within the warning window"
          icon={CalendarClock} accent="#f59e0b"
          onClick={() => setTab("due")}
        />
        <KpiCard
          label="Recorded Spend" value={money(String(totalSpend)) ?? "—"}
          sub={`${records.length} record${records.length === 1 ? "" : "s"}`}
          icon={CircleDollarSign} accent="#10b981"
          onClick={() => setTab("records")}
        />
        <KpiCard
          label="Open Estimates" value={money(String(openEstimates)) ?? "—"}
          sub="Awaiting final invoices"
          icon={Wrench} accent="#6366f1"
          onClick={() => setTab("vendors")}
        />
      </div>

      <div className="flex items-center gap-1 border-b border-border">
        {([
          ["due",       "Upcoming & overdue"],
          ["records",   "Service history"],
          ["schedules", "Service intervals"],
          ["vendors",   "Vendors"],
          ["driver_reports", "Driver reports"],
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
      </div>

      {tab === "driver_reports" && (
        <DriverReportsPanel
          table
          types={["maintenance", "incident", "inspection"]}
          emptyText="No maintenance requests, breakdowns or failed inspections from drivers."
        />
      )}

      {tab === "records" && (
        <div className="bg-card border border-border rounded-md px-4 py-3 flex flex-wrap items-end gap-3">
          <FilterSelect
            label="Services"
            value={serviceType}
            onChange={setServiceType}
            options={(ref?.maintenanceServiceTypes ?? []).map((s) => ({ value: s, label: serviceLabel(s) }))}
            width={170}
          />
          <FilterSelect
            label="States"
            value={state}
            onChange={setState}
            options={(ref?.maintenanceStates ?? []).map((s) => ({ value: s, label: maintenanceStateLabel(s) }))}
            width={150}
          />
          <FilterSelect
            label="Units"
            value={unit}
            onChange={setUnit}
            options={unitOptions}
            width={170}
          />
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

      {tab !== "driver_reports" && (
        <div className="bg-card border border-border rounded-md overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-border">
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium text-foreground">
                {tab === "due" ? "Upcoming & overdue"
                  : tab === "records" ? "Service history"
                  : tab === "schedules" ? "Service intervals" : "Vendors"}
              </span>
              <span className="text-xs font-mono text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                {tab === "due" ? trucks.length
                  : tab === "records" ? records.length
                  : tab === "schedules" ? schedules.length : vendors.length}
              </span>
            </div>
            {tab === "schedules" ? (
              <Btn variant="primary" onClick={() => setAddingSchedule(true)}>
                <Plus size={11} className="inline mr-1" />Add Interval
              </Btn>
            ) : (
              <Btn variant="primary" onClick={() => setAdding(true)}>
                <Plus size={11} className="inline mr-1" />Add Service
              </Btn>
            )}
          </div>

          {loading ? (
            <div className="flex items-center justify-center py-16 text-xs font-mono text-muted-foreground">Loading…</div>
          ) : error ? (
            <div className="flex flex-col items-center justify-center py-16 gap-3">
              <p className="text-xs font-mono text-red-400">{error}</p>
              <Btn variant="outline" onClick={loadData}>Retry</Btn>
            </div>
          ) : tab === "due" ? (
            <TrucksTable trucks={trucks} due={due} rollup={truckRows} onOpen={setOpenTruck} />
          ) : tab === "records" ? (
            <RecordsTable rows={records} onOpen={setViewing} onEdit={setEditing} onDelete={handleDelete} canEdit={canEdit} />
          ) : tab === "schedules" ? (
            <SchedulesTable rows={schedules} onDelete={handleDeleteSchedule} />
          ) : (
            <VendorsTable rows={vendors} />
          )}
        </div>
      )}

      {openTruck && (
        <TruckDrawer
          truck={openTruck}
          due={due.filter((d) => d.truck_id === openTruck.id)}
          schedules={schedules.filter((s) => s.truck?.id === openTruck.id)}
          onComplete={(d) => setCompleting({ truck: openTruck, due: d })}
          onClose={() => setOpenTruck(null)}
        />
      )}

      {viewing && (
        <RecordDrawer
          record={viewing}
          canAttach={can(user, "maintenance.upload_documents")}
          documentTypes={ref?.maintenanceDocumentTypes ?? DOC_FALLBACK_TYPES}
          onEdit={canEdit ? () => { setEditing(viewing); setViewing(null); } : undefined}
          onDelete={() => handleDelete(viewing)}
          onRefresh={loadData}
          onClose={() => setViewing(null)}
        />
      )}

      {(adding || completing || editing) && (
        <AddServiceModal
          // Seeded from props in its state initialisers, so switching straight
          // from one record to another has to remount it to re-read them.
          key={editing?.id ?? "new"}
          serviceTypes={ref?.maintenanceServiceTypes ?? []}
          kinds={ref?.maintenanceKinds ?? []}
          states={ref?.maintenanceStates ?? []}
          trucks={trucks}
          trailers={trailers}
          editing={editing ?? undefined}
          canSeeAmounts={canSeeAmounts}
          initial={completing ? {
            truckId: completing.truck.id,
            serviceType: completing.due.service_type,
            odometer: completing.truck.current_mileage ?? null,
          } : undefined}
          onRefresh={loadData}
          onClose={() => { setAdding(false); setCompleting(null); setEditing(null); }}
          onSaved={async () => {
            // The interval the service satisfied is advanced server-side by
            // MaintenanceRecordManager, so every path that records completed
            // work clears the due line — this one, Add Service, the API.
            const completed = Boolean(completing);
            const edited    = Boolean(editing);
            setAdding(false);
            setCompleting(null);
            setEditing(null);
            await loadData();
            showToast(true, edited ? "Record updated."
              : completed ? "Service completed." : "Service recorded.");
          }}
          onError={(msg) => showToast(false, msg)}
        />
      )}

      {addingSchedule && (
        <AddIntervalModal
          serviceTypes={ref?.maintenanceServiceTypes ?? []}
          trucks={trucks}
          onClose={() => setAddingSchedule(false)}
          onSaved={async () => { setAddingSchedule(false); await loadData(); showToast(true, "Interval saved."); }}
          onError={(msg) => showToast(false, msg)}
        />
      )}
    </div>
  );
}

// ─── Tables ──────────────────────────────────────────────────────────────────

/**
 * What was done on a visit. One repair reads as it always did; several list
 * out, because a shop invoice covering an oil change, a brake job and two
 * steer tires is one visit and showing only the first of them is what made
 * people enter it as three records.
 *
 * Falls back to the record's own columns for anything the API answered
 * without a breakdown.
 */
function ServiceCell({ record }: { record: MaintenanceItem }) {
  const lines: MaintenanceLine[] = record.service_lines ?? [];
  // A multi-repair visit starts collapsed so one long invoice doesn't
  // stretch the table; the header toggles the breakdown.
  const [expanded, setExpanded] = useState(false);

  if (lines.length <= 1) {
    const only = lines[0];

    return (
      <>
        <div className="text-xs font-mono text-foreground">
          {serviceLabel(only?.service_type ?? record.service_type)}
        </div>
        {(only?.description ?? record.description) && (
          <div className="text-[11px] text-muted-foreground mt-0.5">
            {only?.description ?? record.description}
          </div>
        )}
      </>
    );
  }

  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        title={expanded ? "Hide repairs" : "Show repairs"}
        className="self-start inline-flex items-center gap-1 text-[11px] font-mono text-muted-foreground hover:text-foreground transition-colors"
      >
        {lines.length} repairs
        <ChevronDown
          className={`w-3.5 h-3.5 transition-transform ${expanded ? "rotate-180" : ""}`}
          aria-hidden
        />
      </button>
      {expanded && lines.map((line) => (
        <div key={line.id} className="flex items-baseline gap-2">
          <span className="text-muted-foreground/40 text-[11px] font-mono">·</span>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-mono text-foreground">{serviceLabel(line.service_type)}</div>
            {line.description && (
              <div className="text-[11px] text-muted-foreground">{line.description}</div>
            )}
          </div>
          {/* Absent, not null, for a role without expenses.view_amounts. */}
          {money(line.cost) && (
            <span className="text-[11px] font-mono text-muted-foreground whitespace-nowrap">
              {money(line.cost)}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

function RecordsTable({ rows, onOpen, onEdit, onDelete, canEdit }: {
  rows: MaintenanceItem[];
  onOpen: (r: MaintenanceItem) => void;
  onEdit: (r: MaintenanceItem) => void;
  onDelete: (r: MaintenanceItem) => void;
  canEdit: boolean;
}) {
  const headers = ["Date", "Unit", "Service", "Kind", "Vendor", "Odometer", "Cost", "Docs", "State", ""];

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1010px]">
        <thead>
          <tr className="border-b border-border bg-muted/40">
            {headers.map((h, i) => (
              <th key={`${h}-${i}`} className="text-left px-3 py-2.5 text-xs font-mono text-muted-foreground tracking-wider whitespace-nowrap">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.id}
              onClick={() => onOpen(r)}
              className="border-b border-border/50 hover:bg-muted/40 transition-colors cursor-pointer"
            >
              <td className="px-3 py-2.5 text-xs font-mono text-foreground whitespace-nowrap">
                {r.performed_on ? formatDate(r.performed_on) : r.scheduled_for ? `${formatDate(r.scheduled_for)} (planned)` : "—"}
              </td>
              {/* Both when the visit covered both — one invoice, one tractor,
                  one trailer — with the second on its own line so the column
                  stays narrow. */}
              <td className="px-3 py-2.5 whitespace-nowrap">
                {unitLabels(r).length === 0
                  ? <span className="text-xs font-mono text-foreground">—</span>
                  : unitLabels(r).map((label, i) => (
                      <div
                        key={label}
                        className={i === 0
                          ? "text-xs font-mono text-foreground"
                          : "text-[11px] text-muted-foreground mt-0.5"}
                      >
                        {label}
                      </div>
                    ))}
              </td>
              <td className="px-3 py-2.5 min-w-[260px]">
                <ServiceCell record={r} />
              </td>
              <td className="px-3 py-2.5 text-xs font-mono text-muted-foreground whitespace-nowrap">{kindLabel(r.kind)}</td>
              <td className="px-3 py-2.5">
                <div className="text-xs font-mono text-foreground">{r.vendor_name ?? "—"}</div>
                {r.work_order_number && <div className="text-[11px] text-muted-foreground mt-0.5">WO {r.work_order_number}</div>}
              </td>
              <td className="px-3 py-2.5 text-xs font-mono text-muted-foreground whitespace-nowrap">
                {num(r.odometer_miles) ? `${num(r.odometer_miles)} mi` : "—"}
              </td>
              <td className="px-3 py-2.5 whitespace-nowrap text-xs font-mono font-semibold text-foreground">
                {money(r.cost) ?? money(r.estimated_cost) ?? <span className="text-muted-foreground/50">—</span>}
                {r.cost === undefined && r.estimated_cost !== undefined && (
                  <div className="text-[11px] text-muted-foreground font-normal mt-0.5">estimate</div>
                )}
              </td>
              <td className="px-3 py-2.5 whitespace-nowrap">
                {/* The count rather than a bare clip: a shop visit routinely
                    carries an invoice and a photograph, and "how many" is the
                    question somebody chasing a warranty claim is asking. */}
                <AttachmentsCell
                  files={(r.documents ?? []).map(doc => ({ scope: "maintenance" as const, doc }))}
                  labels={DOC_LABELS}
                />
              </td>
              <td className="px-3 py-2.5 whitespace-nowrap">
                <StatusPill label={maintenanceStateLabel(r.state)} color={maintenanceStateColor(r.state)} />
              </td>
              {/* Opening the menu is not opening the record. */}
              <td className="px-3 py-2.5" onClick={e => e.stopPropagation()}>
                <ActionsMenu items={[
                  ...(canEdit ? [{ label: "Edit", onClick: () => onEdit(r), icon: Pencil }] : []),
                  { label: "Delete", onClick: () => onDelete(r), icon: Trash2, variant: "danger" as const },
                ]} />
              </td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr><td colSpan={headers.length} className="px-3 py-10 text-center text-xs font-mono text-muted-foreground">No records found</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function SchedulesTable({ rows, onDelete }: { rows: MaintenanceScheduleItem[]; onDelete: (r: MaintenanceScheduleItem) => void }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[800px]">
        <thead>
          <tr className="border-b border-border bg-muted/40">
            {["Applies to", "Service", "Every", "Last service", "Warn before", ""].map((h, i) => (
              <th key={`${h}-${i}`} className="text-left px-3 py-2.5 text-xs font-mono text-muted-foreground tracking-wider whitespace-nowrap">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-b border-border/50 hover:bg-muted/40 transition-colors">
              <td className="px-3 py-2.5 text-xs font-mono text-foreground whitespace-nowrap">
                {r.truck?.truck_number ? `Truck ${r.truck.truck_number}` : "Whole fleet"}
              </td>
              <td className="px-3 py-2.5 text-xs font-mono text-foreground whitespace-nowrap">{serviceLabel(r.service_type)}</td>
              <td className="px-3 py-2.5 text-xs font-mono text-muted-foreground whitespace-nowrap">
                {/* Both intervals can apply; whichever runs out first wins. */}
                {[
                  num(r.interval_miles) ? `${num(r.interval_miles)} mi` : null,
                  r.interval_days ? `${r.interval_days} days` : null,
                ].filter(Boolean).join(" or ") || "—"}
              </td>
              <td className="px-3 py-2.5 text-xs font-mono text-muted-foreground whitespace-nowrap">
                {r.last_service_on ? formatDate(r.last_service_on) : "—"}
                {num(r.last_service_odometer) && (
                  <div className="text-[11px] mt-0.5">at {num(r.last_service_odometer)} mi</div>
                )}
              </td>
              <td className="px-3 py-2.5 text-xs font-mono text-muted-foreground whitespace-nowrap">
                {[
                  num(r.alert_before_miles) ? `${num(r.alert_before_miles)} mi` : null,
                  r.alert_before_days ? `${r.alert_before_days} days` : null,
                ].filter(Boolean).join(" / ") || "—"}
              </td>
              <td className="px-3 py-2.5">
                <ActionsMenu items={[{ label: "Delete", onClick: () => onDelete(r), icon: Trash2, variant: "danger" }]} />
              </td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr><td colSpan={6} className="px-3 py-10 text-center text-xs font-mono text-muted-foreground">
              No intervals set. Add one to start tracking what is due.
            </td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function VendorsTable({ rows }: { rows: MaintenanceVendorRow[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[700px]">
        <thead>
          <tr className="border-b border-border bg-muted/40">
            {["Vendor", "Invoices", "Total spend", "Avg invoice", "Open estimates"].map((h) => (
              <th key={h} className="text-left px-3 py-2.5 text-xs font-mono text-muted-foreground tracking-wider whitespace-nowrap">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.vendor} className="border-b border-border/50 hover:bg-muted/40 transition-colors">
              <td className="px-3 py-2.5 text-xs font-mono text-foreground">{r.vendor}</td>
              <td className="px-3 py-2.5 text-xs font-mono text-muted-foreground">{r.invoices}</td>
              <td className="px-3 py-2.5 text-xs font-mono font-semibold text-foreground">{money(r.total) ?? "—"}</td>
              <td className="px-3 py-2.5 text-xs font-mono text-muted-foreground">{money(r.average) ?? "—"}</td>
              <td className="px-3 py-2.5 text-xs font-mono text-muted-foreground">
                {Number(r.open_estimates) > 0
                  ? <span className="text-amber-400">{money(r.open_estimates)}</span>
                  : "—"}
              </td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr><td colSpan={5} className="px-3 py-10 text-center text-xs font-mono text-muted-foreground">No vendor spend recorded</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

// ─── Upcoming & overdue ──────────────────────────────────────────────────────

/**
 * Headroom in the Due tab's wording, on whichever axis is the binding one.
 * A truck can be 8,000 miles from its next oil change and eleven days past
 * the date, and quoting the miles there would read as reassurance.
 */
function dueDetail(d: MaintenanceDueItem): string {
  // No last service means no countdown to quote — the interval is set and
  // waiting on a date, which is what the pill beside this says.
  if (d.due_state === "never_serviced") return "no history";
  if (d.miles_until_due !== null && d.miles_until_due < 0) return `${num(Math.abs(d.miles_until_due))} mi over`;
  if (d.days_until_due !== null && d.days_until_due < 0) return `${Math.abs(d.days_until_due)} days over`;
  if (d.miles_until_due !== null) return `${num(d.miles_until_due)} mi left`;
  if (d.days_until_due !== null) return `${d.days_until_due} days`;
  return "—";
}

/**
 * What the fleet owes, as a roster rather than as a list of service lines:
 * one row per truck, worst first, with the single most urgent thing it owes.
 * The lines themselves are a truck's own business, so they live in its drawer
 * — thirty rows of "0103 · oil change" across twelve tractors is a report
 * nobody triages from.
 *
 * Health and next-due come from the computed due lines; counts and spend from
 * the server-side rollup, which is why the Service-history filters don't move
 * these numbers.
 *
 * Trailer work has no row here. The due report is per truck, and folding
 * trailer jobs into whichever tractor pulled them would invent an attribution
 * the invoice doesn't have — they stay on Service history.
 */
function TrucksTable({ trucks, due, rollup, onOpen }: {
  trucks: TruckItem[];
  due: MaintenanceDueItem[];
  rollup: MaintenanceTruckRow[];
  onOpen: (truck: TruckItem) => void;
}) {
  const headers = ["Truck", "Odometer", "Health", "Next due", "Last service", "Open jobs", "Spend", ""];

  // `due` arrives worst-first, so the first line matching a truck is also the
  // most urgent thing that truck owes.
  const health = useMemo(() => {
    const map = new Map<number, { overdue: number; soon: number; never: number; next?: MaintenanceDueItem }>();
    for (const d of due) {
      const entry = map.get(d.truck_id) ?? { overdue: 0, soon: 0, never: 0 };
      if (d.due_state === "overdue") entry.overdue += 1;
      if (d.due_state === "due_soon") entry.soon += 1;
      if (d.due_state === "never_serviced") entry.never += 1;
      if (!entry.next) entry.next = d;
      map.set(d.truck_id, entry);
    }
    return map;
  }, [due]);

  const spend = useMemo(() => new Map(rollup.map((r) => [r.truck_id, r])), [rollup]);

  // Trucks that need attention first, then by number — the same triage order
  // the Due tab uses, lifted to the truck.
  const rows = useMemo(() => {
    const rank = (id: number) => {
      const h = health.get(id);
      if (h?.overdue) return 0;
      if (h?.soon) return 1;
      if (h?.never) return 2;
      return 3;
    };

    return [...trucks].sort((a, b) =>
      rank(a.id) - rank(b.id) || (a.truck_number ?? "").localeCompare(b.truck_number ?? ""));
  }, [trucks, health]);

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[950px]">
        <thead>
          <tr className="border-b border-border bg-muted/40">
            {headers.map((h, i) => (
              <th key={`${h}-${i}`} className="text-left px-3 py-2.5 text-xs font-mono text-muted-foreground tracking-wider whitespace-nowrap">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => {
            const h = health.get(t.id);
            const s = spend.get(t.id);
            const next = h?.next;

            return (
              <tr
                key={t.id}
                onClick={() => onOpen(t)}
                className="border-b border-border/50 hover:bg-muted/40 transition-colors cursor-pointer"
              >
                <td className="px-3 py-2.5 whitespace-nowrap">
                  <div className="text-xs font-mono text-primary font-semibold">{t.truck_number ?? `#${t.id}`}</div>
                  {(t.make?.name || t.model?.name) && (
                    <div className="text-[11px] text-muted-foreground mt-0.5">
                      {[t.make?.name, t.model?.name].filter(Boolean).join(" ")}
                    </div>
                  )}
                </td>
                <td className="px-3 py-2.5 text-xs font-mono text-muted-foreground whitespace-nowrap">
                  {num(t.current_mileage) ? `${num(t.current_mileage)} mi` : "No reading"}
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap">
                  {h?.overdue
                    ? <StatusPill label={`${h.overdue} overdue`} color={dueColor("overdue")} />
                    : h?.soon
                      ? <StatusPill label={`${h.soon} due soon`} color={dueColor("due_soon")} />
                      : h?.never
                        ? <StatusPill label={`${h.never} never serviced`} color={dueColor("never_serviced")} />
                        : h
                          ? <StatusPill label="On track" color={dueColor("on_track")} />
                          : <span className="text-xs font-mono text-muted-foreground">No intervals</span>}
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap">
                  {next ? (
                    <>
                      <div className="text-xs font-mono text-foreground">{serviceLabel(next.service_type)}</div>
                      <div className={`text-[11px] mt-0.5 ${next.due_state === "overdue" ? "text-red-400" : "text-muted-foreground"}`}>
                        {dueDetail(next)}
                      </div>
                    </>
                  ) : <span className="text-xs font-mono text-muted-foreground">—</span>}
                </td>
                <td className="px-3 py-2.5 text-xs font-mono text-muted-foreground whitespace-nowrap">
                  {s?.last_service_on ? formatDate(s.last_service_on) : "—"}
                </td>
                <td className="px-3 py-2.5 text-xs font-mono whitespace-nowrap">
                  {s?.open_jobs
                    ? <span className="text-amber-400">{s.open_jobs}</span>
                    : <span className="text-muted-foreground">—</span>}
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap text-xs font-mono font-semibold text-foreground">
                  {money(s?.total) ?? <span className="text-muted-foreground/50">—</span>}
                  {Number(s?.open_estimates ?? 0) > 0 && (
                    <div className="text-[11px] font-normal text-amber-400 mt-0.5">
                      {money(s?.open_estimates)} quoted
                    </div>
                  )}
                </td>
                <td className="px-3 py-2.5 text-muted-foreground">
                  <ChevronRight size={13} />
                </td>
              </tr>
            );
          })}
          {rows.length === 0 && (
            <tr><td colSpan={headers.length} className="px-3 py-10 text-center text-xs font-mono text-muted-foreground">
              No trucks yet.
            </td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

/**
 * What one truck owes and the intervals it owes it on. Work already done is
 * Service history's job — this drawer answers the question the tab asks.
 */
function TruckDrawer({ truck, due, schedules, onComplete, onClose }: {
  truck: TruckItem;
  due: MaintenanceDueItem[];
  schedules: MaintenanceScheduleItem[];
  onComplete: (due: MaintenanceDueItem) => void;
  onClose: () => void;
}) {
  const overdue = due.filter((d) => d.due_state === "overdue").length;
  const driver  = truck.assigned_driver;

  return (
    <SlideDrawer
      open
      onClose={onClose}
      title={`Truck ${truck.truck_number ?? `#${truck.id}`}`}
      badge={overdue ? `${overdue} OVERDUE` : undefined}
    >
      <DrawerSection title="Truck">
        <DrawerFieldRow cols={2}>
          <DrawerField
            label="Odometer"
            value={num(truck.current_mileage) ? `${num(truck.current_mileage)} mi` : "No reading"}
            readOnly mono
          />
          <DrawerField
            label="Make / model"
            value={[truck.make?.name, truck.model?.name].filter(Boolean).join(" ") || "—"}
            readOnly
          />
        </DrawerFieldRow>
        <DrawerFieldRow cols={2}>
          <DrawerField
            label="Driver"
            value={driver ? `${driver.first_name ?? ""} ${driver.last_name ?? ""}`.trim() || "—" : "Unassigned"}
            readOnly
          />
          <DrawerField label="Trailer" value={truck.assigned_trailer?.trailer_number ?? "—"} readOnly />
        </DrawerFieldRow>
      </DrawerSection>

      <DrawerSection title="Due & overdue">
        {due.length === 0 ? (
          <p className="text-[11px] text-muted-foreground px-1">
            No interval applies to this truck yet. Add one here or on the Service
            intervals tab and it will appear with its countdown.
          </p>
        ) : (
          <div className="flex flex-col divide-y divide-border/50">
            {due.map((d) => (
              <div key={`${d.service_type}-${d.schedule_id}`} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <div className="text-xs font-mono text-foreground">{serviceLabel(d.service_type)}</div>
                  <div className="text-[11px] text-muted-foreground mt-0.5">
                    {d.due_state === "never_serviced"
                      ? `every ${[
                          d.interval_miles !== null ? `${num(d.interval_miles)} mi` : null,
                          d.interval_days !== null ? `${d.interval_days} days` : null,
                        ].filter(Boolean).join(" / ")}`
                      : <>
                          {num(d.next_due_mileage) ? `at ${num(d.next_due_mileage)} mi` : null}
                          {d.next_due_mileage !== null && d.next_due_on ? " · " : null}
                          {d.next_due_on ? `by ${formatDate(d.next_due_on)}` : null}
                        </>}
                    {d.overridden ? " · custom interval" : null}
                  </div>
                </div>
                <div className="flex items-center gap-3 flex-shrink-0">
                  <span className={`text-[11px] font-mono ${d.due_state === "overdue" ? "text-red-400" : "text-muted-foreground"}`}>
                    {dueDetail(d)}
                  </span>
                  <StatusPill label={dueLabel(d.due_state)} color={dueColor(d.due_state)} />
                  {/* Only what is actually due: a service nobody is asking
                      for is an Add Service, not a Complete. */}
                  {d.due_state !== "on_track" && (
                    <Btn variant="outline" onClick={() => onComplete(d)}>Complete</Btn>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </DrawerSection>

      <DrawerSection title="Service intervals">
        {schedules.length === 0 ? (
          <p className="text-[11px] text-muted-foreground px-1">
            Runs on the fleet-wide intervals. Add one for this truck to override them.
          </p>
        ) : (
          <div className="flex flex-col divide-y divide-border/50">
            {schedules.map((s) => (
              <div key={s.id} className="flex items-center justify-between gap-3 py-2">
                <div className="text-xs font-mono text-foreground">{serviceLabel(s.service_type)}</div>
                <div className="text-[11px] font-mono text-muted-foreground text-right">
                  <div>
                    {[
                      num(s.interval_miles) ? `${num(s.interval_miles)} mi` : null,
                      s.interval_days ? `${s.interval_days} days` : null,
                    ].filter(Boolean).join(" or ") || "—"}
                  </div>
                  {s.last_service_on && (
                    <div className="mt-0.5">
                      last {formatDate(s.last_service_on)}
                      {num(s.last_service_odometer) ? ` at ${num(s.last_service_odometer)} mi` : ""}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </DrawerSection>

    </SlideDrawer>
  );
}

// ─── Add service ─────────────────────────────────────────────────────────────

function AddServiceModal({ serviceTypes, kinds, states, trucks, trailers, initial, editing, canSeeAmounts, onClose, onSaved, onRefresh, onError }: {
  serviceTypes: string[];
  kinds: string[];
  states: string[];
  trucks: TruckItem[];
  trailers: TrailerItem[];
  /** Set when a due line is being closed out, which prefills and renames it. */
  initial?: { truckId: number; serviceType: string; odometer: number | null };
  /** Set when a saved visit is being corrected, which prefills all of it. */
  editing?: MaintenanceItem;
  /** Whether the caller is shown money at all — see the omission in save(). */
  canSeeAmounts: boolean;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
  /** Reload the records without closing — the documents tiles need it. */
  onRefresh: () => void | Promise<void>;
  onError: (msg: string) => void;
}) {
  const today = new Date().toISOString().slice(0, 10);

  // Hooks rather than more props: the enum lists are passed in because the
  // page already had them, but the document kinds and the caller's upload
  // permission are needed nowhere else on it.
  const { user } = useAuth();
  const { data: ref } = useRefData();
  const documentTypes = ref?.maintenanceDocumentTypes ?? DOC_FALLBACK_TYPES;
  const canAttach = can(user, "maintenance.upload_documents");

  const [kind,        setKind]        = useState(editing?.kind ?? "service");
  const [state,       setState]       = useState(editing?.state ?? "completed");
  const [truckId,     setTruckId]     = useState(
    editing ? (editing.truck ? String(editing.truck.id) : "")
            : initial ? String(initial.truckId) : ""
  );
  // A new visit starts with the trailer the truck is pulling, so recording
  // service on a coupled tractor doesn't mean picking the trailer every time.
  // It stays a dropdown: the work may have been done on a different trailer,
  // or on none. Editing keeps whatever was saved.
  function assignedTrailerOf(id: string): string {
    const t = trucks.find((tr) => String(tr.id) === id)?.assigned_trailer;
    return t ? String(t.id) : "";
  }
  const [trailerId,   setTrailerId]   = useState(() =>
    editing ? (editing.trailer ? String(editing.trailer.id) : "")
            : initial ? assignedTrailerOf(String(initial.truckId)) : ""
  );
  // Picking a different truck on a new visit brings its trailer along. Not
  // while editing: a correction to the truck shouldn't silently rewrite the
  // trailer that was recorded.
  function changeTruck(id: string) {
    setTruckId(id);
    if (!editing) setTrailerId(assignedTrailerOf(id));
  }
  // One input for two columns. A visit has either a date it happened or a date
  // it is booked for, never both, and which one it is follows from the state —
  // so the field reads whichever is set and save() routes it back.
  const [performedOn, setPerformedOn] = useState(
    editing ? (editing.performed_on ?? editing.scheduled_for ?? today) : today
  );
  const [odometer,    setOdometer]    = useState(
    editing ? (editing.odometer_miles == null ? "" : String(editing.odometer_miles))
            : initial?.odometer == null ? "" : String(initial.odometer)
  );
  const [vendor,      setVendor]      = useState(editing?.vendor_name ?? "");
  const [invoice,     setInvoice]     = useState(editing?.invoice_number ?? "");
  const [workOrder,   setWorkOrder]   = useState(editing?.work_order_number ?? "");
  const [notes,       setNotes]       = useState(editing?.notes ?? "");
  const [saving,      setSaving]      = useState(false);
  /** Only used while creating — an existing visit uploads straight away. */
  const [docs,        setDocs]        = useState<StagedDocument[]>([]);

  // One row per repair. A visit starts as one row, which is what it was
  // before the breakdown existed, and "Add Another Service" grows it — so a
  // shop invoice covering four jobs is entered once rather than four times.
  // Editing starts from the saved rows; the API guarantees at least one, and
  // the fallback keeps the form usable if that ever stops holding.
  const [lines, setLines] = useState<ServiceLineDraft[]>(() => {
    const saved = editing?.service_lines ?? [];
    if (saved.length > 0) {
      return saved.map((l) => ({
        serviceType: l.service_type,
        description: l.description ?? "",
        cost: l.cost ?? "",
      }));
    }
    return [{
      serviceType: initial?.serviceType ?? editing?.service_type ?? "oil_change",
      description: "",
      cost: "",
    }];
  });

  function patchLine(index: number, patch: Partial<ServiceLineDraft>) {
    setLines((rows) => rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  const isEstimate = kind === "estimate";
  const valid = lines.length > 0 && lines.every((l) => l.serviceType !== "");

  // Line costs live in the expense_amounts serializer group, so a role without
  // expenses.view_amounts is served the breakdown with every figure absent.
  // There is nothing to send back in that case, so the rows are shown as text
  // and save() omits the collection. Creating is unaffected: a new visit has
  // no saved figures to lose.
  const linesEditable = !editing || canSeeAmounts;

  // Shown as the visit's total, which is what the API stores on the record
  // and what the ledger line will read. Summing here keeps the figure on
  // screen honest while the rows are still being typed.
  const total = lines.reduce((sum, l) => sum + (l.cost ? Number(l.cost) : 0), 0);

  async function save() {
    if (!valid) return;
    setSaving(true);

    const payload: Record<string, unknown> = {
      kind,
      state,
      truck: truckId ? Number(truckId) : null,
      trailer: trailerId ? Number(trailerId) : null,
      // The one date input, routed to the column the state implies. Never both
      // null: a PATCH submits with clearMissing off, so an explicit null
      // clears, and a job opened only to fix its vendor name must not come out
      // the other side with no date on it.
      performedOn:  state === "completed" ? performedOn : null,
      scheduledFor: state === "completed" ? null : performedOn,
      odometerMiles: odometer ? Number(odometer) : null,
      vendorName: vendor || null,
      invoiceNumber: invoice || null,
      workOrderNumber: workOrder || null,
      notes: notes || null,
    };

    // The repairs, sent complete. The API totals them onto the record — into
    // estimatedCost for a quote and cost for finished work, so neither figure
    // is sent from here — and clears one service interval per repair, which is
    // why four jobs on one invoice have to arrive as four rows rather than one
    // summarised line. Omitted when the caller was not shown the costs: PATCH
    // is partial, so an absent key leaves the saved rows and the total alone,
    // where sending these blanks would null the record's cost and retire the
    // expense line behind it.
    if (linesEditable) {
      payload.serviceLines = lines.map((l) => ({
        serviceType: l.serviceType,
        description: l.description || null,
        cost: l.cost ? Number(l.cost) : null,
      }));
    }

    try {
      if (editing) {
        await apiUpdateMaintenance(editing.id, payload);
      } else {
        const created = await apiCreateMaintenance(payload);

        // The files could not ride along with the POST — they are uploaded
        // against a record id, which did not exist until a moment ago.
        // Sequential rather than parallel so a rejected file reports itself
        // rather than being one of four simultaneous failures.
        for (const doc of docs) {
          await apiUploadAttachment("maintenance", created.id, doc.file, doc.type);
        }
      }
      await onSaved();
    } catch (e) {
      // The visit itself may well have been saved — this also catches a
      // document the API refused — so the message says what to check rather
      // than claiming nothing happened.
      onError(e instanceof ApiError ? e.message
        : editing ? "Could not save the changes." : "Could not record the service.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={editing ? "Edit Service" : initial ? "Complete Service" : "Add Service"}
      subtitle={editing
        ? "Correct the visit. Its total and expense line are recalculated on save."
        : initial
          ? "Record the work and start the interval counting again."
          : "Record work done, planned, or quoted."}
      width={620}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Btn variant="outline" onClick={onClose}>Cancel</Btn>
          <Btn variant="primary" onClick={save} disabled={!valid || saving}>
            {saving ? "Saving…"
              : editing ? "Save Changes"
                : initial ? "Complete Service" : "Save Service"}
          </Btn>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <DrawerFieldRow cols={2}>
          <DrawerSelect label="Kind" value={kind} onChange={setKind}>
            {kinds.map((k) => <option key={k} value={k}>{kindLabel(k)}</option>)}
          </DrawerSelect>
          <DrawerSelect label="State" value={state} onChange={setState}>
            {states.map((s) => <option key={s} value={s}>{maintenanceStateLabel(s)}</option>)}
          </DrawerSelect>
        </DrawerFieldRow>

        {/* Truck and trailer are independent, not a choice between the two.
            A work order covering a tractor and the trailer behind it on one
            visit is a real invoice, and the API records it against both
            rather than forcing the cost onto whichever one was typed. */}
        <DrawerFieldRow cols={3}>
          <DrawerSelect label="Truck" value={truckId} onChange={changeTruck}>
            <option value="">Unassigned</option>
            {trucks.map((t) => <option key={t.id} value={String(t.id)}>{t.truck_number ?? `#${t.id}`}</option>)}
          </DrawerSelect>
          <DrawerSelect label="Trailer" value={trailerId} onChange={setTrailerId}>
            <option value="">Unassigned</option>
            {trailers.map((t) => <option key={t.id} value={String(t.id)}>{t.trailer_number ?? `#${t.id}`}</option>)}
            {/* The assigned trailer may be missing from the list (inactive,
                say); keep it selectable rather than showing a blank. */}
            {trailerId && !trailers.some((t) => String(t.id) === trailerId) && (
              <option value={trailerId}>
                {trucks.find((tr) => String(tr.assigned_trailer?.id) === trailerId)?.assigned_trailer?.trailer_number
                  ?? editing?.trailer?.trailer_number ?? `#${trailerId}`}
              </option>
            )}
          </DrawerSelect>
          <DrawerField
            label={state === "completed" ? "Performed on" : "Scheduled for"}
            type="date" value={performedOn} onChange={setPerformedOn}
          />
        </DrawerFieldRow>

        {/* The repairs. Everything above and below belongs to the visit and
            is shared by all of them — one truck, one date, one shop, one
            invoice — which is the whole point of entering them together. */}
        <div className="flex flex-col gap-2 rounded-md border border-border bg-muted/20 p-3">
          <div className="flex items-baseline justify-between">
            <span className="text-xs font-mono text-muted-foreground tracking-wider">
              {lines.length > 1 ? `Services (${lines.length})` : "Services"}
            </span>
            {total > 0 && (
              <span className="text-xs font-mono font-semibold text-foreground">
                Total {money(String(total))}
              </span>
            )}
          </div>

          {linesEditable && lines.map((line, i) => (
            <div key={i} className="flex items-end gap-2">
              <div className="flex-1 min-w-0">
                <DrawerFieldRow cols={3}>
                  <DrawerSelect
                    label="Service"
                    value={line.serviceType}
                    onChange={(v) => patchLine(i, { serviceType: v })}
                    required
                  >
                    {serviceTypes.map((s) => <option key={s} value={s}>{serviceLabel(s)}</option>)}
                  </DrawerSelect>
                  <DrawerField
                    label="Description"
                    value={line.description}
                    onChange={(v) => patchLine(i, { description: v })}
                  />
                  <DrawerField
                    label={isEstimate ? "Quoted" : "Amount"}
                    type="number" mono
                    value={line.cost}
                    onChange={(v) => patchLine(i, { cost: v })}
                  />
                </DrawerFieldRow>
              </div>
              {/* Enabled only once there is something to remove: a visit
                  cannot have no repairs, and the API would seed one back. */}
              <button
                type="button"
                aria-label={`Remove ${serviceLabel(line.serviceType)}`}
                disabled={lines.length === 1}
                onClick={() => setLines((rows) => rows.filter((_, j) => j !== i))}
                className="mb-1.5 p-1.5 rounded text-muted-foreground transition-colors hover:text-red-400 hover:bg-muted disabled:opacity-25 disabled:hover:text-muted-foreground disabled:hover:bg-transparent"
              >
                <Trash2 size={13} />
              </button>
            </div>
          ))}

          {/* Shown as text rather than disabled inputs: DrawerSelect takes no
              disabled prop, and a greyed-out form reads as broken rather than
              as not-yours. */}
          {!linesEditable && lines.map((line, i) => (
            <div key={i} className="text-xs font-mono text-foreground">
              {serviceLabel(line.serviceType)}
              {line.description && <span className="text-muted-foreground"> — {line.description}</span>}
            </div>
          ))}

          {linesEditable && (
            <div>
              <Btn
                variant="outline"
                onClick={() => setLines((rows) => [...rows, { serviceType: "oil_change", description: "", cost: "" }])}
              >
                <Plus size={11} className="inline mr-1" />Add Another Service
              </Btn>
            </div>
          )}

          <p className="text-[11px] text-muted-foreground">
            {!linesEditable
              ? "These repairs carry costs this role is not shown, so the breakdown is left as saved."
              : isEstimate
                ? "An estimate stays out of the ledger until the work is done."
                : "Each repair clears its own service interval, and the total becomes one expense line."}
          </p>
        </div>

        <DrawerFieldRow cols={2}>
          <DrawerField label="Vendor" value={vendor} onChange={setVendor} />
          <DrawerField label="Invoice #" value={invoice} onChange={setInvoice} />
        </DrawerFieldRow>

        <DrawerFieldRow cols={2}>
          <DrawerField label="Work order #" value={workOrder} onChange={setWorkOrder} />
          <DrawerField label="Odometer (mi)" type="number" value={odometer} onChange={setOdometer} mono />
        </DrawerFieldRow>

        <DrawerTextarea label="Notes" value={notes} onChange={setNotes} rows={2} />

        {/* Last, under the invoice and work-order numbers it belongs with.
            Two columns rather than four: the tiles are readable in a 620px
            modal at that width and cramped at a quarter of it. */}
        <div>
          <div className="text-xs font-mono text-muted-foreground mb-2">Documents</div>
          {editing ? (
            <DocumentTiles
              scope="maintenance"
              mode="live"
              cols={2}
              types={documentTypes}
              labels={DOC_LABELS}
              hints={DOC_HINTS}
              editable={canAttach}
              parentId={editing.id}
              documents={editing.documents ?? []}
              onChanged={() => { void onRefresh(); }}
            />
          ) : (
            <DocumentTiles
              scope="maintenance"
              mode="staged"
              cols={2}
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

// ─── Record drawer ───────────────────────────────────────────────────────────

/**
 * One visit, read at a glance from a row click — the Expenses arrangement:
 * the details and the paperwork here, the full form behind "Edit details".
 * Documents stay live so an invoice that turns up later can be filed without
 * opening the form.
 */
function RecordDrawer({ record: r, canAttach, documentTypes, onEdit, onDelete, onRefresh, onClose }: {
  record: MaintenanceItem;
  canAttach: boolean;
  documentTypes: string[];
  /** Absent for a role without maintenance.edit. */
  onEdit?: () => void;
  onDelete: () => void;
  onRefresh: () => void | Promise<void>;
  onClose: () => void;
}) {
  const lines: MaintenanceLine[] = r.service_lines ?? [];
  // A record the API answered without a breakdown still lists its one repair.
  const shown: MaintenanceLine[] = lines.length ? lines
    : [{ id: 0, sequence: 0, service_type: r.service_type, description: r.description }];
  const date = r.performed_on ? formatDate(r.performed_on)
    : r.scheduled_for ? `${formatDate(r.scheduled_for)} (planned)` : "—";

  return (
    <SlideDrawer
      open
      onClose={onClose}
      title={lines.length > 1 ? `${lines.length} repairs` : serviceLabel(lines[0]?.service_type ?? r.service_type)}
      badge={maintenanceStateLabel(r.state).toUpperCase()}
      titleExtra={onEdit ? (
        <Btn variant="outline" onClick={onEdit}>
          <Pencil size={11} className="inline mr-1" />Edit details
        </Btn>
      ) : undefined}
      onDelete={onDelete}
    >
      <DrawerSection title="Visit">
        <DrawerFieldRow cols={3}>
          <DrawerField label="Date" value={date} readOnly />
          <DrawerField label="Kind" value={kindLabel(r.kind)} readOnly />
          <DrawerField label="Odometer" value={num(r.odometer_miles) ? `${num(r.odometer_miles)} mi` : "—"} readOnly mono />
        </DrawerFieldRow>
        <DrawerFieldRow cols={2}>
          <DrawerField label="Truck"   value={r.truck?.truck_number ?? "—"} readOnly />
          <DrawerField label="Trailer" value={r.trailer?.trailer_number ?? "—"} readOnly />
        </DrawerFieldRow>
        <DrawerFieldRow cols={3}>
          <DrawerField label="Vendor"       value={r.vendor_name ?? "—"} readOnly />
          <DrawerField label="Work order #" value={r.work_order_number ?? "—"} readOnly mono />
          <DrawerField label="Invoice #"    value={r.invoice_number ?? "—"} readOnly mono />
        </DrawerFieldRow>
      </DrawerSection>

      <DrawerSection title="Services">
        {shown.map((l) => (
          <div key={l.id} className="flex items-baseline gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-xs font-mono text-foreground">{serviceLabel(l.service_type)}</div>
              {l.description && <div className="text-[11px] text-muted-foreground">{l.description}</div>}
            </div>
            {money(l.cost) && <span className="text-xs font-mono text-muted-foreground">{money(l.cost)}</span>}
          </div>
        ))}
        <div className="flex items-baseline justify-between border-t border-border pt-2">
          <span className="text-xs font-mono text-muted-foreground">
            {r.cost === undefined && r.estimated_cost !== undefined ? "Estimate" : "Total"}
          </span>
          <span className="text-xs font-mono font-semibold text-foreground">
            {money(r.cost) ?? money(r.estimated_cost) ?? "—"}
          </span>
        </div>
      </DrawerSection>

      {r.notes && (
        <DrawerSection title="Notes">
          <p className="text-xs text-foreground whitespace-pre-wrap">{r.notes}</p>
        </DrawerSection>
      )}

      <DrawerSection title="Documents">
        <DocumentTiles
          scope="maintenance"
          mode="live"
          cols={2}
          types={documentTypes}
          labels={DOC_LABELS}
          hints={DOC_HINTS}
          editable={canAttach}
          parentId={r.id}
          documents={r.documents ?? []}
          onChanged={() => { void onRefresh(); }}
        />
      </DrawerSection>
    </SlideDrawer>
  );
}

// ─── Add interval ────────────────────────────────────────────────────────────

function AddIntervalModal({ serviceTypes, trucks, onClose, onSaved, onError }: {
  serviceTypes: string[];
  trucks: TruckItem[];
  onClose: () => void;
  onSaved: () => void | Promise<void>;
  onError: (msg: string) => void;
}) {
  const [serviceType,   setServiceType]   = useState("oil_change");
  const [truckId,       setTruckId]       = useState("");
  const [intervalMiles, setIntervalMiles] = useState("30000");
  const [intervalDays,  setIntervalDays]  = useState("365");
  const [lastOn,        setLastOn]        = useState("");
  const [lastOdometer,  setLastOdometer]  = useState("");
  const [warnMiles,     setWarnMiles]     = useState("1000");
  const [warnDays,      setWarnDays]      = useState("7");
  const [saving,        setSaving]        = useState(false);

  const valid = serviceType !== "" && (intervalMiles !== "" || intervalDays !== "");

  async function save() {
    if (!valid) return;
    setSaving(true);
    try {
      await apiCreateMaintenanceSchedule({
        serviceType,
        truck: truckId ? Number(truckId) : null,
        intervalMiles: intervalMiles ? Number(intervalMiles) : null,
        intervalDays: intervalDays ? Number(intervalDays) : null,
        lastServiceOn: truckId && lastOn ? lastOn : null,
        lastServiceOdometer: truckId && lastOdometer ? Number(lastOdometer) : null,
        alertBeforeMiles: warnMiles ? Number(warnMiles) : null,
        alertBeforeDays: warnDays ? Number(warnDays) : null,
      });
      await onSaved();
    } catch (e) {
      onError(e instanceof ApiError ? e.message : "Could not save the interval.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Add Service Interval"
      subtitle="How often this service should happen."
      width={560}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Btn variant="outline" onClick={onClose}>Cancel</Btn>
          <Btn variant="primary" onClick={save} disabled={!valid || saving}>
            {saving ? "Saving…" : "Save Interval"}
          </Btn>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <DrawerFieldRow cols={2}>
          <DrawerSelect label="Service" value={serviceType} onChange={setServiceType} required>
            {serviceTypes.map((s) => <option key={s} value={s}>{serviceLabel(s)}</option>)}
          </DrawerSelect>
          <DrawerSelect label="Applies to" value={truckId} onChange={setTruckId}>
            <option value="">Whole fleet</option>
            {trucks.map((t) => <option key={t.id} value={String(t.id)}>{t.truck_number ?? `#${t.id}`}</option>)}
          </DrawerSelect>
        </DrawerFieldRow>

        <DrawerFieldRow cols={2}>
          <DrawerField
            label="Every (miles)" type="number" value={intervalMiles} onChange={setIntervalMiles} mono
            hint="Leave blank to track by date only."
          />
          <DrawerField
            label="Every (days)" type="number" value={intervalDays} onChange={setIntervalDays} mono
            hint="Whichever comes first wins."
          />
        </DrawerFieldRow>

        {/* A fleet-wide row is the policy; the history belongs to each
            truck. Offering these fields there invites one odometer to be
            applied to the whole company — the API drops them for the same
            reason. */}
        {truckId === "" ? (
          <p className="text-[11px] text-muted-foreground px-1">
            A fleet-wide interval sets how often, not when it last happened — each truck
            counts from its own last completed service of this type.
          </p>
        ) : (
          <DrawerFieldRow cols={2}>
            <DrawerField label="Last service date" type="date" value={lastOn} onChange={setLastOn} />
            <DrawerField label="Last service odometer" type="number" value={lastOdometer} onChange={setLastOdometer} mono />
          </DrawerFieldRow>
        )}

        <DrawerFieldRow cols={2}>
          <DrawerField label="Warn before (miles)" type="number" value={warnMiles} onChange={setWarnMiles} mono />
          <DrawerField label="Warn before (days)" type="number" value={warnDays} onChange={setWarnDays} mono />
        </DrawerFieldRow>
      </div>
    </Modal>
  );
}
