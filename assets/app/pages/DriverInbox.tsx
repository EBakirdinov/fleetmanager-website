import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { FileText, MessageSquare } from "lucide-react";
import { apiDriverInboxThreads, type DriverThreadItem } from "../lib/api";
import { stamp } from "../lib/driverReports";
import { onDriverInboxChanged } from "../components/driverInbox/events";
import OfficeThread from "../components/driverInbox/OfficeThread";
import DriverReportsPanel from "../components/driverInbox/DriverReportsPanel";

type Tab = "messages" | "reports";

/**
 * The office's inbox for the Driver Portal: every conversation with drivers,
 * and every report they filed. Load threads also show on the load's page,
 * and maintenance and incident reports under Maintenance; this is the one
 * place that has all of it.
 */
export default function DriverInbox() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get("tab") === "reports" ? "reports" : "messages";

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-1 border-b border-border">
        {([["messages", "Messages"], ["reports", "Reports"]] as [Tab, string][]).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setParams({ tab: key }, { replace: true })}
            className={`px-3 py-2 text-xs font-mono transition-colors border-b-2 -mb-px ${
              tab === key ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "messages" ? <Conversations /> : (
        <DriverReportsPanel table emptyText="No driver reports here." />
      )}
    </div>
  );
}

function threadKey(t: { driver: { id: number }; load: { id: number } | null }): string {
  return `${t.driver.id}:${t.load?.id ?? 0}`;
}

function Conversations() {
  const [threads, setThreads] = useState<DriverThreadItem[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    apiDriverInboxThreads()
      .then(list => {
        setThreads(list);
        setSelected(cur => cur ?? (list[0] ? threadKey(list[0]) : null));
      })
      .catch(() => setError("Could not load conversations."));
  }, []);

  useEffect(() => {
    refresh();
    const t = window.setInterval(refresh, 30000);
    const off = onDriverInboxChanged(refresh);
    return () => { window.clearInterval(t); off(); };
  }, [refresh]);

  const current = threads?.find(t => threadKey(t) === selected) ?? null;

  return (
    <div className="flex gap-4 h-[calc(100vh-11rem)] min-h-[420px]">
      <div className="w-80 flex-shrink-0 bg-card border border-border rounded-md overflow-y-auto">
        {error && <p className="p-3 text-xs font-mono text-red-400">{error}</p>}
        {threads === null && !error && <p className="p-3 text-xs text-muted-foreground">Loading…</p>}
        {threads?.length === 0 && (
          <p className="p-4 text-xs text-muted-foreground">
            No messages yet. Drivers write from the Driver Portal; you can start a conversation from a load’s page.
          </p>
        )}
        {threads?.map(t => {
          const key = threadKey(t);
          const active = key === selected;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setSelected(key)}
              className={`w-full text-left flex gap-3 px-3 py-2.5 border-b border-border last:border-b-0 transition-colors ${
                active ? "bg-primary/10" : "hover:bg-muted/40"
              }`}
            >
              <span className="mt-0.5 text-muted-foreground">{t.load ? <FileText size={14} /> : <MessageSquare size={14} />}</span>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <p className={`text-sm truncate ${t.unread ? "font-semibold" : "font-medium"}`}>{t.driver.name}</p>
                  <span className="text-[10px] font-mono text-muted-foreground flex-shrink-0">{stamp(t.last_message?.created_at)}</span>
                </div>
                <p className="text-[11px] font-mono text-muted-foreground truncate">
                  {t.load ? `Load ${t.load.reference_number || `#${t.load.id}`}` : "General"}
                </p>
                <p className="text-xs text-muted-foreground truncate">{t.last_message?.body}</p>
              </div>
              {t.unread > 0 && (
                <span className="self-center text-[10px] font-mono bg-red-500 text-white rounded-full min-w-4 h-4 px-1 flex items-center justify-center">
                  {t.unread}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="flex-1 min-w-0 bg-card border border-border rounded-md p-4 flex flex-col">
        {current ? (
          <>
            <div className="flex items-center justify-between pb-3 mb-3 border-b border-border">
              <div>
                <p className="text-sm font-semibold">{current.driver.name}</p>
                <p className="text-[11px] font-mono text-muted-foreground">
                  {current.load ? `Load ${current.load.reference_number || `#${current.load.id}`} · ${current.load.origin ?? "—"} → ${current.load.destination ?? "—"}` : "General"}
                </p>
              </div>
              {current.load && (
                <Link to={`/loads/${current.load.id}`} className="text-xs font-mono text-primary hover:underline">Open load</Link>
              )}
            </div>
            <OfficeThread
              className="flex-1 min-h-0"
              driverId={current.driver.id}
              loadId={current.load?.id ?? null}
              onRead={() => setThreads(prev => prev?.map(t => (threadKey(t) === selected ? { ...t, unread: 0 } : t)) ?? null)}
            />
          </>
        ) : (
          <p className="text-xs text-muted-foreground m-auto">Choose a conversation.</p>
        )}
      </div>
    </div>
  );
}
