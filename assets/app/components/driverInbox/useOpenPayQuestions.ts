import { useEffect, useState } from "react";
import { apiDriverPayOpenQuestions } from "../../lib/api";
import { onDriverInboxChanged } from "./events";

/** Open pay questions for the sidebar badge, kept fresh like the inbox one. */
export function useOpenPayQuestions(enabled: boolean): number {
  const [open, setOpen] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const load = () => apiDriverPayOpenQuestions().then(n => { if (alive) setOpen(n); }).catch(() => { /* badge only */ });
    load();
    const t = window.setInterval(load, 60000);
    const off = onDriverInboxChanged(load);
    return () => { alive = false; window.clearInterval(t); off(); };
  }, [enabled]);

  return open;
}
