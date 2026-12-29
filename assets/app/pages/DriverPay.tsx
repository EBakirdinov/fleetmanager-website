import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { BadgeDollarSign, ChevronLeft, ChevronRight, Gift, MinusCircle, Receipt, Users, Wallet, X } from "lucide-react";
import {
  apiDriverPayWeek, apiDriverPayAdjustments, apiDriverPayApprove, apiDriverPayReopen, apiDriverPayPaid, apiDriverPayQuestions,
  failureText, type DriverPayAdjustment, type DriverPayWeek, type PayQuestion, type PaySheet,
} from "../lib/api";
import PayQuestionRow from "../components/driverInbox/PayQuestionRow";
import SplitTable, { DriverSearch, FilterChips } from "../components/driverInbox/SplitTable";
import { useAuth } from "../lib/auth";
import { useRefData } from "../lib/data";
import { can } from "../lib/permissions";
import { PAY_TOPICS, payRateLabel, payState, payTotal, questionState, shiftWeek, weekLabel } from "../lib/driverPay";
import { stamp } from "../lib/driverReports";
import { paymentLabel, payTypeLabel } from "../lib/expenses";
import { formatDate } from "../lib/validators";
import { Btn, DrawerField, DrawerFieldRow, DrawerSelect, FilterSelect, KpiCard, Modal, StatusPill } from "../lib/ui";

const ARROW = "p-1.5 rounded border border-border hover:bg-muted/40 disabled:opacity-40";

const STATUS_FILTERS = [
  { value: "draft",    label: "Pending" },
  { value: "approved", label: "Approved" },
  { value: "paid",     label: "Paid" },
  { value: "problem",  label: "Missing an amount" },
];

const added = (s: PaySheet, type: DriverPayAdjustment["type"]) =>
  s.adjustments.reduce((sum, a) => sum + (a.type === type ? Number(a.amount) : 0), 0);

const sumOf = (sheets: PaySheet[], figure: (s: PaySheet) => number) => sheets.reduce((sum, s) => sum + figure(s), 0);

function recentState(w: DriverPayWeek["recent"][number], currentWeek: string): { label: string; color: string } {
  if (w.week_start >= currentWeek) return { label: "Still open", color: "#8b5cf6" };
  if (w.problems) return { label: `${w.problems} missing an amount`, color: "#ef4444" };
  if (w.draft) return { label: `${w.draft} to approve`, color: "#f59e0b" };
  return w.approved ? { label: `${w.approved} to pay`, color: "#0ea5e9" } : { label: "Paid", color: "#10b981" };
}

/**
 * Weekly driver pay. The API works the week out from delivered loads
 * (DriverPay.php); this page reviews it, adds one-off adjustments, approves
 * and records the payment, which files itself under Expenses. Drivers'
 * questions about their pay are answered here too.
 */
