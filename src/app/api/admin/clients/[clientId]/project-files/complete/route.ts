import { adminPermissionError } from "@/lib/admin-permission-message";
import { NextRequest, NextResponse } from "next/server";
import { canAdmin } from "@/lib/admin-permissions";
import { db } from "@/lib/db";
import { hasTrustedOrigin } from "@/lib/request-security";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ clientId: string }> };

const MAX_FILE_SIZE = 25 * 1024 * 1024;
const ALLOWED_KINDS = new Set(["PROJECT_ATTACHMENT", "DELIVERABLE", "WORKING", "REFERENCE", "CONTRACT", "OTHER"]);

function cleanFilename(value: string) {
  return value.replace(/[\r\n"]/g, "").trim().slice(0, 180) || "project-file";
}

function fileKind(value: unknown) {
  return typeof value === "string" && ALLOWED_KINDS.has(value) ? value : "PROJECT_ATTACHMENT";
}

function isVercelBlobUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname.endsWith(".blob.vercel-storage.com");
  } catch {
    return false;
  }
}

export async function POST(request: NextRequest, context: RouteContext) {
  if (!hasTrustedOrigin(request)) return NextResponse.json(adminPermissionError(request, "origin", "INVALID_ORIGIN"), { status: 403 });
  if (!(await canAdmin(request, "clients")) || !(await canAdmin(request, "files"))) {
    return NextResponse.json(adminPermissionError(request, "forbidden", "FORBIDDEN"), { status: 403 });
  }

  const { clientId } = await context.params;
  const body = await request.json().catch(() => null);
  const projectId = typeof body?.projectId === "string" ? body.projectId : "";
  const originalName = typeof body?.originalName === "string" ? cleanFilename(body.originalName) : "";
  const displayName = typeof body?.displayName === "string" ? cleanFilename(body.displayName) : originalName;
  const kind = fileKind(body?.kind);
  const url = typeof body?.url === "string" ? body.url : "";
  const size = Number(body?.size);

  if (!projectId || !originalName || !isVercelBlobUrl(url) || !Number.isFinite(size) || size <= 0 || size > MAX_FILE_SIZE) {
    return NextResponse.json({ error: "بيانات الملف غير صالحة" }, { status: 400 });
  }

  const project = await db.clientProject.findFirst({
    where: { id: projectId, clientId },
    select: { id: true },
  });
  if (!project) return NextResponse.json({ error: "المشروع غير موجود" }, { status: 404 });

  const existing = await db.clientFile.findFirst({
    where: { projectId, url },
    select: { id: true, name: true },
  });
  if (existing) return NextResponse.json({ file: existing });

  const file = await db.clientFile.create({
    data: {
      projectId,
      name: displayName,
      url,
      kind,
      size: Math.round(size),
      storageProvider: "VERCEL_BLOB",
    },
  });

  if (kind !== "PROJECT_ATTACHMENT") {
    await db.clientNotification.create({
      data: {
        clientId,
        title: "ملف أو تسليم جديد",
        body: displayName,
        section: "files",
      },
    });
  }

  return NextResponse.json({ file }, { status: 201 });
}
