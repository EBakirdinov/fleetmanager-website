/**
 * How each role reads: its label and colour.
 *
 * Which roles may be handed out, the default, and which only a holder may
 * grant are the API's (`/api/data`: assignableRoles, defaultRole,
 * holderGrantedRoles). ROLE_SUPER_ADMIN is deliberately absent: it is internal
 * and the API refuses to assign it.
 *
 * ROLE_MAP is ordered most privileged first; primaryRole() relies on that.
 */

export interface RoleDef {
  label: string;
  color: string;
}

export const ROLE_MAP: Record<string, RoleDef> = {
  // The spec renamed the two senior roles without changing what they do, so
  // the role *codes* are untouched and only these labels moved. Mirrors
  // App\Security\Permission\RolePresets::LABELS.
  ROLE_OWNER:      { label: "Administrator",      color: "#f59e0b" },
  ROLE_MANAGER:    { label: "Operations Manager", color: "#0ea5e9" },
  ROLE_DISPATCHER: { label: "Dispatcher",         color: "#14b8a6" },
  // Portal/mobile only — never assigned from here until the driver portal
  // exists, but rendered so an existing row reads correctly.
  ROLE_DRIVER:     { label: "Driver",             color: "#a855f7" },
  // Legacy — carried over from the original product. Still rendered so existing
  // rows read correctly, but no longer offered when assigning a role.
  ROLE_PARTNER:    { label: "Partner",    color: "#10b981" },
  ROLE_USER:       { label: "User",       color: "#8b5cf6" },
};

/**
 * A role still held by existing rows but no longer offered (ROLE_USER,
 * ROLE_PARTNER). `assignable` is `/api/data`'s assignableRoles.
 */
export function isLegacyRole(role: string, assignable: string[]): boolean {
  // ROLE_DRIVER is not assignable either, but it is forthcoming rather than
  // retired, so it must not be labelled as legacy.
  if (role === "ROLE_DRIVER") return false;
  return role in ROLE_MAP && !assignable.includes(role);
}

/**
 * Who may open the Workers page and manage workers.
 *
 * @deprecated Access is a permission now, not a role list — use
 * `isHidden(user, MODULES.users)` or `can(user, "users.invite")` from
 * lib/permissions. Kept only because Workers.tsx still uses it to decide which
 * roles a given admin may hand out, which is genuinely about role rank.
 */
export const WORKER_ADMIN_ROLES = ["ROLE_OWNER", "ROLE_MANAGER"];

/** The most privileged role a user holds, or null if they hold none we know. */
export function primaryRole(roles: string[] | null | undefined): string | null {
  if (!roles || roles.length === 0) return null;
  return Object.keys(ROLE_MAP).find(r => roles.includes(r)) ?? null;
}

export function roleLabel(roles: string[] | null | undefined): string {
  const role = primaryRole(roles);
  return role ? ROLE_MAP[role].label : "Member";
}