export default function DriverPay() {
  const [week, setWeek] = useState<string | undefined>();
  const [data, setData] = useState<DriverPayWeek | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    return apiDriverPayWeek(week)
      .then(d => { setData(d); setError(null); })
      .catch(e => setError(failureText(e, "Could not load driver pay.")));
  }, [week]);
  useEffect(() => { void load(); }, [load]);

  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "questions" ? "questions" : "weeks";
  const [questions, setQuestions] = useState<PayQuestion[]>([]);
  useEffect(() => {
    apiDriverPayQuestions().then(setQuestions).catch(e => setError(failureText(e, "Could not load pay questions.")));
  }, [tab]);
  const openQuestions = questions.filter(q => !q.resolved);
  const saveQuestion = (n: PayQuestion) => setQuestions(list => list.map(q => (q.id === n.id ? n : q)));

  const { user } = useAuth();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [picked, setPicked] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState(false);
  const [paidOn, setPaidOn] = useState("");
  const [method, setMethod] = useState("ach");
  useEffect(() => setPicked([]), [week]);

  const sheets = data?.sheets ?? [];
  const shown = sheets.filter(s =>
    s.driver.name.toLowerCase().includes(search.trim().toLowerCase())
    && (!status || (status === "problem" ? s.problems > 0 : s.state === status)));
  const ready = can(user, "settlements.review") ? shown.filter(s => s.state === "draft" && s.week_over && s.problems === 0) : [];
  const payable = can(user, "settlements.mark_paid") ? shown.filter(s => s.state === "approved") : [];
  const selectable = [...ready, ...payable];
  const toApprove = ready.filter(s => picked.includes(s.driver.id));
  const toPay = payable.filter(s => picked.includes(s.driver.id));

  /** One request per driver, so one refusal never holds up the rest. */
  async function runAll(list: PaySheet[], action: (s: PaySheet) => Promise<void>) {
    setBusy(true);
    const failed: string[] = [];
    for (const s of list) {
      try {
        await action(s);
      } catch (e) {
        failed.push(`${s.driver.name}: ${failureText(e, "not saved.")}`);
      }
    }
    setPicked([]);
    setPaying(false);
    setBusy(false);
    // Read the week again first: a successful read clears the error line.
    await load();
    if (failed.length) setError(failed.join(" "));
  }

  const open = sheets.find(s => s.driver.id === openId) ?? null;

  function move(weeks: number) {
    if (!data) return;
    setOpenId(null);
    setWeek(shiftWeek(data.week_start, weeks));
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-1 border-b border-border">
        {([["weeks", "Weekly pay"], ["questions", `Questions${openQuestions.length ? ` (${openQuestions.length})` : ""}`]] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setParams(key === "weeks" ? {} : { tab: key }, { replace: true })}
            className={`px-3 py-2 text-xs font-mono transition-colors border-b-2 -mb-px ${
              tab === key ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {error && <p className="text-xs font-mono text-red-400">{error}</p>}

      {tab === "questions" ? (
        <Questions
          questions={questions}
          onSaved={saveQuestion}
          onOpenWeek={q => { setWeek(q.week_start); setOpenId(q.driver.id); setParams({}, { replace: true }); }}
        />
      ) : (<>
      <div className="flex items-center gap-2">
        <button type="button" aria-label="Previous week" onClick={() => move(-1)} className={ARROW}><ChevronLeft size={14} /></button>
        <span className="text-sm font-mono min-w-44 text-center">{data ? weekLabel(data.week_start) : "…"}</span>
        <button type="button" aria-label="Next week" disabled={!data || data.week_start >= data.current_week} onClick={() => move(1)} className={ARROW}><ChevronRight size={14} /></button>
        {data && data.week_start === data.current_week && <span className="text-xs font-mono text-muted-foreground">This week, still open</span>}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <KpiCard label="Drivers" value={sheets.length} icon={Users} accent="#0ea5e9" />
        <KpiCard label="Load pay" value={payTotal(sumOf(sheets, s => Number(s.gross)))} icon={BadgeDollarSign} accent="#10b981" />
        <KpiCard label="Bonuses" value={payTotal(sumOf(sheets, s => added(s, "bonus")))} icon={Gift} accent="#8b5cf6" />
        <KpiCard label="Reimbursements" value={payTotal(sumOf(sheets, s => added(s, "reimbursement")))} icon={Receipt} accent="#f59e0b" />
        <KpiCard label="Deductions" value={payTotal(0 - sumOf(sheets, s => added(s, "deduction")))} icon={MinusCircle} accent="#ef4444" />
        <KpiCard label="Net pay" value={payTotal(sumOf(sheets, s => Number(s.net)))} icon={Wallet} accent="#10b981" />
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 w-56">
          <span className="text-[11px] font-mono text-muted-foreground">Search</span>
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Driver name"
            className="w-full rounded border border-border bg-input-background px-2 py-1.5 text-xs font-mono focus:outline-none focus:border-primary"
          />
        </label>
        <FilterSelect label="Statuses" value={status} onChange={setStatus} options={STATUS_FILTERS} />
        <div className="ml-auto flex gap-2">
          {toApprove.length > 0 && (
            <Btn variant="primary" disabled={busy} onClick={() => void runAll(toApprove, apiDriverPayApprove)}>
              Approve {toApprove.length} · {payTotal(sumOf(toApprove, s => Number(s.net)))}
            </Btn>
          )}
          {toPay.length > 0 && data && (
            <Btn variant="primary" disabled={busy} onClick={() => { setPaidOn(data.today); setPaying(true); }}>
              Mark {toPay.length} paid · {payTotal(sumOf(toPay, s => Number(s.net)))}
            </Btn>
          )}
        </div>
      </div>

      {data && (
        <Modal
          open={paying}
          onClose={() => setPaying(false)}
          title={`Mark ${toPay.length} paid`}
          subtitle={weekLabel(data.week_start)}
          footer={
            <Btn variant="primary" disabled={busy || !paidOn} onClick={() => void runAll(toPay, s => apiDriverPayPaid(s.id!, paidOn, method))}>
              Record {payTotal(sumOf(toPay, s => Number(s.net)))} as paid
            </Btn>
          }
        >
          <PaymentFields today={data.today} paidOn={paidOn} setPaidOn={setPaidOn} method={method} setMethod={setMethod} />
        </Modal>
      )}

      <div className="flex flex-col xl:flex-row xl:items-start gap-4">
      <div className="flex-1 min-w-0 bg-card border border-border rounded-md overflow-x-auto">
        <table className="w-full min-w-[860px]">
          <thead>
            <tr className="border-b border-border bg-muted/40">
              <th className="w-8 pl-3">
                {selectable.length > 0 && (
                  <input
                    type="checkbox"
                    aria-label="Select all"
                    checked={toApprove.length + toPay.length === selectable.length}
                    onChange={e => setPicked(e.target.checked ? selectable.map(s => s.driver.id) : [])}
                  />
                )}
              </th>
              {["Driver", "Pay", "Loads", "Load pay", "Bonuses", "Reimbursements", "Deductions", "Net pay", "Status"].map(h => (
                <th key={h} className="text-left px-3 py-2.5 text-xs font-mono text-muted-foreground tracking-wider whitespace-nowrap">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map(s => {
              const st = payState(s);
              return (
                <tr key={s.driver.id} onClick={() => setOpenId(s.driver.id)} className="border-b border-border/50 hover:bg-muted/40 transition-colors cursor-pointer text-xs font-mono">
                  <td className="pl-3" onClick={e => e.stopPropagation()}>
                    {selectable.includes(s) && (
                      <input
                        type="checkbox"
                        aria-label={`Select ${s.driver.name}`}
                        checked={picked.includes(s.driver.id)}
                        onChange={e => setPicked(p => (e.target.checked ? [...p, s.driver.id] : p.filter(id => id !== s.driver.id)))}
                      />
                    )}
                  </td>
                  <td className="px-3 py-2.5"><button type="button" className="text-xs text-left whitespace-nowrap hover:underline">{s.driver.name || `#${s.driver.id}`}</button></td>
                  <td className="px-3 py-2.5 text-muted-foreground">{payRateLabel(s)}</td>
                  <td className="px-3 py-2.5">{s.loads.length}</td>
                  <td className="px-3 py-2.5">{payTotal(s.gross)}</td>
                  <td className="px-3 py-2.5">{payTotal(added(s, "bonus"))}</td>
                  <td className="px-3 py-2.5">{payTotal(added(s, "reimbursement"))}</td>
                  <td className="px-3 py-2.5">{payTotal(0 - added(s, "deduction"))}</td>
                  <td className="px-3 py-2.5 font-semibold">{payTotal(s.net)}</td>
                  <td className="px-3 py-2.5">
                    {s.problems > 0
                      ? <StatusPill label={`${s.problems} without an amount`} color="#ef4444" />
                      : <StatusPill label={st.label} color={st.color} />}
                  </td>
                </tr>
              );
            })}
            {data && shown.length === 0 && (
              <tr><td colSpan={10} className="px-3 py-10 text-center text-xs font-mono text-muted-foreground">
                {sheets.length ? "No drivers match" : "No loads were delivered this week"}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>

      {data && data.recent.length > 0 && (
        <div className="xl:w-64 flex-shrink-0 bg-card border border-border rounded-md">
          <p className="px-3 py-2.5 text-xs font-mono text-muted-foreground border-b border-border">Recent weeks</p>
          {data.recent.map(w => {
            const st = recentState(w, data.current_week);
            return (
              <button
                key={w.week_start}
                type="button"
                onClick={() => { setOpenId(null); setWeek(w.week_start); }}
                className={`w-full text-left px-3 py-2 border-b border-border/50 last:border-b-0 text-xs font-mono ${w.week_start === data.week_start ? "bg-primary/10" : "hover:bg-muted/40"}`}
              >
                <span className="flex justify-between"><span>{weekLabel(w.week_start)}</span><span className="font-semibold">{payTotal(w.net)}</span></span>
                <StatusPill label={st.label} color={st.color} />
              </button>
            );
          })}
        </div>
      )}
      </div>

      {open && data && (
        <PaySheetModal
          key={`${open.driver.id}:${open.week_start}`}
          sheet={open}
          questions={questions.filter(q => q.driver.id === open.driver.id && q.week_start === open.week_start)}
          onQuestionSaved={saveQuestion}
          today={data.today}
          onClose={() => setOpenId(null)}
          onChanged={load}
        />
      )}
      </>)}
    </div>
  );
}

