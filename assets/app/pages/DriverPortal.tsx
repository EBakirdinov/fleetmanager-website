import { useCallback, useEffect, useMemo, useRef, useState, type ElementType, type ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate, useOutletContext, useParams, useSearchParams } from "react-router";
import {
  Home, ClipboardList, ClipboardCheck, FileText, MessageSquare, Menu, Truck, LogOut, Phone, Mail, IdCard, ChevronRight, ChevronDown,
  ArrowLeft, ArrowRight, MapPin, Check, Camera, Upload, Navigation, AlertCircle, X, Copy, WifiOff, Wallet, CircleHelp,
  Clock, History, SunMoon,
} from "lucide-react";
import ThemeToggle from "../shell/ThemeToggle";
import { useAuth } from "../lib/auth";
import {
  apiDriverPortalMe, apiPortalUnread, apiPortalLoads, apiPortalLoad, apiPortalAccept, apiPortalStop, apiPortalUploadDocument, apiPortalPay,
  attachmentUrl, ApiError, failureText, type DriverItem, type PortalLoad, type PortalLoadTab, type PortalStop, type PaySheet, type PortalPay, type PaidYear,
} from "../lib/api";
import { useRefData } from "../lib/data";
import { preparePhoto } from "../lib/photo";
import { useKeyboardHeight, usePortalDocument } from "../lib/portalShell";
import { LOAD_DOCUMENT_LABEL } from "../lib/loads";
import { payRateLabel, payState, payTotal, weekLabel } from "../lib/driverPay";
import { payTypeLabel } from "../lib/expenses";
import { StatusPill } from "../lib/ui";
import { REPORT_TYPE_LABEL } from "../lib/driverReports";
import { DRIVER_STATUS_LABEL, DRIVER_STATUS_COLOR, DRIVER_STATUS_FALLBACK } from "../lib/drivers";
import { REPORT_ACTIONS } from "./DriverPortalComms";

/**
 * The Driver Portal: a phone-first app inside the same SPA, for ROLE_DRIVER
 * logins only (App.tsx guards it with RequireAuth portal="driver"). The shell
 * loads the driver's own record once and hands it to every tab.
 *
 * Tabs follow the reference design, with Messages reached from the header and
 * from More, as in the draft. The root's .driver-portal class (theme.css) sets the larger type and
 * spacing every screen here inherits. Messages and Reports live in
 * DriverPortalComms.tsx. Everything here reads and writes
 * through /api/driver-portal, which only ever answers for this driver.
 */

interface PortalContext {
  driver: DriverItem | null;
  error: string | null;
  /** Unread messages from dispatch, for the badges. */
  unread: number;
  /** Replies to pay questions the driver has not opened yet. */
  unreadPay: number;
  refreshUnread: () => void;
  /** Goes up each time the connection returns; screens reload on it. */
  reconnects: number;
  /** The chat box has focus, so the bottom bar makes room for the keyboard. */
  setComposing: (typing: boolean) => void;
}

const TABS: { to: string; label: string; icon: ElementType; end?: boolean }[] = [
  { to: "/driver",           label: "Home",      icon: Home, end: true },
  { to: "/driver/loads",     label: "Loads",     icon: ClipboardList },
  { to: "/driver/documents", label: "Documents", icon: FileText },
  { to: "/driver/pay",       label: "Pay",       icon: Wallet },
  { to: "/driver/more",      label: "More",      icon: Menu },
];

/** The header's title for a screen, and where its back arrow goes. */
function screenOf(path: string, q: URLSearchParams): { title: string; back: string } {
  const at = (p: string) => path.startsWith(`/driver/${p}`);
  if (at("loads/")) return { title: "Load Details", back: "/driver/loads" };
  if (at("loads")) return { title: "My Loads", back: "/driver" };
  if (at("documents")) {
    return q.get("type")
      ? { title: "Upload Document", back: `/driver/documents?load=${q.get("load") ?? ""}` }
      : { title: "Documents", back: "/driver" };
  }
  if (at("pay/questions/new")) return { title: "Ask Payroll", back: "/driver/pay/questions" };
  if (at("pay/questions")) return { title: "My Pay Questions", back: "/driver/pay" };
  if (at("pay")) return q.get("week") ? { title: "Settlement Details", back: "/driver/pay" } : { title: "Pay & Settlements", back: "/driver" };
  if (at("messages/")) return { title: "Messages", back: "/driver/messages" };
  if (at("messages")) return { title: "Messages", back: "/driver" };
  if (at("reports/new")) {
    return { title: REPORT_TYPE_LABEL[q.get("type") as keyof typeof REPORT_TYPE_LABEL] ?? "New Report", back: "/driver/reports" };
  }
  if (at("reports")) return { title: "My Reports", back: "/driver/more" };
  return { title: "More", back: "/driver" };
}

function fullName(d: DriverItem | null): string {
  return [d?.first_name, d?.last_name].filter(Boolean).join(" ");
}

