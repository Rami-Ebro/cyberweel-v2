import { PARTNER_SESSION_COOKIE, readAdminSession } from "@/lib/partner-auth";
import { NextRequest } from "next/server";

export const ADMIN_PERMISSIONS = [
  "overview",
  "partners",
  "ambassadors",
  "rewards",
  "referrals",
  "projects",
  "clients",
  "files",
  "invoices",
  "messages",
  "smart_links",
  "team",
  "audit_log",
  "settings",
] as const;

export type AdminPermission = (typeof ADMIN_PERMISSIONS)[number];

export async function currentAdminAccount(request: NextRequest) {
  const session = await readAdminSession(request.cookies.get(PARTNER_SESSION_COOKIE)?.value);
  if (!session) return null;
  return {
    ...session,
    permissions: session.isOwner ? ([...ADMIN_PERMISSIONS] as string[]) : session.permissions,
  };
}

export async function currentAdminAccess(request: NextRequest) {
  const account = await currentAdminAccount(request);
  if (!account) return null;
  return { userId: account.userId, isOwner: account.isOwner, permissions: account.permissions };
}

export async function canAdmin(request: NextRequest, permission: AdminPermission) {
  const access = await currentAdminAccess(request);
  return Boolean(access && (access.isOwner || access.permissions.includes(permission)));
}
