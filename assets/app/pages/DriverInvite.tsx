import { useEffect, useState, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { Truck } from "lucide-react";
import { useAuth } from "../lib/auth";
import { ApiError, apiAcceptDriverInvite, apiDriverInvite } from "../lib/api";

const inputCls =
  "w-full bg-input-background border border-border rounded-md px-4 py-3 text-base max-md:text-[16px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring";
const labelCls = "text-xs font-mono text-muted-foreground tracking-widest uppercase";

/** Where the emailed Driver Portal invite lands: the driver chooses a password and is signed in. */
export default function DriverInvite() {
  const token = useSearchParams()[0].get("token") ?? "";
  const { refresh } = useAuth();
  const navigate = useNavigate();
  const [invite,   setInvite]   = useState<{ email: string; first_name?: string | null } | null>(null);
  const [password, setPassword] = useState("");
  const [busy,     setBusy]     = useState(false);
  const [error,    setError]    = useState<string | null>(null);

  useEffect(() => {
    apiDriverInvite(token).then(setInvite)
      .catch(e => setError(e instanceof ApiError ? e.message : "No connection. Open the link again."));
  }, [token]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiAcceptDriverInvite(token, password);
      try { localStorage.setItem("loginPortal", "driver"); } catch { /* private mode */ }
      await refresh();
      navigate("/driver", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
      setBusy(false);
    }
  }

  return (
    <div className="flex items-center justify-center min-h-full w-full bg-background text-foreground p-4 sm:p-6" style={{ fontFamily: "var(--font-sans)" }}>
      <div className="w-full max-w-md bg-card border border-border rounded-md p-6 sm:p-8 shadow-lg">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-11 h-11 rounded bg-primary flex items-center justify-center flex-shrink-0">
            <Truck size={20} className="text-primary-foreground" />
          </div>
          <div>
            <h1 className="text-lg font-bold tracking-tight leading-none">Driver Portal</h1>
            <p className="text-xs font-mono text-muted-foreground mt-1">Set your password</p>
          </div>
        </div>

        {invite && (
          <form onSubmit={onSubmit} className="space-y-4">
            <p className="text-sm">{invite.first_name ? `Hi ${invite.first_name}. ` : ""}You will sign in with <strong className="break-words">{invite.email}</strong>.</p>
            {/* Lets the phone save the new password under the right login. */}
            <input type="email" autoComplete="username" value={invite.email} readOnly hidden />
            <div className="space-y-1.5">
              <label htmlFor="password" className={labelCls}>New password</label>
              <input id="password" type="password" required minLength={8} autoComplete="new-password" autoFocus value={password}
                onChange={e => setPassword(e.target.value)} className={inputCls} />
              <p className="text-xs text-muted-foreground">At least 8 characters</p>
            </div>
            <button type="submit" disabled={busy || password.length < 8}
              className="w-full bg-primary text-primary-foreground font-semibold text-base rounded py-3 hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
              {busy ? "Saving…" : "Save and open the portal"}
            </button>
          </form>
        )}
        {error
          ? <p className="mt-4 text-sm font-mono text-red-400 bg-red-500/10 border border-red-500/30 rounded px-3 py-2.5">{error}</p>
          : !invite && <p className="text-sm text-muted-foreground">Loading…</p>}
      </div>
    </div>
  );
}