function Questions({ questions, onSaved, onOpenWeek }: {
  questions: PayQuestion[];
  onSaved: (q: PayQuestion) => void;
  onOpenWeek: (q: PayQuestion) => void;
}) {
  const [filter, setFilter] = useState("open");
  const [search, setSearch] = useState("");
  const resolved = questions.filter(q => q.resolved).length;
  const shown = questions.filter(q =>
    (filter === "all" || q.resolved === (filter === "resolved")) && q.driver.name.toLowerCase().includes(search.trim().toLowerCase()));

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <FilterChips
          options={[
            { key: "open", label: `Open (${questions.length - resolved})` },
            { key: "resolved", label: `Resolved (${resolved})` },
            { key: "all", label: "All" },
          ]}
          value={filter}
          onChange={setFilter}
        />
        <DriverSearch value={search} onChange={setSearch} />
      </div>
      <SplitTable
        rows={shown}
        emptyText="No pay questions here."
        isNew={q => !q.resolved}
        columns={[
          { label: "Asked", cell: q => <span className="whitespace-nowrap">{stamp(q.created_at)}</span> },
          { label: "Driver", cell: q => q.driver.name },
          { label: "Week", cell: q => <span className="whitespace-nowrap">{weekLabel(q.week_start)}</span> },
          { label: "Question", cell: q => <>{PAY_TOPICS[q.topic] ?? q.topic}<br /><span className="font-normal text-muted-foreground line-clamp-1">{q.messages[q.messages.length - 1]?.body}</span></> },
          { label: "Status", cell: q => { const st = questionState(q); return <StatusPill label={st.label} color={st.color} />; } },
        ]}
        detail={q => <PayQuestionRow key={q.id} q={q} beside onSaved={onSaved} onOpenWeek={() => onOpenWeek(q)} />}
      />
    </div>
  );
}

