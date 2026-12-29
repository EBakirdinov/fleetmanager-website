import { useState } from "react";
import { apiDriverPayAnswer, failureText, type PayQuestion } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { PAY_TOPICS, questionState, weekLabel } from "../../lib/driverPay";
import { stamp } from "../../lib/driverReports";
import { can } from "../../lib/permissions";
import { Btn, StatusPill } from "../../lib/ui";
import { notifyDriverInboxChanged } from "./events";

/** One pay question as the office sees it, with the reply box and Resolve. */
export default function PayQuestionRow({ q, onSaved, onOpenWeek, beside = false }: {
  q: PayQuestion;
  onSaved: (q: PayQuestion) => void;
  /** Left out where the week is already open. */
  onOpenWeek?: () => void;
  /** Fills the pane beside the table, so it has no card of its own. */
  beside?: boolean;
}) {
  const { user } = useAuth();
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const st = questionState(q);
  const body = reply.trim() || undefined;

  async function save(resolved?: boolean) {
    setBusy(true);
    setError(null);
    try {
      onSaved(await apiDriverPayAnswer(q.id, { body, resolved }));
      setReply("");
      notifyDriverInboxChanged();
    } catch (e) {
      setError(failureText(e, "Not saved. Try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={beside ? "p-4 space-y-3" : "bg-card border border-border rounded-md p-3 space-y-2"}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold">{q.driver.name}<span className="font-normal text-muted-foreground"> · {PAY_TOPICS[q.topic] ?? q.topic}</span></p>
          {onOpenWeek && (
            <button type="button" onClick={onOpenWeek} className="text-[11px] font-mono text-primary hover:underline">Week of {weekLabel(q.week_start)}</button>
          )}
        </div>
        <StatusPill label={st.label} color={st.color} />
      </div>
      {q.messages.map(m => (
        <div key={m.id} className={m.from_driver ? "" : "rounded border border-border bg-muted/40 px-3 py-2"}>
          <p className="text-[11px] font-mono text-muted-foreground">{m.author_name} · {stamp(m.created_at)}</p>
          <p className="text-xs whitespace-pre-wrap break-words">{m.body}</p>
        </div>
      ))}
      {can(user, "settlements.review") && (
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
          <div className="flex gap-2 justify-end">
            <Btn variant="outline" disabled={busy || !body} onClick={() => void save()}>Send reply</Btn>
            {q.resolved
              ? <Btn variant="ghost" disabled={busy} onClick={() => void save(false)}>Reopen</Btn>
              : <Btn variant="primary" disabled={busy} onClick={() => void save(true)}>{body ? "Reply and resolve" : "Resolve"}</Btn>}
          </div>
        </div>
      )}
    </section>
  );
}
