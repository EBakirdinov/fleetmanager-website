import { useState, type ElementType, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { Truck, Building2 } from "lucide-react";
import ThemeToggle from "../shell/ThemeToggle";
import { useAuth, isDriver } from "../lib/auth";
import { ApiError } from "../lib/api";

function nextTargetFromSearch(search: string): string | null {
  const q = new URLSearchParams(search).get("next");
  if (!q) return null;
  try { return decodeURIComponent(q) || null; } catch { return null; }
}

/**
 * Which app to sign in to. One login endpoint serves both; the choice decides
 * where the user lands and is checked against their role. Remembered on this
 * device so a driver's phone opens on the Driver portal next time.
 */
type Portal = "driver" | "office";
const PORTAL_KEY = "loginPortal";

const PORTALS: { key: Portal; label: string; hint: string; icon: ElementType }[] = [
  { key: "driver", label: "Driver portal", hint: "Loads, documents, pay", icon: Truck },
  { key: "office", label: "Office",        hint: "Dispatch and management",  icon: Building2 },
];

function initialPortal(next: string | null): Portal {
  if (next) return next.startsWith("/driver") ? "driver" : "office";
  try { return localStorage.getItem(PORTAL_KEY) === "driver" ? "driver" : "office"; } catch { return "office"; }
}

export default function Login() {
  const { login, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const next = nextTargetFromSearch(location.search);

  const [portal, setPortal] = useState<Portal>(() => initialPortal(next));
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const user = await login(email, password);
      const driver = isDriver(user);
      if (driver !== (portal === "driver")) {
        await logout();
        setError(driver
          ? "This is a driver account. Choose Driver portal to sign in."
          : "This account is not a driver account. Choose Office to sign in.");
        return;
      }
      try { localStorage.setItem(PORTAL_KEY, portal); } catch { /* private mode */ }
      const home = driver ? "/driver" : "/dashboard";
      const target = next && next.startsWith("/driver") === driver ? next : home;
      navigate(target, { replace: true });
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Something went wrong. Please try again.";
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  }

  const inputCls =
    "w-full bg-input-background border border-border rounded-md px-4 py-3 text-base max-md:text-[16px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring";
  const labelCls = "text-xs font-mono text-muted-foreground tracking-widest uppercase";

  return (
    <div
      className="relative flex items-center justify-center min-h-full w-full bg-background text-foreground p-4 sm:p-6"
      style={{ fontFamily: "var(--font-sans)" }}
    >
      <div className="absolute top-4 right-4 border border-border rounded bg-card">
        <ThemeToggle />
      </div>

      <div className="w-full max-w-md bg-card border border-border rounded-md p-6 sm:p-8 shadow-lg">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-11 h-11 rounded bg-primary flex items-center justify-center flex-shrink-0">
            <Truck size={20} className="text-primary-foreground" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-foreground tracking-tight leading-none">FLEET PRO</h1>
            <p className="text-xs font-mono text-muted-foreground mt-1">Sign in to your account</p>
          </div>
        </div>

        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <span className={labelCls}>Sign in to</span>
            <div role="radiogroup" aria-label="Sign in to" className="grid grid-cols-2 gap-2">
              {PORTALS.map(({ key, label, hint, icon: Icon }) => {
                const on = portal === key;
                return (
                  <button
                    key={key}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => { setPortal(key); setError(null); }}
                    className={`flex flex-col items-start gap-1.5 rounded-md border px-4 py-3.5 text-left transition-colors ${
                      on
                        ? "border-primary bg-primary/10 text-foreground"
                        : "border-border text-muted-foreground hover:border-primary/50 hover:text-foreground"
                    }`}
                  >
                    <span className="flex items-center gap-2 text-base font-semibold">
                      <Icon size={18} className={on ? "text-primary" : ""} />
                      {label}
                    </span>
                    <span className="text-xs font-mono text-muted-foreground leading-snug">{hint}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="email" className={labelCls}>Email</label>
            <input
              id="email"
              type="email"
              required
              autoComplete="email"
              autoFocus
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={inputCls}
              placeholder="you@company.com"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="password" className={labelCls}>Password</label>
            <input
              id="password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={inputCls}
              placeholder="••••••••"
            />
          </div>

          {error && (
            <div className="text-sm font-mono text-red-400 bg-red-500/10 border border-red-500/30 rounded px-3 py-2.5">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || !email || !password}
            className="w-full bg-primary text-primary-foreground font-semibold text-base rounded py-3 hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {submitting ? "Signing in…" : "Sign in"}
          </button>

          <p className="text-xs font-mono text-muted-foreground text-center pt-1">
            {portal === "driver" ? (
              "No login yet, or forgot your password? Ask your office for a link."
            ) : (
              <>No account yet?{" "}<Link to="/register" className="text-primary hover:underline">Create one</Link></>
            )}
          </p>
        </form>
      </div>
    </div>
  );
}
