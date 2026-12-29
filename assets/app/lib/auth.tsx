import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router";
import { apiLogin, apiLogout, apiMe, apiRegister, SESSION_REFUSED, type User } from "./api";
import { atLeast, can, hasPermissions, isHidden, type Level } from "./permissions";

/** "offline": the session could not be checked, which is not the same as signed out. */
type Status = "loading" | "authenticated" | "unauthenticated" | "offline";

interface AuthContextValue {
  user: User | null;
  status: Status;
  login: (email: string, password: string) => Promise<User>;
  register: (email: string, password: string, companyName: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [status, setStatus] = useState<Status>("loading");

  const refresh = useCallback(async () => {
    try {
      const me = await apiMe();
      setUser(me);
      setStatus(me ? "authenticated" : "unauthenticated");
    } catch {
      setStatus(cur => (cur === "authenticated" ? cur : "offline"));
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // A driver whose login was switched off mid-shift goes to the login page
  // instead of a portal where every screen fails.
  const driver = isDriver(user);
  useEffect(() => {
    if (!driver) return;
    window.addEventListener(SESSION_REFUSED, refresh);
    return () => window.removeEventListener(SESSION_REFUSED, refresh);
  }, [driver, refresh]);

  useEffect(() => {
    if (status !== "offline") return;
    const t = window.setInterval(refresh, 10000);
    window.addEventListener("online", refresh);
    return () => { window.clearInterval(t); window.removeEventListener("online", refresh); };
  }, [status, refresh]);

  const login = useCallback(async (email: string, password: string) => {
    const u = await apiLogin(email, password);
    setUser(u);
    setStatus("authenticated");
    return u;
  }, []);

  const register = useCallback(async (email: string, password: string, companyName: string) => {
    const u = await apiRegister(email, password, companyName);
    setUser(u);
    setStatus("authenticated");
  }, []);

  const logout = useCallback(async () => {
    try { await apiLogout(); } catch { /* still clear local state */ }
    setUser(null);
    setStatus("unauthenticated");
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ user, status, login, register, logout, refresh }),
    [user, status, login, register, logout, refresh],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}

/**
 * A Driver Portal login. Drivers only ever see /driver; everyone else only
 * the office app. The API enforces the same split (security.yaml).
 */
export function isDriver(user: User | null): boolean {
  return (user?.roles ?? []).includes("ROLE_DRIVER");
}

/** Where a signed-in user lands. */
export function homePath(user: User | null): string {
  return isDriver(user) ? "/driver" : "/dashboard";
}

/** True when the user holds any of `roles`. Super admins pass everything. */
export function hasRole(user: User | null, roles: string[]): boolean {
  const held = user?.roles ?? [];
  if (held.includes("ROLE_SUPER_ADMIN")) return true;
  return roles.some(r => held.includes(r));
}

/**
 * Gate a route on role. Wraps RequireAuth's job of waiting for the session to
 * resolve, then bounces to the dashboard rather than the login page — the user
 * is signed in, they just can't be here.
 */
export function RequireRole({ roles, children }: { roles: string[]; children: ReactNode }) {
  const { user, status } = useAuth();

  if (status === "loading") {
    return (
      <div className="flex items-center justify-center h-full w-full text-muted-foreground text-sm font-mono">
        Loading…
      </div>
    );
  }

  if (!hasRole(user, roles)) return <Navigate to="/dashboard" replace />;

  return <>{children}</>;
}

/**
 * Gate a route on a permission module, which is what the four access levels
 * actually describe. Prefer this over RequireRole for anything in the
 * permission catalog; RequireRole remains for the few genuinely role-shaped
 * checks (and for ROLE_SUPER_ADMIN).
 *
 * `level` defaults to requiring only that the module is not hidden, matching
 * the sidebar: if you can see the link you can open the page. Pass a level to
 * demand more. Prefer `action` for an editor route (e.g. action="create"):
 * a role preset with any action added or removed resolves to level "custom",
 * which ranks below "manage" even when the action the route needs is held —
 * that is what bounced Dispatchers off /loads/new. `action` checks the same
 * key the API's voter does.
 *
 * Bounces to the dashboard rather than the login page: the user is signed in,
 * they just cannot be here. The API refuses it independently; this only keeps
 * people from walking into a page that would fail.
 */
export function RequirePermission({
  module,
  level,
  action,
  children,
}: {
  module: string;
  level?: Level;
  /** An action key without the module prefix, e.g. "create" for loads.create. */
  action?: string;
  children: ReactNode;
}) {
  const { user, status } = useAuth();

  if (status === "loading") {
    return (
      <div className="flex items-center justify-center h-full w-full text-muted-foreground text-sm font-mono">
        Loading…
      </div>
    );
  }

  // Wait for the permission payload before deciding, so a slow session does
  // not bounce someone off a page they are allowed to open.
  if (!hasPermissions(user)) {
    return (
      <div className="flex items-center justify-center h-full w-full text-muted-foreground text-sm font-mono">
        Loading…
      </div>
    );
  }

  const allowed = action
    ? can(user, module, action)
    : level ? atLeast(user, module, level) : !isHidden(user, module);
  if (!allowed) return <Navigate to="/dashboard" replace />;

  return <>{children}</>;
}

/**
 * `portal` is the app the route belongs to. A signed-in user in the other
 * one is sent to their own home instead.
 */
export function RequireAuth({ portal = "office", children }: { portal?: "office" | "driver"; children: ReactNode }) {
  const { user, status, refresh } = useAuth();
  const location = useLocation();

  if (status === "loading") {
    return (
      <div className="flex items-center justify-center h-full w-full text-muted-foreground text-sm font-mono">
        Loading…
      </div>
    );
  }

  if (status === "offline") {
    return (
      <div className="flex flex-col items-center justify-center gap-3 h-full w-full p-6 text-center">
        <p className="text-lg font-semibold">No connection</p>
        <p className="text-base text-muted-foreground">You are still signed in. This page opens as soon as the connection is back.</p>
        <button type="button" onClick={() => void refresh()} className="rounded-md bg-primary text-primary-foreground font-semibold px-6 py-3">
          Try again
        </button>
      </div>
    );
  }

  if (status === "unauthenticated") {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }

  if ((portal === "driver") !== isDriver(user)) return <Navigate to={homePath(user)} replace />;

  return <>{children}</>;
}