export default function DriverPortal() {
  const [driver, setDriver] = useState<DriverItem | null>(null);
  const [error,  setError]  = useState<string | null>(null);

  const [{ messages: unread, pay: unreadPay }, setUnread] = useState({ messages: 0, pay: 0 });
  const location = useLocation();
  const [params] = useSearchParams();
  const home = location.pathname.replace(/\/$/, "") === "/driver";
  const screen = screenOf(location.pathname, params);
  const mainRef = useRef<HTMLElement>(null);
  // A new screen starts at its top, not where the last one was scrolled to.
  useEffect(() => { mainRef.current?.scrollTo(0, 0); }, [location.pathname, screen.title]);
  const [online, setOnline] = useState(true);
  const [reconnects, setReconnects] = useState(0);
  const [composing, setComposing] = useState(false);
  const keyboardHeight = useKeyboardHeight();
  usePortalDocument();

  useEffect(() => {
    apiDriverPortalMe()
      .then(d => { setDriver(d); setError(null); })
      .catch(e => {
        if (e instanceof ApiError) setError("Your driver profile could not be loaded. Ask your office to check your login.");
      });
  }, [reconnects]);

  // Doubles as the connection check: navigator.onLine says yes on a dead signal.
  const refreshUnread = useCallback(() => {
    apiPortalUnread()
      .then(n => { setUnread(n); setOnline(true); })
      .catch(e => { if (!(e instanceof ApiError)) setOnline(false); });
  }, []);

  useEffect(() => {
    if (online) return;
    const t = window.setInterval(refreshUnread, 5000);
    return () => { window.clearInterval(t); setReconnects(n => n + 1); };
  }, [online, refreshUnread]);
  useEffect(() => {
    window.addEventListener("online", refreshUnread);
    window.addEventListener("offline", refreshUnread);
    return () => {
      window.removeEventListener("online", refreshUnread);
      window.removeEventListener("offline", refreshUnread);
    };
  }, [refreshUnread]);

  // On every screen change, and once a minute while the app stays open.
  useEffect(() => { refreshUnread(); }, [refreshUnread, location.pathname]);
  useEffect(() => {
    const t = window.setInterval(refreshUnread, 60000);
    return () => window.clearInterval(t);
  }, [refreshUnread]);

  return (
    <div
      className="driver-portal flex flex-col h-dvh w-full bg-background text-foreground text-sm"
      style={{
        fontFamily: "var(--font-sans)",
        height: keyboardHeight ?? undefined,
        paddingLeft: "env(safe-area-inset-left)",
        paddingRight: "env(safe-area-inset-right)",
      }}
    >
      <header
        className="grid items-center px-2 min-h-12 border-b border-border flex-shrink-0"
        style={{ paddingTop: "env(safe-area-inset-top)", gridTemplateColumns: home ? "44px 1fr auto" : "44px 1fr 44px" }}
      >
        {home ? (
          <>
            <Link to="/driver/more" aria-label="Menu" className="text-muted-foreground w-11 h-11 flex items-center justify-center"><Menu size={22} /></Link>
            <span className="flex items-center gap-2 text-sm font-semibold">
              <span className="w-7 h-7 rounded bg-primary flex items-center justify-center"><Truck size={14} className="text-primary-foreground" /></span>
              Driver Portal
            </span>
          </>
        ) : (
          <>
            <Link to={screen.back} aria-label="Back" className="text-muted-foreground w-11 h-11 flex items-center justify-center"><ArrowLeft size={22} /></Link>
            <h1 className="text-center text-sm font-semibold truncate">{screen.title}</h1>
          </>
        )}
        <div className="flex">
          {home && <BigThemeToggle />}
          <NavLink to="/driver/messages" aria-label="Messages" title="Messages" className="text-muted-foreground relative w-11 h-11 flex items-center justify-center">
            <MessageSquare size={21} />
            {unread > 0 && <UnreadDot count={unread} className="absolute top-0 right-0" />}
          </NavLink>
        </div>
      </header>

      {!online && (
        <div role="status" className="flex items-center gap-2 px-4 bg-amber-500 text-black text-xs font-medium flex-shrink-0">
          <WifiOff size={16} className="flex-shrink-0" />
          <span className="flex-1 py-2">No connection. This screen may be out of date.</span>
          <button type="button" onClick={refreshUnread} className="min-h-11 px-2 underline">Retry</button>
        </div>
      )}

      <main ref={mainRef} className="relative flex-1 min-h-0 overflow-y-auto">
        <div className="max-w-md mx-auto p-4 space-y-3">
          <Outlet context={{ driver, error, unread, unreadPay, refreshUnread, reconnects, setComposing } satisfies PortalContext} />
        </div>
      </main>

      <nav hidden={composing} className="flex-shrink-0 border-t border-border bg-card" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
        <div className="max-w-md mx-auto grid grid-cols-5">
          {TABS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex flex-col items-center gap-1 py-2 text-[12px] ${isActive ? "text-primary" : "text-muted-foreground"}`
              }
            >
              <span className="relative">
                <Icon size={21} />
                {to === "/driver/pay" && unreadPay > 0 && <UnreadDot count={unreadPay} className="absolute -top-2 left-3" />}
              </span>
              {label}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}

export function usePortal(): PortalContext {
  return useOutletContext<PortalContext>();
}

function UnreadDot({ count, className = "" }: { count: number; className?: string }) {
  return (
    <span className={`text-[12px] font-semibold bg-red-600 text-white rounded-full min-w-5 h-5 px-1 flex items-center justify-center ${className}`}>
      {count > 99 ? "99+" : count}
    </span>
  );
}

/** The shared toggle, given a thumb-sized hit area. */
function BigThemeToggle() {
  return (
    <span className="[&>button]:w-11 [&>button]:h-11 [&>button]:flex [&>button]:items-center [&>button]:justify-center [&_svg]:size-5">
      <ThemeToggle />
    </span>
  );
}

/** The card every block on a portal screen sits in. */
export const CARD = "bg-card border border-border rounded-md p-4";
const BTN = "flex items-center justify-center gap-2 w-full min-h-11 rounded-md px-3 text-sm font-medium disabled:opacity-50";
export const PRIMARY = `${BTN} bg-primary text-primary-foreground`;
export const OUTLINE = `${BTN} bg-card border border-border`;

export function Card({ title, extra, children }: { title?: ReactNode; extra?: ReactNode; children: ReactNode }) {
  return (
    <section className={CARD}>
      {title && (
        <div className="flex items-center justify-between gap-3 mb-2">
          <h2 className="text-sm font-semibold">{title}</h2>
          {extra}
        </div>
      )}
      {children}
    </section>
  );
}

/** A row that opens another screen, stacked with others in one card. */
export function ToolRow({ to, icon: Icon, title, sub, extra }: {
  to: string; icon: ElementType; title: string; sub?: string; extra?: ReactNode;
}) {
  return (
    <Link to={to} className="flex items-center gap-3 py-3 border-t border-border first-of-type:border-0">
      <Icon size={18} className="text-muted-foreground flex-shrink-0" />
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-medium">{title}</span>
        {sub && <span className="block text-xs text-muted-foreground">{sub}</span>}
      </span>
      {extra}
      <ChevronRight size={18} className="text-muted-foreground flex-shrink-0" />
    </Link>
  );
}

/** The link along the bottom of a card. */
function CardLink({ to, label }: { to: string; label: string }) {
  return (
    <Link to={to} className="flex items-center justify-between mt-3 -mb-2 pt-1 min-h-11 border-t border-border text-sm font-medium text-primary">
      {label} <ChevronRight size={18} />
    </Link>
  );
}

export function ErrorNote({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <div className="text-xs text-red-700 dark:text-red-300 bg-red-500/10 border border-red-500/30 rounded-md px-3 py-2">{error}</div>
  );
}

export function DriverHome() {
  const { driver, error, reconnects } = usePortal();
  const { user } = useAuth();
  const status = driver?.status ?? "";
  const [load, setLoad] = useState<PortalLoad | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const active = await apiPortalLoads("active");
        const pick = active[0] ?? (await apiPortalLoads("upcoming"))[0];
        setLoad(pick ? await apiPortalLoad(pick.id) : null);
      } catch (e) {
        if (!(e instanceof ApiError)) return; // the connection banner says why; a reconnect retries
        setLoad(null);
      }
      setLoaded(true);
    })();
  }, [reconnects]);

  // A pay list that fails just leaves its card out; Pay says what went wrong.
  const [settlement, setSettlement] = useState<PaySheet | null>(null);
  useEffect(() => {
    apiPortalPay().then(p => setSettlement(p.weeks[1] ?? null)).catch(() => { /* see above */ });
  }, [reconnects]);

  const missing = missingDocuments(load);

  return (
    <>
      <ErrorNote error={error} />
      <p className="flex justify-between gap-3 px-1 text-xs text-muted-foreground">
        <span>{new Date().toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })}</span>
        <span className="truncate">{user?.company?.name}</span>
      </p>
      <Card>
        <p className="text-xs text-muted-foreground">Welcome back,</p>
        <h1 className="text-lg font-semibold">{fullName(driver) || "…"}</h1>
        {status && (
          <StatusPill label={DRIVER_STATUS_LABEL[status] ?? status} color={DRIVER_STATUS_COLOR[status] ?? DRIVER_STATUS_FALLBACK} />
        )}
        <div className="mt-2">
          <Row label="Truck" value={driver?.assigned_truck?.truck_number ?? "Not assigned"} />
          {load?.trailer_number && <Row label="Trailer" value={load.trailer_number} />}
        </div>
      </Card>

      {load ? <LoadCard load={load} home /> : (
        <Card title="Current Load">
          <p className="text-sm text-muted-foreground">{loaded ? "No active load. Open Loads to see previous trips." : "Loading…"}</p>
          {loaded && <CardLink to="/driver/loads" label="View Loads" />}
        </Card>
      )}

      {load && (
        <Card title="Load Overview">
          <div className="grid grid-cols-3 gap-2">
            {([["Total miles", miles(load.total_miles)], ["Loaded miles", miles(load.loaded_miles)], ["Stops", `${load.stops_done} of ${load.stops_total}`]]).map(([label, value]) => (
              <div key={label} className="rounded-md border border-border px-2 py-2">
                <p className="text-xs text-muted-foreground whitespace-nowrap">{label}</p>
                <p className="text-sm font-semibold mt-0.5">{value}</p>
              </div>
            ))}
          </div>
        </Card>
      )}

      {load && (
        <Card title="Required Documents" extra={<StatusPill label={missing.length ? `${missing.length} left` : "Complete"} color={missing.length ? "#f59e0b" : "#10b981"} />}>
          {missing.length === 0 && <p className="text-sm text-muted-foreground">All required documents are submitted.</p>}
          {missing.map(d => (
            <Link key={d.type} to={`/driver/documents?load=${load.id}&type=${d.type}`} className="flex items-center gap-3 min-h-11 text-sm">
              <AlertCircle size={18} className="text-amber-700 dark:text-amber-400" />
              <span className="flex-1">{LOAD_DOCUMENT_LABEL[d.type] ?? d.type}</span>
              <Upload size={18} className="text-primary" />
            </Link>
          ))}
          <CardLink to={`/driver/documents?load=${load.id}`} label="View Documents" />
        </Card>
      )}

      {settlement && (
        <Card title="Latest Settlement" extra={<PayChip sheet={settlement} />}>
          <p className="text-xl font-semibold">{payTotal(settlement.net)}</p>
          <p className="text-xs text-muted-foreground">{weekLabel(settlement.week_start)} · {payTiming(settlement)}</p>
          <CardLink to="/driver/pay" label="Pay & Settlements" />
        </Card>
      )}
    </>
  );
}

export function DriverMore() {
  const { driver, error, unread, unreadPay } = usePortal();
  const { user, logout } = useAuth();

  const rows: [ElementType, string, string | null | undefined][] = [
    [Mail,   "Email",         user?.email],
    [Phone,  "Phone",         driver?.phone],
    [IdCard, "Driver number", driver?.driver_number],
  ];

  return (
    <>
      <ErrorNote error={error} />
      <section className={`${CARD} flex items-center gap-4`}>
        <span className="w-12 h-12 rounded-full bg-primary/15 text-primary text-base font-semibold flex items-center justify-center flex-shrink-0">
          {[driver?.first_name, driver?.last_name].map(n => n?.[0] ?? "").join("").toUpperCase()}
        </span>
        <div>
          <h2 className="text-sm font-semibold">{fullName(driver) || "…"}</h2>
          <p className="text-xs text-muted-foreground mt-0.5">Driver</p>
          <p className="text-xs text-muted-foreground mt-0.5">Truck {driver?.assigned_truck?.truck_number ?? "not assigned"}</p>
        </div>
      </section>

      <section className={`${CARD} py-1`}>
        <ToolRow to="/driver/messages" icon={MessageSquare} title="Messages" extra={unread > 0 && <StatusPill label={`${unread} unread`} color="#38bdf8" />} />
        <ToolRow to="/driver/pay/questions" icon={CircleHelp} title="My Pay Questions" extra={unreadPay > 0 && <StatusPill label={`${unreadPay} unread`} color="#38bdf8" />} />
      </section>

      <section className={`${CARD} pb-1`}>
        <h2 className="text-sm font-semibold">Tools</h2>
        {REPORT_ACTIONS.map(a => (
          <ToolRow key={a.type} to={`/driver/reports/new?type=${a.type}`} icon={a.icon} title={a.label} sub={a.sub} />
        ))}
        <ToolRow to="/driver/reports" icon={History} title="My Reports" sub="What you sent and the office’s answers" />
        <div className="flex items-center gap-3 py-2 border-t border-border">
          <SunMoon size={18} className="text-muted-foreground" />
          <span className="flex-1 text-sm font-medium">Theme</span>
          <BigThemeToggle />
        </div>
      </section>

      <Card title="My Details">
        {rows.map(([Icon, label, value]) => (
          <Row key={label} label={<span className="flex items-center gap-2"><Icon size={16} /> {label}</span>} value={value || "—"} />
        ))}
      </Card>

      <button type="button" onClick={() => void logout()} className="w-full flex items-center justify-center gap-2 border border-red-500/40 text-red-700 dark:text-red-400 rounded-md min-h-11 text-sm">
        <LogOut size={15} /> Log Out
      </button>
    </>
  );
}

// ─── Loads ───────────────────────────────────────────────────────────────────

const LOAD_TABS: { key: PortalLoadTab; label: string }[] = [
  { key: "active",    label: "Active" },
  { key: "upcoming",  label: "Upcoming" },
  { key: "completed", label: "Completed" },
];

/** How the driver reads a load's state. */
function portalStatus(l: PortalLoad): { label: string; color: string } {
  if (l.status === "delivered") return { label: "Delivered", color: "#8b5cf6" };
  if (l.status === "completed") return { label: "Completed", color: "#0ea5e9" };
  if (l.status === "booked" && !l.accepted_at) return { label: "Upcoming", color: "#f59e0b" };
  if (l.status === "booked") return { label: "Accepted", color: "#38bdf8" };
  if (l.next_stop?.arrived_at) return { label: "At Stop", color: "#10b981" };
  return { label: "In Transit", color: "#10b981" };
}

function shortDate(value?: string | null): string {
  if (!value) return "";
  const d = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function stopTimes(s: PortalStop): string {
  return [s.window_start, s.window_end].filter(Boolean).join(" – ");
}

function stopWindow(s: PortalStop): string {
  const parts = [shortDate(s.date)];
  const times = stopTimes(s);
  if (times) parts.push((s.scheduling_type === "appointment" ? "Appt " : "") + times);
  return parts.filter(Boolean).join(" · ");
}

function stopPlace(s: PortalStop): string {
  return [s.city, s.state].filter(Boolean).join(", ") || s.facility_name || s.address || "Stop";
}

function stopKind(s: PortalStop, i: number, total: number): string {
  if (s.type === "pickup") return "Pickup";
  if (s.type === "delivery") return i === total - 1 ? "Delivery" : "Drop";
  return `Stop ${i + 1}`;
}

/** The address, which copies itself on tap for pasting into a truck GPS. */
function CopyAddress({ address }: { address: string }) {
  const [copied, setCopied] = useState(false);
  if (!navigator.clipboard) return <p className="text-sm">{address}</p>;
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard.writeText(address)
          .then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1500); })
          .catch(() => { /* the address is on screen to read */ });
      }}
      className="flex items-center gap-2 min-h-11 text-left text-sm"
    >
      <span>{address}</span>
      {copied
        ? <span className="text-xs text-emerald-700 dark:text-emerald-400 flex-shrink-0">Copied</span>
        : <Copy size={15} aria-label="Copy address" className="text-muted-foreground flex-shrink-0" />}
    </button>
  );
}

function mapsPlace(s: PortalStop): string {
  return s.latitude && s.longitude
    ? `${s.latitude},${s.longitude}`
    : [s.address, s.city, s.state, s.zip].filter(Boolean).join(" ");
}

function mapsUrl(s: PortalStop): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapsPlace(s))}`;
}

/** Through every stop still open, ending at the last. */
function routeUrl(load: PortalLoad): string | null {
  const open = load.stops?.filter(s => !s.completed_at) ?? (load.next_stop ? [load.next_stop] : []);
  const places = open.map(mapsPlace);
  const end = places.pop();
  if (!end) return null;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(end)}`
    + (places.length ? `&waypoints=${encodeURIComponent(places.join("|"))}` : "");
}

function RouteLink({ load }: { load: PortalLoad }) {
  const url = routeUrl(load);
  return url && <a href={url} target="_blank" rel="noopener noreferrer" className={OUTLINE}><Navigation size={17} /> View Route</a>;
}

function missingDocuments(load: PortalLoad | null) {
  return (load?.document_checklist ?? []).filter(d => d.required && d.count === 0);
}

function money(v?: string | null): string {
  if (v == null || v === "") return "—";
  const n = Number(v);
  return Number.isNaN(n) ? v : n.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

function miles(v?: string | null): string {
  if (v == null || v === "") return "—";
  const n = Number(v);
  return Number.isNaN(n) ? v : `${Math.round(n).toLocaleString("en-US")} mi`;
}

/** A load at a glance, on Home and in Loads. */
function LoadCard({ load, home = false }: { load: PortalLoad; home?: boolean }) {
  const st = portalStatus(load);
  const name = load.reference_number || `#${load.id}`;
  const next = load.next_stop;
  const last = load.stops?.[load.stops.length - 1];
  const times = last && stopTimes(last);
  return (
    <Card title={home ? (load.status === "booked" ? "Next Load" : "Current Load") : `Load ${name}`} extra={<StatusPill label={st.label} color={st.color} />}>
      {home && <p className="text-base font-semibold">{name}</p>}
      <p className="flex flex-wrap items-center gap-x-2 text-sm mt-1">
        {load.origin || "—"} <ArrowRight size={17} aria-label="to" className="text-muted-foreground" /> {load.destination || "—"}
      </p>
      <div className="mt-3 pt-3 border-t border-border">
        <div className="flex justify-between text-sm">
          <span className="text-muted-foreground">Delivery</span>
          <b className="font-semibold">{shortDate(last?.date ?? load.delivery_date) || "—"}</b>
        </div>
        {times && <p className="text-sm font-semibold mt-1">{times}</p>}
      </div>
      {next && (
        <div className="flex items-start gap-2 mt-3 rounded-md bg-primary/10 px-3 py-2 text-sm">
          <MapPin size={18} className="text-primary flex-shrink-0 mt-0.5" />
          <span className="flex-1">
            <span className="text-muted-foreground">{next.arrived_at ? "At stop" : "Next stop"}</span> <b className="font-semibold">{stopPlace(next)}</b>
            {stopWindow(next) && <span className="block text-xs text-muted-foreground">{stopWindow(next)}</span>}
          </span>
        </div>
      )}
      <div className="flex gap-2 mt-4 [&>*]:flex-1 [&>:first-child]:flex-[1.15]">
        <Link to={`/driver/loads/${load.id}`} className={PRIMARY}>{home ? "View Load Details" : "Load Details"}</Link>
        <RouteLink load={load} />
      </div>
    </Card>
  );
}

function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { key: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="grid border-b border-border" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
      {tabs.map(t => (
        <button
          key={t.key}
          type="button"
          onClick={() => onChange(t.key)}
          className={`relative min-h-11 text-sm font-medium ${value === t.key ? "text-primary" : "text-muted-foreground"}`}
        >
          {t.label}
          {value === t.key && <span className="absolute left-3 right-3 -bottom-px h-0.5 rounded bg-primary" />}
        </button>
      ))}
    </div>
  );
}

