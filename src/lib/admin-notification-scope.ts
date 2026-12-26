import type { Prisma } from "@prisma/client";

type NotificationAccess = { isOwner: boolean; permissions: string[] };

// Keep kind and destination paired. A new or legacy unrecognised kind is owner-only
// until it has been explicitly assigned to the permission that can open its details.
const moduleScopes: Record<string, Prisma.AdminNotificationWhereInput[]> = {
  partners: [
    {
      kind: { in: ["PARTNER_APPLICATION", "PARTNER_ACCEPTED", "PARTNER_REJECTED"] },
      href: "/admin/partners?section=partners",
    },
  ],
  ambassadors: [
    {
      kind: { in: ["AMBASSADOR_APPLICATION", "AMBASSADOR_ACCEPTED", "AMBASSADOR_REJECTED"] },
      href: "/admin/ambassadors",
    },
  ],
  referrals: [
    { kind: "PUBLIC_REQUEST_CREATED", href: "/admin/requests" },
    {
      kind: { in: ["REFERRAL_CREATED", "AMBASSADOR_DIRECT_REFERRAL"] },
      href: "/admin/referrals",
    },
    { kind: "AI_CHAT_LEAD", href: "/admin/referrals?source=AI_CHAT" },
  ],
  projects: [
    { kind: "PARTNER_STAGE_REVIEW", href: "/admin/partners?section=projects" },
  ],
  messages: [
    { kind: "CLIENT_MESSAGE", href: { startsWith: "/admin/clients/", endsWith: "?manage=messages" } },
  ],
  clients: [
    {
      kind: "CLIENT_SUBMISSION",
      href: { startsWith: "/admin/clients/", endsWith: "?manage=files" },
    },
  ],
};

export function adminNotificationScope(access: NotificationAccess): Prisma.AdminNotificationWhereInput | null {
  if (access.isOwner) return {};
  const scopes = Object.entries(moduleScopes)
    .filter(([permission]) => access.permissions.includes(permission)
      && (permission !== "clients" || access.permissions.includes("files"))
      && (permission !== "messages" || access.permissions.includes("clients")))
    .flatMap(([, conditions]) => conditions);
  return scopes.length ? { OR: scopes } : null;
}

export function unreadAdminNotifications(
  scope: Prisma.AdminNotificationWhereInput,
  userId: string,
): Prisma.AdminNotificationWhereInput {
  return {
    AND: [scope, { readAt: null, reads: { none: { userId } } }],
  };
}
