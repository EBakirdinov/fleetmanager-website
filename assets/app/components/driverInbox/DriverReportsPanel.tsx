import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import {
  apiDriverInboxReports, apiDriverInboxRespond, attachmentUrl,
  type DriverReportItem, type DriverReportState, type DriverReportType,
} from "../../lib/api";
import { useRefData } from "../../lib/data";
import { Btn, StatusPill } from "../../lib/ui";
import { notifyDriverInboxChanged } from "./events";
import SplitTable, { DriverSearch, FilterChips } from "./SplitTable";
import {
  REPORT_STATE_COLOR, REPORT_STATE_LABEL, REPORT_TYPE_LABEL, categoryLabel, conditionLabel, failedItems, stamp,
} from "../../lib/driverReports";

const STATE_FILTERS: { key: string; label: string; states: DriverReportState[] }[] = [
  { key: "active",   label: "Open & acknowledged", states: ["open", "acknowledged"] },
  { key: "open",     label: "Open",                states: ["open"] },
  { key: "resolved", label: "Resolved",            states: ["resolved"] },
  { key: "all",      label: "All",                 states: [] },
];

/**
 * Driver reports as the office sees them, each with a reply box and the
 * acknowledge / resolve buttons. Used by the Driver Inbox, by the load page
 * (filtered to the load) and by Maintenance (maintenance and incidents).
 * `table` is the desktop layout of the first and last; the load page lists
 * its few reports in full.
 */