export function DriverLoads() {
  const [params, setParams] = useSearchParams();
  const tab = (LOAD_TABS.find(t => t.key === params.get("tab"))?.key ?? "active") as PortalLoadTab;
  const [loads, setLoads] = useState<PortalLoad[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { reconnects } = usePortal();

  useEffect(() => {
    setLoads(null);
    setError(null);
    apiPortalLoads(tab).then(setLoads).catch(e => setError(failureText(e, "Could not load your loads.")));
  }, [tab, reconnects]);

  return (
    <>
      <Tabs tabs={LOAD_TABS} value={tab} onChange={t => setParams({ tab: t }, { replace: true })} />
      <ErrorNote error={error} />
      {loads === null && !error && <p className="text-xs text-muted-foreground px-1">Loading…</p>}
      {loads?.length === 0 && (
        <Card>
          <p className="text-sm font-medium">No {tab} loads</p>
          <p className="text-xs text-muted-foreground">Check Messages for updates from dispatch.</p>
        </Card>
      )}
      {tab !== "completed" ? loads?.map(l => <LoadCard key={l.id} load={l} />) : !!loads?.length && (
        <section className={`${CARD} py-1`}>
          {loads.map(l => {
            const st = portalStatus(l);
            return (
              <Link key={l.id} to={`/driver/loads/${l.id}`} className="flex items-center gap-3 py-3 border-t border-border first:border-0">
                <span className="flex-1 min-w-0">
                  <b className="block text-sm font-semibold">{l.reference_number || `#${l.id}`}</b>
                  <span className="block text-xs text-muted-foreground">{l.origin || "—"} → {l.destination || "—"}</span>
                </span>
                <span className="text-right text-xs text-muted-foreground">
                  <StatusPill label={st.label} color={st.color} />
                  <span className="block mt-1">{shortDate(l.delivered_at)}</span>
                </span>
                <ChevronRight size={18} className="text-muted-foreground flex-shrink-0" />
              </Link>
            );
          })}
        </section>
      )}
      {tab !== "completed" && (
        <section className={`${CARD} pb-1`}>
          <h2 className="text-sm font-semibold">Dispatch</h2>
          <ToolRow to="/driver/messages" icon={MessageSquare} title="Messages" sub="Contact dispatch" />
          <ToolRow to="/driver/reports/new?type=inspection" icon={ClipboardCheck} title="Pre-Trip Inspection" sub="Start today’s record" />
        </section>
      )}
    </>
  );
}

function Row({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium break-words min-w-0">{value}</span>
    </div>
  );
}

export function DriverLoadDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [load, setLoad] = useState<PortalLoad | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const { reconnects } = usePortal();

  useEffect(() => {
    apiPortalLoad(id ?? "")
      .then(l => { setLoad(l); setError(null); })
      .catch(e => setError(failureText(e, "This load could not be found.")));
  }, [id, reconnects]);

  const stops = load?.stops ?? [];
  const next = load?.next_stop ?? null;
  const open = load ? ["booked", "active"].includes(load.status) : false;
  const isLast = !!next && stops.length > 0 && stops[stops.length - 1].id === next.id;

  // Finishing a stop cannot be taken back from here, so it asks first.
  let action: { label: string; confirm?: string; run: () => Promise<PortalLoad> } | null = null;
  if (load && open) {
    if (!load.accepted_at) action = { label: "Accept Load", run: () => apiPortalAccept(load.id) };
    else if (next && !next.arrived_at) action = { label: `Confirm Arrival · ${stopPlace(next)}`, run: () => apiPortalStop(load.id, next.id, "arrive") };
    else if (next) action = { label: isLast ? "Confirm Delivery" : "Complete Stop", confirm: isLast ? `Mark the load delivered at ${stopPlace(next)}?` : `Finish the stop at ${stopPlace(next)}?`, run: () => apiPortalStop(load.id, next.id, "complete") };
  }

  // Each step's button takes the place of the last, so a double tap must not press both.
  const shownAt = useRef(0);
  const shown = `${action?.label}|${confirming}`;
  useEffect(() => { shownAt.current = Date.now(); }, [shown]);

  async function runAction() {
    if (!action) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await action.run();
      setLoad(updated);
      setConfirming(false);
      if (updated.status === "delivered" && load?.status !== "delivered") {
        navigate(`/driver/documents?load=${updated.id}`);
      }
    } catch (e) {
      setConfirming(false);
      setError(failureText(e, "Something went wrong."));
      // Refused because the step already went through on a dropped reply: show where the load is.
      if (e instanceof ApiError && e.status === 409) apiPortalLoad(load!.id).then(setLoad).catch(() => { /* keep what is shown */ });
    } finally {
      setBusy(false);
    }
  }

  if (!load) {
    return (
      error ? <ErrorNote error={error} /> : <p className="text-xs text-muted-foreground px-1">Loading…</p>
    );
  }

  const st = portalStatus(load);
  const missing = missingDocuments(load);
  return (
    <>
      <Card>
        <StatusPill label={st.label} color={st.color} />
        <h2 className="text-xl font-semibold mt-1">{load.reference_number || `#${load.id}`}</h2>
        <p className="text-sm text-muted-foreground">
          {[load.trailer_type, load.weight_lbs ? `${load.weight_lbs.toLocaleString("en-US")} lbs` : null].filter(Boolean).join(" · ") || `${load.origin ?? "—"} → ${load.destination ?? "—"}`}
        </p>
      </Card>

      {load.special_instructions && (
        <section className="rounded-md border-2 border-amber-500 bg-amber-500/10 p-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold"><AlertCircle size={18} /> Instructions</h2>
          <p className="text-base mt-1 whitespace-pre-wrap">{load.special_instructions}</p>
        </section>
      )}

      <Card>
        <ol className="relative">
          {stops.map((s, i) => {
            const done = !!s.completed_at;
            const now = next?.id === s.id;
            return (
              <li key={s.id} className="relative pl-9 pb-4 last:pb-0">
                {i < stops.length - 1 && <span className="absolute left-[11px] top-6 bottom-0 w-px bg-border" />}
                <span
                  className={`absolute left-0 top-0.5 w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-semibold ${
                    done ? "bg-emerald-500 text-white" : now ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                  }`}
                >
                  {done ? <Check size={13} /> : now ? <MapPin size={12} /> : i + 1}
                </span>
                <div className={`rounded-md ${now ? "bg-primary/10 -mx-2 px-2 py-1.5" : ""}`}>
                  <p className="text-sm font-semibold">{stopPlace(s)} {s.zip ?? ""}</p>
                  <p className={`text-xs ${s.type === "pickup" ? "text-emerald-700 dark:text-emerald-400" : "text-primary"}`}>
                    {stopKind(s, i, stops.length)}
                    {now && s.arrived_at ? " · Arrived" : now ? " · Next" : ""}
                    {done ? " · Done" : ""}
                  </p>
                  {stopWindow(s) && <p className="text-sm">{stopWindow(s)}</p>}
                  {s.facility_name && s.facility_name !== stopPlace(s) && <p className="text-xs text-muted-foreground">{s.facility_name}</p>}
                  {s.address && s.address !== stopPlace(s) && <CopyAddress address={s.address} />}
                  {s.instructions && now && <p className="text-sm mt-1">{s.instructions}</p>}
                  <div className="flex gap-2 mt-1">
                    <a href={mapsUrl(s)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 min-h-11 px-4 rounded-md border border-border text-sm font-medium text-primary">
                      <Navigation size={16} /> Directions
                    </a>
                    {s.phone && (
                      <a href={`tel:${s.phone}`} className="inline-flex items-center gap-2 min-h-11 px-4 rounded-md border border-border text-sm font-medium text-primary">
                        <Phone size={16} /> Call
                      </a>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      </Card>

      <Card title="Load Information">
        <div className="divide-y divide-border">
          {load.commodity && <Row label="Commodity" value={load.commodity} />}
          {load.weight_lbs != null && <Row label="Weight" value={`${load.weight_lbs.toLocaleString("en-US")} lbs`} />}
          {load.pallets_pieces && <Row label="Pallets / pieces" value={load.pallets_pieces} />}
          {load.temperature && <Row label="Temperature" value={load.temperature} />}
          {"rate" in load && <Row label="Rate" value={money(load.rate)} />}
          <Row label="Miles (total)" value={miles(load.total_miles)} />
          <Row label="Loaded miles" value={miles(load.loaded_miles)} />
          <Row label="Empty miles" value={miles(load.empty_miles)} />
          {load.truck_number && <Row label="Truck" value={load.truck_number} />}
          {load.trailer_number && <Row label="Trailer" value={load.trailer_number} />}
          {load.hazmat && <Row label="Hazmat" value="Yes" />}
          {load.seal_required && <Row label="Seal required" value="Yes" />}
        </div>
      </Card>

      <section className={`${CARD} py-1`}>
        <ToolRow
          to={`/driver/documents?load=${load.id}`}
          icon={FileText}
          title="Load Documents"
          sub={missing.length ? `${missing.length} required ${missing.length === 1 ? "file" : "files"} outstanding` : `${load.documents?.length ?? 0} filed`}
        />
        <ToolRow to={`/driver/messages/${load.id}`} icon={MessageSquare} title="Message Dispatch" sub={`About ${load.reference_number || `#${load.id}`}`} />
        <ToolRow
          to={`/driver/reports/new?type=incident&load=${load.id}`}
          icon={AlertCircle}
          title="Report a Problem"
          sub="Breakdown, accident or delay"
        />
      </section>

      <div className="flex gap-2">
        {load.dispatch_phone && <a href={`tel:${load.dispatch_phone}`} className={OUTLINE}><Phone size={17} /> Call Dispatcher</a>}
        <RouteLink load={load} />
      </div>

      {(action || error) && (
        <div className="sticky bottom-0 z-20 -mx-4 -mb-4 px-4 py-3 space-y-2 bg-background border-t border-border">
          <ErrorNote error={error} />
          {action && confirming && (
            <>
              <p className="text-sm font-medium text-center">{action.confirm} You can’t undo this.</p>
              <button
                type="button"
                onClick={() => setConfirming(false)}
                disabled={busy}
                className={OUTLINE}
              >
                Cancel
              </button>
            </>
          )}
          {action && (
            <button
              type="button"
              onClick={() => {
                if (Date.now() - shownAt.current < 700) return;
                if (action.confirm && !confirming) setConfirming(true);
                else void runAction();
              }}
              disabled={busy}
              className={PRIMARY}
            >
              {busy ? "Saving…" : confirming ? `Yes, ${isLast ? "delivered" : "stop finished"}` : action.label}
            </button>
          )}
        </div>
      )}
    </>
  );
}

// ─── Documents ───────────────────────────────────────────────────────────────

type DocTab = "required" | "submitted" | "all";
const DOC_TABS: { key: DocTab; label: string }[] = [
  { key: "required",  label: "Required" },
  { key: "submitted", label: "Submitted" },
  { key: "all",       label: "All Documents" },
];

/** What the browser will hand over. Mirrors LoadDocumentController::EXTENSIONS. */
const ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.heic,.tif,.tiff,image/*,application/pdf";

/** What a driver files on a load. Rate confirmations are the office's. */
function driverChecklist(load: PortalLoad | null) {
  return (load?.document_checklist ?? []).filter(d => d.type !== "rate_confirmation");
}

export function DriverDocuments() {
  const [params, setParams] = useSearchParams();
  const { data: refData } = useRefData();
  const [loads, setLoads] = useState<PortalLoad[]>([]);
  const [load, setLoad] = useState<PortalLoad | null>(null);
  const [tab, setTab] = useState<DocTab>("required");
  const [error, setError] = useState<string | null>(null);

  const loadId = params.get("load");
  const uploadType = params.get("type"); // in the address, so the phone's Back returns to the list
  const { reconnects } = usePortal();

  useEffect(() => {
    Promise.all([apiPortalLoads("active"), apiPortalLoads("upcoming"), apiPortalLoads("completed")])
      .then(([a, u, c]) => {
        const all = [...a, ...u, ...c.slice(0, 15)];
        setLoads(all);
        if (!loadId && all[0]) setParams({ load: String(all[0].id) }, { replace: true });
      })
      .catch(e => setError(failureText(e, "Could not load your loads.")));
  }, [reconnects]); // the picker's list does not follow the selected load

  const refresh = useCallback(() => {
    if (!loadId) { setLoad(null); return; }
    apiPortalLoad(loadId)
      .then(l => { setLoad(l); setError(null); })
      .catch(e => setError(failureText(e, "This load could not be found.")));
  }, [loadId, reconnects]);

  useEffect(() => { refresh(); }, [refresh]);

  const checklist = driverChecklist(load);
  const visible = checklist.filter(d =>
    tab === "required" ? d.required || d.count > 0 : tab === "submitted" ? d.count > 0 : true,
  );

  if (uploadType && load) {
    return (
      <UploadDocument
        load={load}
        type={uploadType}
        onDone={() => { setParams({ load: String(load.id) }, { replace: true }); setTab("submitted"); refresh(); }}
      />
    );
  }

  return (
    <>
      <Tabs tabs={DOC_TABS} value={tab} onChange={setTab} />

      <label className="flex items-center gap-2 bg-card border border-border rounded-md px-3">
        <ClipboardList size={18} className="text-muted-foreground flex-shrink-0" />
        <select
          aria-label="Load"
          value={loadId ?? ""}
          onChange={e => setParams({ load: e.target.value }, { replace: true })}
          className="flex-1 min-w-0 min-h-11 bg-card text-sm"
        >
          {loads.length === 0 && <option value="">No loads</option>}
          {loads.map(l => (
            <option key={l.id} value={l.id}>
              {(l.reference_number || `#${l.id}`) + ` · ${l.origin ?? "—"} → ${l.destination ?? "—"}`}
            </option>
          ))}
        </select>
      </label>

      <ErrorNote error={error} />

      {load && visible.map(d => {
        const done = d.count > 0;
        const files = (load.documents ?? []).filter(f => f.type === d.type);
        return (
          <section key={d.type} className="bg-card border border-border rounded-md px-3">
            <button type="button" onClick={() => setParams({ load: String(load.id), type: d.type })} className="flex items-center gap-3 w-full py-3 text-left">
              <span className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 ${done ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" : d.required ? "bg-amber-500/15 text-amber-700 dark:text-amber-400" : "bg-muted text-muted-foreground"}`}>
                {done ? <Check size={15} /> : d.required ? <Clock size={15} /> : <FileText size={15} />}
              </span>
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-medium">{LOAD_DOCUMENT_LABEL[d.type] ?? d.type}</span>
                <span className="flex justify-between text-xs mt-0.5">
                  <span className={done ? "text-emerald-700 dark:text-emerald-400" : d.required ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"}>
                    {done ? `Uploaded${d.count > 1 ? ` (${d.count})` : ""}` : d.required ? "Required" : "Optional"}
                  </span>
                  <span className="flex items-center gap-1 text-muted-foreground">{done ? "Add another" : "Upload"} <ChevronRight size={14} /></span>
                </span>
              </span>
            </button>
            {!done && d.required && d.type === "pod" && (
              <button type="button" onClick={() => setParams({ load: String(load.id), type: d.type })} className={`${PRIMARY} mb-3`}><Upload size={17} /> Upload POD</button>
            )}
            {files.length > 0 && refData?.imagesHost && (
              <ul className="pl-12 pb-1">
                {files.map(f => (
                  <li key={f.id}>
                    <a
                      href={attachmentUrl(refData.imagesHost, "load", f) ?? "#"}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center min-h-11 text-sm text-primary break-all"
                    >
                      {f.original_name}
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </>
  );
}

function UploadDocument({ load, type, onDone }: {
  load: PortalLoad;
  type: string;
  onDone: () => void;
}) {
  const types = driverChecklist(load).map(d => d.type);
  const [docType, setDocType] = useState(types.includes(type) ? type : "other");
  const [file, setFile] = useState<File | null>(null);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const preview = useMemo(() => (file && file.type.startsWith("image/") ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (f) setFile(f);
    e.target.value = "";
  }

  async function submit() {
    if (!file) { setError("Take a photo or choose a file."); return; }
    setBusy(true);
    setError(null);
    try {
      await apiPortalUploadDocument(load.id, { file: await preparePhoto(file), type: docType, notes: notes.trim() || undefined });
      onDone();
    } catch (e) {
      setError(failureText(e, "Upload failed. Please try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Card>
        <p className="text-sm font-semibold">Load {load.reference_number || `#${load.id}`}</p>
        <p className="text-xs text-muted-foreground">{load.origin ?? "—"} → {load.destination ?? "—"}</p>
      </Card>

      <label className="block">
        <span className="text-xs text-muted-foreground">Document type</span>
        <select
          value={docType}
          onChange={e => setDocType(e.target.value)}
          className="mt-1 w-full bg-card border border-border rounded-md px-3 py-2.5 text-sm"
        >
          {types.map(t => <option key={t} value={t}>{LOAD_DOCUMENT_LABEL[t] ?? t}</option>)}
        </select>
      </label>

      <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={pick} />
      <input ref={fileRef} type="file" accept={ACCEPT} hidden onChange={pick} />

      {!file ? (
        <div className="grid grid-cols-2 gap-3">
          <button type="button" onClick={() => cameraRef.current?.click()} className="flex flex-col items-center gap-2 rounded-md border-2 border-primary bg-primary/10 py-5 text-sm font-medium text-primary">
            <Camera size={22} /> Take Photo
          </button>
          <button type="button" onClick={() => fileRef.current?.click()} className="flex flex-col items-center gap-2 rounded-md border border-border bg-card py-5 text-sm font-medium">
            <FileText size={22} /> Choose File
          </button>
        </div>
      ) : (
        <Card>
          {preview ? (
            <img src={preview} alt="Document preview" className="w-full max-h-80 object-contain rounded" />
          ) : (
            <div className="flex items-center gap-2 text-sm"><FileText size={16} /> {file.name}</div>
          )}
          <button type="button" onClick={() => setFile(null)} className="mt-1 inline-flex items-center gap-1 min-h-11 pr-4 text-sm text-primary">
            <X size={12} /> Retake / choose another
          </button>
        </Card>
      )}

      <label className="block">
        <span className="text-xs text-muted-foreground">Notes (optional)</span>
        <textarea
          value={notes}
          onChange={e => setNotes(e.target.value)}
          maxLength={250}
          rows={3}
          placeholder="Add any notes about this document"
          className="mt-1 w-full bg-card border border-border rounded-md px-3 py-2 text-sm"
        />
      </label>

      <ErrorNote error={error} />
      <button
        type="button"
        onClick={() => void submit()}
        disabled={busy || !file}
        className={PRIMARY}
      >
        {busy ? "Uploading…" : "Upload Document"}
      </button>
    </>
  );
}

// ─── Pay ─────────────────────────────────────────────────────────────────────

export function DriverPortalPay() {
  const [pay, setPay] = useState<PortalPay | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { reconnects, unreadPay } = usePortal();
  const [params] = useSearchParams();

  useEffect(() => {
    apiPortalPay()
      .then(p => { setPay(p); setError(null); })
      .catch(e => setError(failureText(e, "Could not load your pay.")));
  }, [reconnects]);

  if (!pay) return error ? <ErrorNote error={error} /> : <p className="text-xs text-muted-foreground px-1">Loading…</p>;

  const wanted = pay.weeks.find(w => w.week_start === params.get("week"));
  if (wanted) return <Statement sheet={wanted} />;

  const [current, latest, ...earlier] = pay.weeks;

  return (
    <>
      <ErrorNote error={error} />
      {latest && (
        <Card title={weekLabel(latest.week_start)} extra={<PayChip sheet={latest} />}>
          <PayAmount sheet={latest} />
          <div className="mt-4 pt-2 border-t border-border">
            <Row label={`Load pay (${latest.loads.length} ${latest.loads.length === 1 ? "load" : "loads"})`} value={payTotal(latest.gross)} />
            <Row label="Bonuses" value={payTotal(adjustmentSum(latest, "bonus"))} />
            <Row label="Reimbursements" value={payTotal(adjustmentSum(latest, "reimbursement"))} />
            <Row label="Deductions" value={payTotal(0 - adjustmentSum(latest, "deduction"))} />
          </div>
          <Link to={`/driver/pay?week=${latest.week_start}`} className={`${PRIMARY} mt-3`}><FileText size={17} /> View Statement</Link>
        </Card>
      )}
      {earlier.length > 0 && (
        <section className={`${CARD} pb-1`}>
          <h2 className="text-sm font-semibold">Recent Settlements</h2>
          {earlier.map(w => (
            <Link key={w.week_start} to={`/driver/pay?week=${w.week_start}`} className="flex items-center gap-2 min-h-11 border-t border-border first-of-type:border-0 text-sm">
              <span className="flex-1">{weekLabel(w.week_start)}</span>
              <b className="font-semibold">{payTotal(w.net)}</b>
              <PayChip sheet={w} />
            </Link>
          ))}
        </section>
      )}
      {current && (
        <Card title="This Week" extra={<PayChip sheet={current} />}>
          <p className="text-xs text-muted-foreground">
            {weekLabel(current.week_start)} · {current.loads.length} completed {current.loads.length === 1 ? "load" : "loads"}
          </p>
          <p className="text-2xl font-semibold mt-2">{payTotal(current.net)}</p>
          <p className="text-xs text-muted-foreground">{payRateLabel(current)}. An estimate; the office confirms it after Sunday.</p>
          {current.loads.length + current.adjustments.length > 0 && (
            <details className="border-t border-border mt-3 -mb-2 group">
              <summary className="min-h-11 cursor-pointer list-none [&::-webkit-details-marker]:hidden flex items-center justify-between text-sm font-medium text-primary">
                View completed loads
                <ChevronDown size={18} className="transition-transform group-open:rotate-180" />
              </summary>
              <PayLines sheet={current} />
            </details>
          )}
        </Card>
      )}
      <YearEarnings years={pay.years} />
      <section className={`${CARD} py-1`}>
        <ToolRow
          to="/driver/pay/questions"
          icon={CircleHelp}
          title="My Pay Questions"
          sub="Contact payroll or follow up"
          extra={unreadPay > 0 && <UnreadDot count={unreadPay} />}
        />
      </section>
    </>
  );
}

function adjustmentSum(sheet: PaySheet, type: string): number {
  return sheet.adjustments.reduce((sum, a) => sum + (a.type === type ? Number(a.amount) : 0), 0);
}

function PayChip({ sheet }: { sheet: PaySheet }) {
  const st = payState(sheet);
  return <StatusPill label={st.label} color={st.color} />;
}

function payTiming(sheet: PaySheet): string {
  if (sheet.paid_on) return `Paid ${shortDate(sheet.paid_on)}`;
  if (sheet.state === "approved") return "Approved, payment to follow";
  return sheet.week_over ? "Waiting for office review" : "Week in progress";
}

function PayAmount({ sheet }: { sheet: PaySheet }) {
  return (
    <>
      <p className="text-sm font-medium">{sheet.state === "paid" ? "Net paid" : sheet.state === "approved" ? "Net settlement" : "Estimate"}</p>
      <p className="text-2xl font-semibold">{payTotal(sheet.net)}</p>
      <p className="text-xs text-muted-foreground">{payTiming(sheet)}</p>
    </>
  );
}

/** One week in full. */
function Statement({ sheet }: { sheet: PaySheet }) {
  return (
    <>
      <Card title={weekLabel(sheet.week_start)} extra={<PayChip sheet={sheet} />}>
        <PayAmount sheet={sheet} />
      </Card>
      <Card title="Pay Breakdown" extra={<span className="text-xs text-muted-foreground">{payRateLabel(sheet)}</span>}>
        <PayLines sheet={sheet} />
        <div className="flex items-center justify-between mt-3 rounded-md bg-primary/10 px-3 py-2 text-sm font-semibold">
          Net pay <span className="text-base">{payTotal(sheet.net)}</span>
        </div>
      </Card>
      <Link to={`/driver/pay/questions/new?week=${sheet.week_start}`} className={OUTLINE}><CircleHelp size={17} /> Ask about this week</Link>
    </>
  );
}

/** Paid weeks only, counted in the year they were paid. */
function YearEarnings({ years }: { years: PaidYear[] }) {
  const [year, setYear] = useState(() => new Date().getFullYear());
  const y = years.find(x => x.year === year) ?? years[0];
  const months = Array.from(new Set(y.payments.map(p => p.paid_on.slice(0, 7))));

  return (
    <Card>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{y.year === new Date().getFullYear() ? "Year-to-Date Earnings" : "Annual Earnings"}</h2>
        <select
          aria-label="Earnings year"
          value={y.year}
          onChange={e => setYear(Number(e.target.value))}
          className="bg-card border border-border rounded-md px-3 min-h-11 text-sm"
        >
          {years.map(x => <option key={x.year} value={x.year}>{x.year}</option>)}
        </select>
      </div>
      <p className="text-2xl font-semibold mt-1">{payTotal(y.net)}</p>
      <p className="text-xs text-muted-foreground mb-3">
        Net paid · {y.payments.length} {y.payments.length === 1 ? "payment" : "payments"} · {y.loads} {y.loads === 1 ? "load" : "loads"}
      </p>
      <div>
        <Row label="Gross earnings" value={payTotal(y.gross)} />
        <Row label="Reimbursements" value={payTotal(y.reimbursements)} />
        <Row label="Deductions" value={payTotal(0 - Number(y.deductions))} />
      </div>
      {months.length > 0 && (
        <details className="border-t border-border mt-3 -mb-2 group">
          <summary className="min-h-11 cursor-pointer list-none [&::-webkit-details-marker]:hidden flex items-center justify-between text-sm font-medium text-primary">
            Monthly Breakdown
            <ChevronDown size={18} className="transition-transform group-open:rotate-180" />
          </summary>
          {months.map(m => {
            const paid = y.payments.filter(p => p.paid_on.startsWith(m));
            return (
              <div key={m} className="border-t border-border py-2">
                <div className="flex justify-between text-sm font-semibold">
                  <span>{new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" })}</span>
                  <span>{payTotal(paid.reduce((sum, p) => sum + Number(p.net), 0))}</span>
                </div>
                {paid.map(p => (
                  <Row key={p.week_start} label={`${weekLabel(p.week_start)} · paid ${shortDate(p.paid_on)}`} value={payTotal(p.net)} />
                ))}
              </div>
            );
          })}
        </details>
      )}
    </Card>
  );
}

function PayLines({ sheet }: { sheet: PaySheet }) {
  if (sheet.loads.length + sheet.adjustments.length === 0) {
    return <p className="text-sm text-muted-foreground border-t border-border pt-3">No delivered loads yet.</p>;
  }
  return (
    <div className="divide-y divide-border border-t border-border">
      {sheet.loads.map(l => (
        <Link key={l.load_id} to={`/driver/loads/${l.load_id}`} className="flex items-center gap-3 py-2 min-h-11">
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium">{l.reference_number || `#${l.load_id}`}</p>
            <p className="text-xs text-muted-foreground">{l.origin || "—"} → {l.destination || "—"} · {shortDate(l.delivered_on)}</p>
          </div>
          {l.amount != null
            ? <span className="text-sm">{payTotal(l.amount)}</span>
            : <span className="text-xs text-amber-700 dark:text-amber-400">Amount not set yet</span>}
        </Link>
      ))}
      {sheet.adjustments.map((a, i) => (
        <Row
          key={i}
          label={[payTypeLabel(a.type), a.label].filter(Boolean).join(" · ")}
          value={payTotal(a.type === "deduction" ? -Number(a.amount) : a.amount)}
        />
      ))}
    </div>
  );
}
