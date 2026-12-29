import { useEffect, useState, type ComponentProps } from "react";
import { Link } from "react-router";
import { Ban, Check, MailX, Pencil } from "lucide-react";
import { ActionsMenu, Btn, StatusPill } from "../../lib/ui";
import {
  apiListDriverAccounts, apiInviteDriver, apiSetDriverEmail, apiEnableDriverAccount, apiDisableDriverAccount,
  ApiError, type DriverAccessItem,
} from "../../lib/api";
import { useIntegrationStatus } from "../../lib/useIntegrationStatus";
import { useAuth } from "../../lib/auth";
import { can } from "../../lib/permissions";
import { validateEmail } from "../../lib/validators";

const inputCls = "w-56 bg-muted border border-border rounded px-2.5 py-1.5 text-xs font-mono text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary/50";

const driverName = (d: DriverAccessItem) =>
  [d.first_name, d.last_name].filter(Boolean).join(" ") || `Driver #${d.id}`;

function accessState(d: DriverAccessItem): { label: string; color: string } {
  if (!d.account) return { label: "Not invited", color: "#6b7e96" };
  if (d.account.status === 0) return { label: "Disabled", color: "#ef4444" };
  return d.account.has_password ? { label: "Active", color: "#10b981" } : { label: "Invited", color: "#f59e0b" };
}

/**
 * Who can use the Driver Portal. The driver chooses their password from an
 * emailed link; the office only invites, and switches access off or on.
 */