function PaymentFields({ today, paidOn, setPaidOn, method, setMethod }: {
  today: string;
  paidOn: string;
  setPaidOn: (v: string) => void;
  method: string;
  setMethod: (v: string) => void;
}) {
  const { data: ref } = useRefData();
  return (
    <div className="space-y-4 text-xs font-mono">
      <DrawerFieldRow>
        <DrawerField label="Paid on" type="date" value={paidOn} max={today} onChange={setPaidOn} />
        <DrawerSelect label="Paid by" value={method} onChange={setMethod}>
          {(ref?.expensePaymentMethods ?? [method]).map(m => <option key={m} value={m}>{paymentLabel(m)}</option>)}
        </DrawerSelect>
      </DrawerFieldRow>
      <p className="text-muted-foreground">
        This records the payment and adds it to Expenses. It does not send any money, and the week cannot be reopened afterwards.
      </p>
    </div>
  );
}

function PaySheetModal({ sheet, questions, onQuestionSaved, today, onClose, onChanged }: {
  sheet: PaySheet;
  questions: PayQuestion[];
  onQuestionSaved: (q: PayQuestion) => void;
  today: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [type, setType] = useState<DriverPayAdjustment["type"]>("bonus");
  const [label, setLabel] = useState("");
  const [amount, setAmount] = useState("");
  const [paying, setPaying] = useState(false);
  const [paidOn, setPaidOn] = useState(today);
  const [method, setMethod] = useState("ach");

  const st = payState(sheet);
  const draft = sheet.state === "draft";
  const canAdjust = draft && can(user, "settlements.add_adjustments");

  async function run(action: () => Promise<unknown>, done?: () => void) {
    setBusy(true);
    setError(null);
    try {
      await action();
      done?.();
    } catch (e) {
      setError(failureText(e, "Something went wrong."));
    } finally {
      setBusy(false);
      onChanged(); // also after a refusal, which usually means these figures are old
    }
  }

  function saveAdjustments(list: DriverPayAdjustment[], done?: () => void) {
    void run(() => apiDriverPayAdjustments(sheet.driver.id, sheet.week_start, list), done);
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={sheet.driver.name || `Driver #${sheet.driver.id}`}
      subtitle={`${weekLabel(sheet.week_start)} · ${payRateLabel(sheet)}`}
      width={680}
      footer={
        <>
          {draft && can(user, "settlements.review") && (
            <Btn variant="primary" disabled={busy || !sheet.week_over || sheet.problems > 0} onClick={() => run(() => apiDriverPayApprove(sheet))}>
              {sheet.week_over ? `Approve ${payTotal(sheet.net)}` : "Approve after Sunday"}
            </Btn>
          )}
          {sheet.state === "approved" && !paying && (
            <>
              {can(user, "settlements.review") && <Btn variant="outline" disabled={busy} onClick={() => run(() => apiDriverPayReopen(sheet.id!))}>Reopen</Btn>}
              {can(user, "settlements.mark_paid") && <Btn variant="primary" disabled={busy} onClick={() => setPaying(true)}>Mark paid</Btn>}
            </>
          )}
          {sheet.state === "approved" && paying && (
            <>
              <Btn variant="outline" disabled={busy} onClick={() => setPaying(false)}>Cancel</Btn>
              <Btn variant="primary" disabled={busy || !paidOn} onClick={() => run(() => apiDriverPayPaid(sheet.id!, paidOn, method), () => setPaying(false))}>
                Record {payTotal(sheet.net)} as paid
              </Btn>
            </>
          )}
        </>
      }
    >
      <div className="space-y-4 text-xs font-mono">
        <div className="flex items-center justify-between">
          <StatusPill label={sheet.paid_on ? `${st.label} ${formatDate(sheet.paid_on)}` : st.label} color={st.color} />
          <span>Total <span className="text-base font-semibold">{payTotal(sheet.net)}</span></span>
        </div>
        {error && <p className="text-red-400">{error}</p>}

        <div className="border border-border rounded-md divide-y divide-border">
          {sheet.loads.map(l => (
            <div key={l.load_id} className="flex items-center gap-3 px-3 py-2">
              <div className="flex-1 min-w-0">
                <Link to={`/loads/${l.load_id}`} className="text-primary hover:underline">{l.reference_number || `#${l.load_id}`}</Link>
                <p className="text-muted-foreground truncate">{l.origin || "—"} → {l.destination || "—"} · {formatDate(l.delivered_on)}</p>
              </div>
              {l.amount != null ? <span>{payTotal(l.amount)}</span> : <span className="text-red-400 text-right">{l.problem}</span>}
            </div>
          ))}
          {sheet.adjustments.map((a, i) => (
            <div key={i} className="flex items-center gap-3 px-3 py-2">
              <span className="flex-1">{payTypeLabel(a.type)}{a.label && <span className="text-muted-foreground"> · {a.label}</span>}</span>
              <span>{payTotal(a.type === "deduction" ? -Number(a.amount) : a.amount)}</span>
              {canAdjust && (
                <button
                  type="button"
                  aria-label={`Remove ${payTypeLabel(a.type)}`}
                  disabled={busy}
                  onClick={() => saveAdjustments(sheet.adjustments.filter((_, j) => j !== i))}
                  className="p-1 text-muted-foreground hover:text-red-400"
                >
                  <X size={13} />
                </button>
              )}
            </div>
          ))}
          {sheet.loads.length + sheet.adjustments.length === 0 && <p className="px-3 py-4 text-muted-foreground">Nothing in this week.</p>}
        </div>

        {canAdjust && (
          <div className="space-y-2">
            <DrawerFieldRow cols={3}>
              <DrawerSelect label="Add" value={type} onChange={v => setType(v as DriverPayAdjustment["type"])}>
                {(["bonus", "reimbursement", "deduction"] as const).map(t => <option key={t} value={t}>{payTypeLabel(t)}</option>)}
              </DrawerSelect>
              <DrawerField label="What for" value={label} maxLength={80} onChange={setLabel} />
              <DrawerField label="Amount ($)" value={amount} mono onChange={setAmount} />
            </DrawerFieldRow>
            <Btn
              variant="outline"
              disabled={busy || !(Number(amount) > 0)}
              onClick={() => saveAdjustments([...sheet.adjustments, { type, label: label || null, amount }], () => { setLabel(""); setAmount(""); })}
            >
              Add to this week
            </Btn>
          </div>
        )}

        {sheet.state === "approved" && paying && (
          <PaymentFields today={today} paidOn={paidOn} setPaidOn={setPaidOn} method={method} setMethod={setMethod} />
        )}

        {questions.map(q => <PayQuestionRow key={q.id} q={q} onSaved={onQuestionSaved} />)}
      </div>
    </Modal>
  );
}
