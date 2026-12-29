import { useEffect, useState } from "react";
import { apiDriverInboxSummary } from "../../lib/api";
import { onDriverInboxChanged } from "./events";

/**
 * Unread driver messages and open reports for the sidebar badge: polled once
 * a minute, and re-read at once when this tab reads or answers something. `enabled` is false for users who cannot see drivers.
 */
export function useDriverInboxSummary(enabled: boolean): { messages: number; reports: number } {
  const [summary, setSummary] = useState({ messages: 0, reports: 0 });

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const load = () => apiDriverInboxSummary().then(s => { if (alive) setSummary(s); }).catch(() => { /* badge only */ });
    load();
    const t = window.setInterval(load, 60000);
    const off = onDriverInboxChanged(load);
    return () => { alive = false; window.clearInterval(t); off(); };
  }, [enabled]);

  return summary;
}