export default function DriverAccess() {
  const { user } = useAuth();
  const canInvite  = can(user, "users.invite");
  const canDisable = can(user, "users.disable");

  const { status: integrations } = useIntegrationStatus();
  const noMail = integrations !== null && !integrations.sendgrid;

  const [items,  setItems]  = useState<DriverAccessItem[] | null>(null);
  const [error,  setError]  = useState(false);
  const [search, setSearch] = useState("");
  /** Emails being typed, by driver id. Always open for drivers who have none. */
  const [emails, setEmails] = useState<Record<number, string>>({});
  const [busyId, setBusyId] = useState<number | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; msg: string } | null>(null);

  async function load() {
    setError(false);
    try {
      setItems(await apiListDriverAccounts());
    } catch {
      setError(true);
    }
  }

  useEffect(() => { void load(); }, []);

  async function run(d: DriverAccessItem, action: () => Promise<{ ok: boolean; msg: string }>) {
    setBusyId(d.id);
    setNotice(null);
    try {
      setNotice(await action());
      closeEmail(d);
      await load();
    } catch (e) {
      setNotice({ ok: false, msg: e instanceof ApiError ? e.message : "Something went wrong. Please try again." });
    } finally {
      setBusyId(null);
    }
  }

  const invite = (d: DriverAccessItem) => run(d, async () => {
    const res = await apiInviteDriver(d.id, emails[d.id]?.trim());
    return res.emailed
      ? { ok: true, msg: `Invite sent to ${res.email}` }
      : { ok: false, msg: `The invite email could not be sent. ${res.email_error ?? ""}` };
  });

  const saveEmail = (d: DriverAccessItem) => run(d, async () => {
    await apiSetDriverEmail(d.id, emails[d.id].trim());
    return { ok: true, msg: !d.account ? `Email saved for ${driverName(d)}`
      : d.account.has_password ? `Email changed. ${driverName(d)} now signs in with it, using the same password.`
      : "Email changed. The old invite no longer works, so send a new one." };
  });

  function removeEmail(d: DriverAccessItem) {
    if (!window.confirm(`Remove the email of ${driverName(d)}?${d.account ? " Their Driver Portal login will be removed too." : ""}`)) return;
    return run(d, async () => { await apiSetDriverEmail(d.id, ""); return { ok: true, msg: `Email removed for ${driverName(d)}` }; });
  }

  function closeEmail(d: DriverAccessItem) {
    setEmails(({ [d.id]: _, ...rest }) => rest);
  }

  function toggle(d: DriverAccessItem) {
    if (d.account?.status === 0) {
      return run(d, async () => { await apiEnableDriverAccount(d.id); return { ok: true, msg: `Driver Portal enabled for ${driverName(d)}` }; });
    }
    if (!window.confirm(`Disable the Driver Portal for ${driverName(d)}? They will not be able to sign in.`)) return;
    return run(d, async () => { await apiDisableDriverAccount(d.id); return { ok: true, msg: `Driver Portal disabled for ${driverName(d)}` }; });
  }

  const q = search.trim().toLowerCase();
  const filtered = (items ?? []).filter(d => `${driverName(d)} ${d.email ?? ""}`.toLowerCase().includes(q));

  return (
    <>
      {noMail && canInvite && (
        <div className="px-4 py-2.5 rounded-lg text-xs font-mono bg-amber-500/10 border border-amber-500/25 text-amber-400">
          Invites go out from your own SendGrid account. <Link to="/settings/integrations" className="underline">Connect it under Integrations</Link> to send them.
        </div>
      )}
      {notice && (
        <div className={`px-4 py-2.5 rounded-lg text-xs font-mono ${notice.ok ? "bg-emerald-500/10 border border-emerald-500/25 text-emerald-400" : "bg-red-500/10 border border-red-500/25 text-red-400"}`}>
          {notice.msg}
        </div>
      )}

      <div className="bg-card border border-border rounded-md overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-border">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-foreground">Driver Portal</span>
            <span className="text-xs font-mono text-muted-foreground bg-muted px-1.5 py-0.5 rounded">{filtered.length}</span>
          </div>
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search drivers"
            aria-label="Search drivers"
            className={inputCls}
          />
        </div>

        {error ? (
          <div className="flex flex-col items-center justify-center py-16 gap-3">
            <p className="text-xs font-mono text-red-400">Failed to load drivers.</p>
            <Btn variant="outline" onClick={() => void load()}>Retry</Btn>
          </div>
        ) : !items ? (
          <div className="flex items-center justify-center py-16 text-xs font-mono text-muted-foreground">Loading…</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px]">
              <thead>
                <tr className="border-b border-border bg-muted/40">
                  {["Driver", "Email", "Status", "", ""].map((h, i) => (
                    <th key={i} className="text-left px-3 py-2.5 text-xs font-mono text-muted-foreground tracking-wider whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.map(d => {
                  const state = accessState(d);
                  const disabled = d.account?.status === 0;
                  const email = d.email || d.account?.email;
                  const typed = emails[d.id]?.trim() ?? "";
                  const validTyped = typed !== "" && typed !== email && !validateEmail(typed);
                  const changing = !!email && emails[d.id] !== undefined;
                  const actions: ComponentProps<typeof ActionsMenu>["items"] = [];
                  if (canInvite && email) {
                    actions.push({ label: "Change email", onClick: () => setEmails(p => ({ ...p, [d.id]: email })), icon: Pencil, disabled: busyId !== null });
                    actions.push({ label: "Remove email", onClick: () => void removeEmail(d), icon: MailX, variant: "danger", disabled: busyId !== null });
                  }
                  if (canDisable && d.account) {
                    actions.push({
                      label: disabled ? "Enable Driver Portal" : "Disable Driver Portal",
                      onClick: () => void toggle(d),
                      icon: disabled ? Check : Ban,
                      variant: disabled ? "default" : "danger",
                      disabled: busyId !== null,
                    });
                  }
                  return (
                    <tr key={d.id} className="border-b border-border/50">
                      <td className="px-3 py-2.5 text-xs font-medium text-foreground whitespace-nowrap">{driverName(d)}</td>
                      <td className="px-3 py-2.5 text-xs font-mono text-muted-foreground">
                        {email && !changing ? email : canInvite ? (
                          <div className="flex items-center gap-2">
                            <input
                              type="email"
                              value={emails[d.id] ?? ""}
                              onChange={e => setEmails(p => ({ ...p, [d.id]: e.target.value }))}
                              onKeyDown={e => { if (e.key === "Enter" && validTyped && busyId === null) void saveEmail(d); }}
                              placeholder="Add an email"
                              aria-label={`Email for ${driverName(d)}`}
                              className={inputCls}
                            />
                            <Btn variant="outline" onClick={() => void saveEmail(d)} disabled={busyId !== null || !validTyped}>Save</Btn>
                            {changing && <Btn onClick={() => closeEmail(d)} disabled={busyId !== null}>Cancel</Btn>}
                          </div>
                        ) : "—"}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap"><StatusPill label={state.label} color={state.color} /></td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        {canInvite && !disabled && !changing && (
                          <Btn variant={d.account ? "outline" : "primary"} onClick={() => void invite(d)} disabled={busyId !== null || noMail || !(email || validTyped)}>
                            {busyId === d.id ? "Working…" : !email ? "Save and invite" : !d.account ? "Invite to Driver Portal" : d.account.has_password ? "Send new password link" : "Resend invite"}
                          </Btn>
                        )}
                      </td>
                      <td className="px-3 py-2.5 w-10">
                        {actions.length > 0 && <ActionsMenu items={actions} />}
                      </td>
                    </tr>
                  );
                })}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-3 py-10 text-center text-xs font-mono text-muted-foreground">No drivers found</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
