import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import {
  AlertTriangle, Camera, ClipboardCheck, FileText, LocateFixed, MessageSquare, Wrench, X,
} from "lucide-react";
import {
  apiPortalFileReport, apiPortalLoad, apiPortalLoads, apiPortalReports, apiPortalSendMessage, apiPortalThread, apiPortalThreads,
  attachmentUrl, ApiError, failureText,
  type DriverMessageItem, type DriverReportItem, type DriverReportType, type DriverThreadItem, type PortalLoad,
} from "../lib/api";
import { useRefData } from "../lib/data";
import { preparePhoto } from "../lib/photo";
import {
  INSPECTION_ITEMS, REPORT_CATEGORIES, REPORT_STATE_COLOR, REPORT_STATE_LABEL, REPORT_TYPE_LABEL,
  VEHICLE_CONDITIONS, categoryLabel, conditionLabel, failedItems, stamp,
} from "../lib/driverReports";
import MessageThread from "../components/driverInbox/MessageThread";
import { StatusPill } from "../lib/ui";
import { CARD, Card, ErrorNote, PRIMARY, ToolRow, usePortal } from "./DriverPortal";

/**
 * The Driver Portal's conversations with dispatch and the reports a driver
 * files from the road. Split from DriverPortal.tsx only for size; it lives
 * inside the same shell and reads the same outlet context.
 */

// ─── Messages ────────────────────────────────────────────────────────────────

function loadTitle(l: { id: number; reference_number?: string | null }): string {
  return l.reference_number || `#${l.id}`;
}

export function DriverMessages() {
  const [threads, setThreads] = useState<DriverThreadItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { reconnects } = usePortal();

  useEffect(() => {
    apiPortalThreads()
      .then(r => { setThreads(r.threads); setError(null); })
      .catch(e => setError(failureText(e, "Could not load your messages.")));
  }, [reconnects]);

  return (
    <>
      <ErrorNote error={error} />
      {threads === null && !error && <p className="text-xs text-muted-foreground px-1">Loading…</p>}
      {!!threads?.length && (
        <section className={`${CARD} py-0`}>
          {threads.map(t => {
            const key = t.load ? String(t.load.id) : "general";
            return (
              <Link key={key} to={`/driver/messages/${key}`} className="flex items-center gap-3 py-3 border-t border-border first:border-0">
                <span className="w-9 h-9 rounded-full bg-primary/15 text-primary flex items-center justify-center flex-shrink-0">
                  {t.load ? <FileText size={16} /> : <MessageSquare size={16} />}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="flex items-center justify-between gap-2">
                    <b className="text-sm font-semibold truncate">{t.load ? `Load ${loadTitle(t.load)}` : "Dispatch"}</b>
                    {t.last_message && <span className="text-xs text-muted-foreground flex-shrink-0">{stamp(t.last_message.created_at)}</span>}
                  </span>
                  <span className="flex items-center gap-2 mt-0.5">
                    <span className={`flex-1 text-xs truncate ${t.unread ? "font-semibold" : "text-muted-foreground"}`}>
                      {t.last_message
                        ? `${t.last_message.from_driver ? "You: " : ""}${t.last_message.body}`
                        : "General questions for your dispatcher"}
                    </span>
                    {t.unread > 0 && (
                      <span className="text-xs font-semibold bg-red-600 text-white rounded-full min-w-5 h-5 px-1.5 flex items-center justify-center">{t.unread}</span>
                    )}
                  </span>
                </span>
              </Link>
            );
          })}
        </section>
      )}
      {threads?.length === 1 && (
        <p className="text-xs text-muted-foreground px-1">
          To ask about a specific load, open it under Loads and tap “Message Dispatch”.
        </p>
      )}
    </>
  );
}

/** Keyed by the conversation, so a draft or a send in flight never crosses into another one. */
export function DriverThread() {
  const { thread } = useParams();
  const loadId = thread && thread !== "general" ? Number(thread) : null;
  return <Conversation key={loadId ?? "general"} loadId={loadId} />;
}

