export type AdminDashboardSection = "overview" | "partners" | "projects" | "account";

type ShellPermission = { isOwner: boolean; permissions: readonly string[] };
const scopes = ["overview", "partners", "projects"] as const;

/** Resolve navigation from the server-authenticated layout. API permissions
 * are still verified on each request; this is navigation, not authorization. */
export function resolveAdminDashboardSection(requested: string | null, current: AdminDashboardSection, access: ShellPermission): AdminDashboardSection {
  const allowed: AdminDashboardSection[] = scopes.filter((key) => access.isOwner || access.permissions.includes(key));
  if (requested === "account") return "account";
  if (requested && allowed.includes(requested as AdminDashboardSection)) return requested as AdminDashboardSection;
  if (allowed.includes(current)) return current;
  return allowed[0] || "account";
}
