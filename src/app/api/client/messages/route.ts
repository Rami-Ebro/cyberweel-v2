import { db } from "@/lib/db";
import { PARTNER_SESSION_COOKIE, readPartnerSession } from "@/lib/partner-auth";
import { NextRequest, NextResponse } from "next/server";
import { hasTrustedOrigin, invalidOriginResponse } from "@/lib/request-security";
import { messageRequestId, writeClientMessage } from "@/lib/client-message-delivery";
import { clientAccessWhere } from "@/lib/user-identity";

async function currentClient(request: NextRequest) {
  const session = await readPartnerSession(request.cookies.get(PARTNER_SESSION_COOKIE)?.value);
  if (!session) return null;
  return db.user.findFirst({
    where: clientAccessWhere(session.userId),
    select: { id: true },
  });
}

export async function POST(request: NextRequest) {
  if (!hasTrustedOrigin(request)) return invalidOriginResponse();
  const client = await currentClient(request);
  if (!client) return NextResponse.json({ error: "غير مصرح" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const messageBody = typeof body?.body === "string" ? body.body.trim() : "";
  const subject = typeof body?.subject === "string" ? body.subject.trim() : "";
  const projectId = typeof body?.projectId === "string" ? body.projectId : "";
  const id = messageRequestId(body?.requestId);
  if (!id || subject.length > 180) return NextResponse.json({ error: "INVALID" }, { status: 400 });

  if (messageBody.length < 2 || messageBody.length > 5000) {
    return NextResponse.json({ error: "اكتب رسالة بين حرفين و5000 حرف" }, { status: 400 });
  }

  if (projectId) {
    const project = await db.clientProject.findFirst({
      where: { id: projectId, clientId: client.id },
      select: { id: true },
    });
    if (!project) return NextResponse.json({ error: "المشروع المحدد غير متاح" }, { status: 400 });
  }

  try {
    const result = await writeClientMessage({ id, clientId: client.id, projectId: projectId || null, subject: subject || null, body: messageBody, fromAdmin: false });
    if (!result) return NextResponse.json({ error: "تعذر إرسال الرسالة", code: "REQUEST_CONFLICT" }, { status: 409 });
    return NextResponse.json(result, { status: result.idempotent ? 200 : 201 });
  } catch {
    return NextResponse.json({ error: "تعذر إرسال الرسالة" }, { status: 503 });
  }
}