function Conversation({ loadId }: { loadId: number | null }) {
  const { refreshUnread, reconnects, setComposing } = usePortal();
  useEffect(() => () => setComposing(false), [setComposing]);
  const [messages, setMessages] = useState<DriverMessageItem[]>([]);
  const [load, setLoad] = useState<PortalLoad | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    apiPortalThread(loadId)
      .then(r => { setMessages(r.messages); setLoad(r.load); setError(null); refreshUnread(); })
      .catch(e => setError(failureText(e, "This conversation could not be loaded.")));
  }, [loadId, refreshUnread, reconnects]);

  // Opening the thread marks dispatch's messages read; a slow poll picks up
  // answers while the driver keeps it open.
  useEffect(() => {
    refresh();
    const t = window.setInterval(refresh, 15000);
    return () => window.clearInterval(t);
  }, [refresh]);

  return (
    <div className="absolute inset-0 max-w-md mx-auto px-4 py-3 flex flex-col gap-2">
      <div className="border-b border-border pb-2">
        <p className="text-sm font-semibold">{loadId ? `Load ${load ? loadTitle(load) : `#${loadId}`}` : "Dispatch"}</p>
        <p className="text-xs text-muted-foreground">
          {load ? `${load.origin ?? "—"} → ${load.destination ?? "—"}` : "General questions for your dispatcher"}
        </p>
      </div>
      <ErrorNote error={error} />
      <MessageThread
        className="flex-1 min-h-0"
        messages={messages}
        mine={m => m.from_driver}
        placeholder="Message dispatch"
        onComposing={setComposing}
        onSend={async body => {
          const m = await apiPortalSendMessage(body, loadId);
          // A poll may have brought it in already.
          setMessages(prev => (prev.some(x => x.id === m.id) ? prev : [...prev, m]));
          refreshUnread();
        }}
      />
    </div>
  );
}

// ─── Reports ─────────────────────────────────────────────────────────────────

export const REPORT_ACTIONS: { type: DriverReportType; label: string; sub: string; icon: typeof Wrench }[] = [
  { type: "inspection",  label: "Pre-Trip Inspection", sub: "Daily walk-around check",        icon: ClipboardCheck },
  { type: "maintenance", label: "Maintenance Request", sub: "Something needs fixing",          icon: Wrench },
  { type: "incident",    label: "Breakdown / Incident", sub: "Breakdown, accident, delay",    icon: AlertTriangle },
];

function ReportCard({ r }: { r: DriverReportItem }) {
  const { data: refData } = useRefData();
  const failed = failedItems(r);
  const where = [r.location, r.odometer != null ? `${r.odometer.toLocaleString("en-US")} mi` : null].filter(Boolean).join(" · ");
  const photo = r.file_hash ? attachmentUrl(refData?.imagesHost, "report", { file_hash: r.file_hash, extension: r.extension ?? "jpg" }) : null;
  return (
    <section className={`${CARD} space-y-1.5`}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{REPORT_TYPE_LABEL[r.type]}</h2>
        <StatusPill label={REPORT_STATE_LABEL[r.state]} color={REPORT_STATE_COLOR[r.state]} />
      </div>
      <p className="text-xs text-muted-foreground">
        {[stamp(r.created_at), r.load ? `Load ${loadTitle(r.load)}` : null, r.truck?.truck_number ? `Truck ${r.truck.truck_number}` : null,
          r.trailer?.trailer_number ? `Trailer ${r.trailer.trailer_number}` : null].filter(Boolean).join(" · ")}
      </p>
      {r.type === "inspection" && (
        <p className="text-xs">{failed.length ? `Failed: ${failed.join(", ")}` : "All items passed"}</p>
      )}
      {categoryLabel(r) && <p className="text-xs">{categoryLabel(r)}{conditionLabel(r.vehicle_condition) ? ` · ${conditionLabel(r.vehicle_condition)}` : ""}</p>}
      {where && <p className="text-xs">{where}</p>}
      {r.notes && <p className="text-xs text-muted-foreground whitespace-pre-wrap">{r.notes}</p>}
      {photo && <a href={photo} target="_blank" rel="noopener noreferrer" className="inline-flex items-center min-h-11 pr-4 text-sm text-primary">View photo</a>}
      {r.response && (
        <div className="rounded-md bg-primary/10 px-3 py-2 mt-1">
          <p className="text-xs text-muted-foreground">{r.responded_by ?? "Office"} · {stamp(r.responded_at)}</p>
          <p className="text-sm whitespace-pre-wrap">{r.response}</p>
        </div>
      )}
    </section>
  );
}

export function DriverReports() {
  const [reports, setReports] = useState<DriverReportItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { reconnects } = usePortal();
  useEffect(() => {
    apiPortalReports()
      .then(r => { setReports(r); setError(null); })
      .catch(e => setError(failureText(e, "Could not load your reports.")));
  }, [reconnects]);

  return (
    <>
      <section className={`${CARD} py-1`}>
        {REPORT_ACTIONS.map(a => <ToolRow key={a.type} to={`/driver/reports/new?type=${a.type}`} icon={a.icon} title={a.label} sub={a.sub} />)}
      </section>
      <ErrorNote error={error} />
      <h2 className="text-sm font-semibold px-1 pt-2">Recent</h2>
      {reports === null && !error && <p className="text-xs text-muted-foreground px-1">Loading…</p>}
      {reports?.length === 0 && <Card><p className="text-xs text-muted-foreground">Nothing filed yet.</p></Card>}
      {reports?.map(r => <ReportCard key={r.id} r={r} />)}
    </>
  );
}

