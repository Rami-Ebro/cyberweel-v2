import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function messageRequestId(value: unknown) {
  if (value === undefined || value === null) return randomUUID();
  return typeof value === "string" && uuid.test(value) ? value : null;
}
export async function writeClientMessage(input: { id: string; clientId: string; projectId: string | null; subject: string | null; body: string; fromAdmin: boolean }) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"cw-client-message:" + input.id}, 0))::text`;
    const existing = await tx.clientMessage.findUnique({ where: { id: input.id } });
    if (existing) {
      if (existing.clientId !== input.clientId || existing.projectId !== input.projectId || existing.subject !== input.subject || existing.body !== input.body || existing.fromAdmin !== input.fromAdmin) return null;
      return { message: existing, idempotent: true };
    }
    const message = await tx.clientMessage.create({ data: input });
    if (input.fromAdmin) await tx.clientNotification.create({
      data: { clientId: input.clientId, title: input.subject || "رسالة جديدة من فريق CyberWeel", body: input.body.slice(0, 180), section: "messages" },
    });
    else await tx.adminNotification.create({
      data: { title: "رسالة جديدة من عميل", body: null, href: `/admin/clients/${input.clientId}?manage=messages`, kind: "CLIENT_MESSAGE" },
    });
    return { message, idempotent: false };
  });
}