export default function DriverReportsPanel({ loadId, types, showFilters = true, table = false, onChanged, emptyText = "No reports." }: {
  loadId?: number;
  types?: DriverReportType[];
  showFilters?: boolean;
  table?: boolean;
  onChanged?: () => void;
  emptyText?: string;
}) {
  const [filter, setFilter] = useState(showFilters ? "active" : "all");
  const [reports, setReports] = useState<DriverReportItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [type, setType] = useState("all");

  const typeKey = (types ?? []).join(",");
  const refresh = useCallback(() => {
    const states = STATE_FILTERS.find(f => f.key === filter)?.states ?? [];
    apiDriverInboxReports({
      load: loadId,
      type: typeKey ? (typeKey.split(",") as DriverReportType[]) : undefined,
      state: states,
    })
      .then(r => { setReports(r); setError(null); })
      .catch(() => setError("Could not load driver reports."));
  }, [filter, loadId, typeKey]);

  useEffect(() => { refresh(); }, [refresh]);

  function saved(updated: DriverReportItem) {
    setReports(prev => prev?.map(x => (x.id === updated.id ? updated : x)) ?? null);
    onChanged?.();
    notifyDriverInboxChanged();
  }

  if (table) {
    const shown = (reports ?? []).filter(r =>
      (type === "all" || r.type === type) && r.driver.name.toLowerCase().includes(search.trim().toLowerCase()));
    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <FilterChips options={STATE_FILTERS} value={filter} onChange={setFilter} />
          <FilterChips
            options={[{ key: "all", label: "All types" }, ...Object.entries(REPORT_TYPE_LABEL).map(([key, label]) => ({ key, label }))]}
            value={type}
            onChange={setType}
          />
          <DriverSearch value={search} onChange={setSearch} />
        </div>
        {error && <p className="text-xs font-mono text-red-400">{error}</p>}
        {reports === null && !error && <p className="text-xs text-muted-foreground">Loading…</p>}
        {reports && (
          <SplitTable
            rows={shown}
            emptyText={emptyText}
            isNew={r => r.state === "open"}
            columns={[
              { label: "Filed", cell: r => <span className="whitespace-nowrap">{stamp(r.created_at)}</span> },
              { label: "Driver", cell: r => r.driver.name },
              { label: "Report", cell: r => <>{REPORT_TYPE_LABEL[r.type]}<br /><span className="font-normal text-muted-foreground">{reportSummary(r)}</span></> },
              { label: "Truck / trailer", cell: r => [r.truck?.truck_number, r.trailer?.trailer_number].filter(Boolean).join(" / ") || "—" },
              { label: "Status", cell: r => <StatusPill label={REPORT_STATE_LABEL[r.state]} color={REPORT_STATE_COLOR[r.state]} /> },
            ]}
            detail={r => <ReportRow key={r.id} report={r} showLoad beside onSaved={saved} />}
          />
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {showFilters && <FilterChips options={STATE_FILTERS} value={filter} onChange={setFilter} />}
      {error && <p className="text-xs font-mono text-red-400">{error}</p>}
      {reports === null && !error && <p className="text-xs text-muted-foreground">Loading…</p>}
      {reports?.length === 0 && <p className="text-xs text-muted-foreground">{emptyText}</p>}
      {reports?.map(r => (
        <ReportRow
          key={r.id}
          report={r}
          showLoad={!loadId}
          onSaved={saved}
        />
      ))}
    </div>
  );
}

/** What it is about, in a few words. */
function reportSummary(r: DriverReportItem): string {
  if (r.type !== "inspection") return categoryLabel(r) ?? "";
  const failed = failedItems(r);
  return failed.length ? `Failed: ${failed.join(", ")}` : "All items passed";
}

function ReportRow({ report: r, showLoad, beside = false, onSaved }: {
  report: DriverReportItem;
  showLoad: boolean;
  /** Fills the pane beside the table: no card of its own, and the photo shows. */
  beside?: boolean;
  onSaved: (r: DriverReportItem) => void;
}) {
  const { data: refData } = useRefData();
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const failed = failedItems(r);
  const photo = r.file_hash ? attachmentUrl(refData?.imagesHost, "report", { file_hash: r.file_hash, extension: r.extension ?? "jpg" }) : null;

  async function save(state?: DriverReportState) {
    setBusy(true);
    setError(null);
    try {
      onSaved(await apiDriverInboxRespond(r.id, { response: reply.trim() || undefined, state }));
      setReply("");
    } catch {
      setError("Not saved. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const facts = [
    categoryLabel(r),
    conditionLabel(r.vehicle_condition),
    r.truck?.truck_number ? `Truck ${r.truck.truck_number}` : null,
    r.trailer?.trailer_number ? `Trailer ${r.trailer.trailer_number}` : null,
    r.location,
    r.odometer != null ? `${r.odometer.toLocaleString()} mi` : null,
  ].filter(Boolean);

  return (
    <section className={beside ? "p-4 space-y-3" : "bg-card border border-border rounded-md p-3 space-y-2"}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold">
            {REPORT_TYPE_LABEL[r.type]}
            <span className="font-normal text-muted-foreground"> · {r.driver.name}</span>
          </p>
          <p className="text-[11px] font-mono text-muted-foreground">
            {stamp(r.created_at)}
            {showLoad && r.load && (
              <> · <Link to={`/loads/${r.load.id}`} className="text-primary hover:underline">Load {r.load.reference_number || `#${r.load.id}`}</Link></>
            )}
          </p>
        </div>
        <StatusPill label={REPORT_STATE_LABEL[r.state]} color={REPORT_STATE_COLOR[r.state]} />
      </div>

      {r.type === "inspection" && (
        <p className={`text-xs ${failed.length ? "text-red-400" : "text-emerald-500"}`}>
          {failed.length ? `Failed: ${failed.join(", ")}` : "All items passed"}
        </p>
      )}
      {facts.length > 0 && <p className="text-xs">{facts.join(" · ")}</p>}
      {r.notes && <p className="text-xs text-muted-foreground whitespace-pre-wrap">{r.notes}</p>}
      {photo && (
        <a href={photo} target="_blank" rel="noopener noreferrer" className="block text-xs text-primary hover:underline">
          {beside && /^(jpe?g|png|webp)$/i.test(r.extension ?? "")
            ? <img src={photo} alt={r.original_name || "Photo"} className="max-h-72 max-w-full rounded border border-border" />
            : r.original_name || "Photo"}
        </a>
      )}

      {r.response && (
        <div className="rounded border border-border bg-muted/40 px-3 py-2">
          <p className="text-[11px] font-mono text-muted-foreground">{r.responded_by ?? "Office"} · {stamp(r.responded_at)}</p>
          <p className="text-xs whitespace-pre-wrap">{r.response}</p>
        </div>
      )}

      <div className="flex flex-col gap-2 pt-1">
        <textarea
          value={reply}
          onChange={e => setReply(e.target.value)}
          rows={beside ? 4 : 2}
          maxLength={2000}
          placeholder="Reply to the driver (they get it by email and in the portal)"
          className="w-full bg-background border border-border rounded px-2.5 py-1.5 text-xs resize-none"
        />
        {error && <p className="text-xs text-red-400">{error}</p>}
        <div className="flex flex-wrap gap-2 justify-end">
          <Btn variant="outline" disabled={busy || !reply.trim()} onClick={() => void save()}>Send reply</Btn>
          {r.state === "open" && <Btn variant="outline" disabled={busy} onClick={() => void save("acknowledged")}>Acknowledge</Btn>}
          {r.state !== "resolved"
            ? <Btn variant="primary" disabled={busy} onClick={() => void save("resolved")}>Resolve</Btn>
            : <Btn variant="ghost" disabled={busy} onClick={() => void save("open")}>Reopen</Btn>}
        </div>
      </div>
    </section>
  );
}