export const fieldCls = "mt-1 w-full bg-card border border-border rounded-md px-3 min-h-11 py-2.5 text-sm";

export function DriverReportNew() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const type = (["inspection", "maintenance", "incident"].includes(params.get("type") ?? "")
    ? params.get("type") : "maintenance") as DriverReportType;

  const [loads, setLoads] = useState<PortalLoad[]>([]);
  const [loadId, setLoadId] = useState<string>(params.get("load") ?? "");
  const [checklist, setChecklist] = useState<Record<string, "pass" | "fail">>({});
  const [category, setCategory] = useState("");
  const [equipment, setEquipment] = useState<"truck" | "trailer">("truck");
  const [condition, setCondition] = useState("");
  const [location, setLocation] = useState("");
  const [odometer, setOdometer] = useState("");
  const [notes, setNotes] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const [locating, setLocating] = useState(false);

  function fillLocation() {
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      p => { setLocation(`near ${p.coords.latitude.toFixed(5)}, ${p.coords.longitude.toFixed(5)}`); setLocating(false); },
      () => { setError("Your location is not available. Type it in instead."); setLocating(false); },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  }

  // Open loads, plus the one the driver came from: "Report a problem" also
  // sits on delivered loads, which neither tab lists.
  useEffect(() => {
    let alive = true;
    const wanted = params.get("load");
    (async () => {
      // A report does not need a load, so a list that fails is just empty.
      const [active, upcoming] = await Promise.all(
        (["active", "upcoming"] as const).map(tab => apiPortalLoads(tab).catch((): PortalLoad[] => [])),
      );
      const list = [...active, ...upcoming];
      let missing = false;
      if (wanted && !list.some(l => String(l.id) === wanted)) {
        try {
          list.unshift(await apiPortalLoad(wanted));
        } catch (e) {
          missing = e instanceof ApiError && e.status === 404;
        }
      }
      if (!alive) return;
      setLoads(list);
      if (missing) setLoadId(cur => (cur === wanted ? "" : cur));
      else if (!wanted && active[0]) setLoadId(cur => cur || String(active[0].id));
    })();
    return () => { alive = false; };
  }, [params]);

  const preview = useMemo(() => (file && file.type.startsWith("image/") ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  // A complaint about the form goes away once the driver changes what it is about.
  useEffect(() => { setError(null); }, [type, checklist, category, notes, odometer]);

  const anyFailed = Object.values(checklist).includes("fail");

  function check(): string | null {
    if (type === "inspection") {
      if (INSPECTION_ITEMS.some(i => !checklist[i.key])) return "Mark every item OK or Problem.";
      if (anyFailed && !notes.trim()) return "Describe the problem you found.";
    } else {
      if (!category) return "Choose what it is about.";
      if (!notes.trim()) return "Describe what happened.";
    }
    if (odometer && !/^\d+$/.test(odometer)) return "Odometer must be a whole number.";
    return null;
  }

  async function submit() {
    const problem = check();
    if (problem) { setError(problem); return; }
    setBusy(true);
    setError(null);
    try {
      await apiPortalFileReport({
        type,
        loadId: loadId ? Number(loadId) : null,
        equipment: type === "maintenance" ? equipment : undefined,
        category: type === "inspection" ? undefined : category,
        vehicleCondition: type === "inspection" ? undefined : condition || undefined,
        checklist: type === "inspection" ? checklist : undefined,
        location: location.trim() || undefined,
        odometer: odometer || undefined,
        notes: notes.trim() || undefined,
        file: file && await preparePhoto(file),
      });
      navigate("/driver/reports", { replace: true });
    } catch (e) {
      setError(failureText(e, "Could not send the report. Try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <label className="block">
        <span className="text-xs text-muted-foreground">Load</span>
        <select value={loadId} onChange={e => setLoadId(e.target.value)} className={fieldCls}>
          <option value="">No load (between trips)</option>
          {/* Until its details arrive, the chosen load still shows as itself. */}
          {loadId && !loads.some(l => String(l.id) === loadId) && <option value={loadId}>{`Load #${loadId}`}</option>}
          {loads.map(l => (
            <option key={l.id} value={l.id}>{`${loadTitle(l)} · ${l.origin ?? "—"} → ${l.destination ?? "—"}`}</option>
          ))}
        </select>
      </label>

      {type === "inspection" ? (
        <Card title="Checklist">
          <div className="space-y-2">
            {INSPECTION_ITEMS.map(item => (
              <div key={item.key} className="flex items-center gap-2">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium">{item.label}</p>
                  <p className="text-xs text-muted-foreground">{item.hint}</p>
                </div>
                {(["pass", "fail"] as const).map(v => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setChecklist(c => ({ ...c, [item.key]: v }))}
                    className={`text-sm font-medium rounded-md px-3 min-h-11 min-w-12 border ${
                      checklist[item.key] === v
                        ? v === "pass" ? "bg-emerald-700 border-emerald-700 text-white" : "bg-red-600 border-red-600 text-white"
                        : "border-border text-muted-foreground"
                    }`}
                  >
                    {v === "pass" ? "OK" : "Problem"}
                  </button>
                ))}
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setChecklist(Object.fromEntries(INSPECTION_ITEMS.map(i => [i.key, "pass"])) as Record<string, "pass">)}
            className="mt-3 w-full min-h-11 rounded-md border border-border text-sm font-medium text-primary"
          >
            Mark all OK
          </button>
        </Card>
      ) : (
        <>
          <label className="block">
            <span className="text-xs text-muted-foreground">What is it about?</span>
            <select value={category} onChange={e => setCategory(e.target.value)} className={fieldCls}>
              <option value="">Choose…</option>
              {REPORT_CATEGORIES[type].map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
            </select>
          </label>
          {type === "maintenance" && (
            <div className="grid grid-cols-2 gap-2">
              {(["truck", "trailer"] as const).map(eq => (
                <button
                  key={eq}
                  type="button"
                  onClick={() => setEquipment(eq)}
                  className={`rounded-md border py-2.5 text-sm font-medium ${equipment === eq ? "border-primary bg-primary/10 text-primary" : "border-border"}`}
                >
                  {eq === "truck" ? "Truck" : "Trailer"}
                </button>
              ))}
            </div>
          )}
          <label className="block">
            <span className="text-xs text-muted-foreground">Vehicle condition</span>
            <select value={condition} onChange={e => setCondition(e.target.value)} className={fieldCls}>
              <option value="">Choose…</option>
              {VEHICLE_CONDITIONS.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
            </select>
          </label>
        </>
      )}

      <div>
        <label className="block">
          <span className="text-xs text-muted-foreground">Location</span>
          <input value={location} onChange={e => setLocation(e.target.value)} placeholder="City, highway, mile marker" className={fieldCls} />
        </label>
        {window.isSecureContext && "geolocation" in navigator && (
          <button type="button" onClick={fillLocation} disabled={locating} className="inline-flex items-center gap-2 min-h-11 pr-4 text-sm text-primary disabled:opacity-50">
            <LocateFixed size={16} /> {locating ? "Finding you…" : "Use my location"}
          </button>
        )}
      </div>
      <label className="block">
        <span className="text-xs text-muted-foreground">Odometer (mi)</span>
        <input value={odometer} onChange={e => setOdometer(e.target.value.replace(/\D/g, ""))} inputMode="numeric" className={fieldCls} />
      </label>

      <label className="block">
        <span className="text-xs text-muted-foreground">
          {type === "inspection" ? (anyFailed ? "Describe the problem" : "Notes (optional)") : "Description"}
        </span>
        <textarea value={notes} onChange={e => setNotes(e.target.value)} rows={4} maxLength={2000} className={fieldCls} />
      </label>

      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={e => { const f = e.target.files?.[0]; if (f) setFile(f); e.target.value = ""; }}
      />
      {file ? (
        <Card>
          {preview ? <img src={preview} alt="Report photo" className="w-full max-h-64 object-contain rounded" /> : <p className="text-sm">{file.name}</p>}
          <button type="button" onClick={() => setFile(null)} className="mt-1 inline-flex items-center gap-1 min-h-11 pr-4 text-sm text-primary">
            <X size={12} /> Remove photo
          </button>
        </Card>
      ) : (
        <button
          type="button"
          onClick={() => cameraRef.current?.click()}
          className="w-full flex items-center justify-center gap-2 rounded-md border border-dashed border-border py-3 text-sm text-muted-foreground"
        >
          <Camera size={16} /> Add photo (optional)
        </button>
      )}

      <ErrorNote error={error} />
      <button
        type="button"
        onClick={() => void submit()}
        disabled={busy}
        className={PRIMARY}
      >
        {busy ? "Sending…" : "Send Report"}
      </button>
    </>
  );
}
