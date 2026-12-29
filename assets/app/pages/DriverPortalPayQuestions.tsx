import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import {
  apiPortalAskPay, apiPortalPay, apiPortalPayQuestions, apiPortalReplyPayQuestion, failureText, type PayQuestion,
} from "../lib/api";
import { PAY_TOPICS, questionState, weekLabel } from "../lib/driverPay";
import { stamp } from "../lib/driverReports";
import { StatusPill } from "../lib/ui";
import { Card, ErrorNote, PRIMARY, usePortal } from "./DriverPortal";
import { fieldCls } from "./DriverPortalComms";

/** The Driver Portal's pay questions: a driver asks about a week, the office answers. */

export function DriverPayQuestions() {
  const [questions, setQuestions] = useState<PayQuestion[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { reconnects, refreshUnread } = usePortal();

  useEffect(() => {
    apiPortalPayQuestions()
      .then(q => { setQuestions(q); setError(null); refreshUnread(); })
      .catch(e => setError(failureText(e, "Could not load your questions.")));
  }, [reconnects, refreshUnread]);

  const open = questions?.filter(q => !q.resolved).length ?? 0;

  return (
    <>
      <Link to="/driver/pay/questions/new" className={PRIMARY}>Ask payroll</Link>
      <ErrorNote error={error} />
      {!questions && !error && <p className="text-xs text-muted-foreground px-1">Loading…</p>}
      {questions && questions.length > 0 && (
        <p className="text-xs text-muted-foreground px-1">{open} open · {questions.length - open} resolved</p>
      )}
      {questions?.length === 0 && <Card><p className="text-sm text-muted-foreground">No questions yet.</p></Card>}
      {questions?.map(q => (
        <QuestionCard key={q.id} q={q} onChanged={n => setQuestions(list => list?.map(x => (x.id === n.id ? n : x)) ?? null)} />
      ))}
    </>
  );
}

function QuestionCard({ q, onChanged }: { q: PayQuestion; onChanged: (q: PayQuestion) => void }) {
  const [replying, setReplying] = useState(false);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const st = questionState(q);

  async function send() {
    setBusy(true);
    setError(null);
    try {
      onChanged(await apiPortalReplyPayQuestion(q.id, body));
      setBody("");
      setReplying(false);
    } catch (e) {
      setError(failureText(e, "Not sent. Try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title={PAY_TOPICS[q.topic] ?? q.topic} extra={<StatusPill label={st.label} color={st.color} />}>
      <Link to={`/driver/pay?week=${q.week_start}`} className="-mt-2 inline-flex items-center min-h-11 pr-4 text-sm text-primary">
        Week of {weekLabel(q.week_start)}
      </Link>
      <div className="space-y-2">
        {q.messages.map(m => (
          <div key={m.id} className={m.from_driver ? "" : "rounded-md bg-primary/10 px-3 py-2"}>
            <p className="text-xs text-muted-foreground">{m.from_driver ? "You" : `Payroll · ${m.author_name}`} · {stamp(m.created_at)}</p>
            <p className="text-sm whitespace-pre-wrap break-words">{m.body}</p>
          </div>
        ))}
      </div>
      <ErrorNote error={error} />
      {replying ? (
        <div className="mt-2 space-y-2">
          <textarea aria-label="Your reply" autoFocus value={body} onChange={e => setBody(e.target.value)} rows={3} maxLength={2000} className={fieldCls} />
          <button type="button" disabled={busy || !body.trim()} onClick={() => void send()} className={PRIMARY}>{busy ? "Sending…" : "Send"}</button>
        </div>
      ) : (
        <button type="button" onClick={() => setReplying(true)} className="min-h-11 pr-4 text-sm font-medium text-primary">
          {q.resolved ? "Still have a question?" : "Reply"}
        </button>
      )}
    </Card>
  );
}

export function DriverPayAsk() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { reconnects } = usePortal();
  const [weeks, setWeeks] = useState<string[]>([]);
  const [week, setWeek] = useState(params.get("week") ?? "");
  const [topic, setTopic] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiPortalPay()
      .then(p => {
        const list = p.weeks.map(w => w.week_start);
        setWeeks(list);
        setWeek(w => (list.includes(w) ? w : ""));
        setError(null);
      })
      .catch(e => setError(failureText(e, "Could not load your pay weeks.")));
  }, [reconnects]);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await apiPortalAskPay(week, topic, body);
      navigate("/driver/pay/questions", { replace: true });
    } catch (e) {
      setError(failureText(e, "Could not send your question. Try again."));
      setBusy(false);
    }
  }

  return (
    <>
      <label className="block">
        <span className="text-xs text-muted-foreground">Week</span>
        <select value={week} onChange={e => setWeek(e.target.value)} className={fieldCls}>
          <option value="">Choose…</option>
          {weeks.map(w => <option key={w} value={w}>{weekLabel(w)}</option>)}
        </select>
      </label>
      <label className="block">
        <span className="text-xs text-muted-foreground">Topic</span>
        <select value={topic} onChange={e => setTopic(e.target.value)} className={fieldCls}>
          <option value="">Choose…</option>
          {Object.entries(PAY_TOPICS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      <label className="block">
        <span className="text-xs text-muted-foreground">Your question</span>
        <textarea
          value={body}
          onChange={e => setBody(e.target.value)}
          rows={5}
          maxLength={2000}
          placeholder="Include the load number and the amount you expected."
          className={fieldCls}
        />
      </label>
      <p className="text-xs text-muted-foreground px-1">Your pay stays the same while your question is open.</p>
      <ErrorNote error={error} />
      <button type="button" disabled={busy || !week || !topic || !body.trim()} onClick={() => void submit()} className={PRIMARY}>
        {busy ? "Sending…" : "Submit question"}
      </button>
    </>
  );
}
