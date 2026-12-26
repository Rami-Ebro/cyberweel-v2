import { createHash, randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { lockReferralIdentity, findDuplicateReferral } from "@/lib/referral-identity-lock";
import { phoneIdentityCandidates } from "@/lib/partner-auth";
import { parseAmbassadorReferralCode, parsePartnerReferralCode } from "@/lib/partner-referral";
import { LEGACY_PARTNER_REFERRAL_COOKIE, REFERRAL_CODE_COOKIE } from "@/lib/referral-tracking";
import { validatePhone } from "@/lib/partner-contact";
import { NextRequest, NextResponse } from "next/server";
import {
  consumeRateLimit,
  hasTrustedOrigin,
  invalidOriginResponse,
  rateLimitResponse,
} from "@/lib/request-security";
import { validateUploadedFile } from "@/lib/upload-security";

export const runtime = "nodejs";

const MAX_FILES = 3;
const MAX_TOTAL_BYTES = 4 * 1024 * 1024;
const MAX_REQUEST_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = new Set([
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "image/png",
  "image/jpeg",
  "image/webp",
]);

const MIME_BY_EXTENSION: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

type ContactField = {
  name?: string;
  label?: string;
  value?: string;
};

function clean(value: unknown, max = 4000) {
  return String(value ?? "").trim().slice(0, max);
}

function normalizedMime(file: File) {
  if (ALLOWED_TYPES.has(file.type)) return file.type;
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  return MIME_BY_EXTENSION[extension] || "";
}

export async function POST(request: NextRequest) {
  try {
    if (!hasTrustedOrigin(request)) return invalidOriginResponse();

    const contentLength = Number(request.headers.get("content-length"));
    if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
      return NextResponse.json(
        { ok: false, error: "FILES_TOO_LARGE" },
        { status: 413 },
      );
    }

    const rateLimit = await consumeRateLimit(request, {
      action: "contact-form",
      limit: 5,
      windowMs: 60 * 60 * 1000,
    });
    if (!rateLimit.allowed) {
      return rateLimitResponse(
        rateLimit,
        "تم إرسال عدة طلبات. حاول مجددًا بعد قليل.",
      );
    }

    const formData = await request.formData();

    // Honeypot: bots commonly fill hidden fields.
    if (clean(formData.get("website"), 200)) {
      return NextResponse.json({ ok: false, error: "INVALID_REQUEST" }, { status: 400 });
    }

    const subject = clean(formData.get("subject"), 180) || "New CyberWeel enquiry";
    const rawFields = clean(formData.get("fields"), 30000);

    let parsedFields: ContactField[] = [];
    try {
      const parsed = JSON.parse(rawFields);
      if (Array.isArray(parsed) && parsed.length <= 20 && parsed.every((item) => item && typeof item === "object" && typeof item.name === "string" && typeof item.label === "string" && typeof item.value === "string")) parsedFields = parsed;
    } catch {
      return NextResponse.json(
        { ok: false, error: "INVALID_FIELDS" },
        { status: 400 },
      );
    }

    for (const field of parsedFields.slice(0, 20)) {
      if (field && typeof field.name === "string" && field.name.trim() === "phone") {
        const parsedPhone = validatePhone(field.value);
        if (!parsedPhone.ok) return NextResponse.json({ ok: false, error: "INVALID_PHONE" }, { status: 400 });
        field.value = parsedPhone.phone || "";
      }
    }
    const fields = parsedFields
      .slice(0, 20)
      .map((field) => ({
        name: clean(field.name, 80),
        label: clean(field.label, 120),
        value: clean(field.value, 5000),
      }))
      .filter((field) => field.label && field.value);

    if (fields.length === 0) {
      return NextResponse.json(
        { ok: false, error: "EMPTY_MESSAGE" },
        { status: 400 },
      );
    }

    const submittedFiles = formData
      .getAll("attachments")
      .filter((entry): entry is File => entry instanceof File && entry.size > 0);

    if (submittedFiles.length > MAX_FILES) {
      return NextResponse.json(
        { ok: false, error: "TOO_MANY_FILES" },
        { status: 413 },
      );
    }
    const files = submittedFiles;

    const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
    if (totalBytes > MAX_TOTAL_BYTES) {
      return NextResponse.json(
        { ok: false, error: "FILES_TOO_LARGE" },
        { status: 413 },
      );
    }

    const unsupportedFile = files.find((file) => !normalizedMime(file));
    if (unsupportedFile) {
      return NextResponse.json(
        { ok: false, error: "UNSUPPORTED_FILE_TYPE" },
        { status: 415 },
      );
    }

    const attachments: Array<{
      filename: string;
      content: string;
      content_type: string;
    }> = [];
    for (const file of files) {
      const contentType = normalizedMime(file);
      const buffer = Buffer.from(await file.arrayBuffer());
      if (!validateUploadedFile(file.name, contentType, buffer)) {
        return NextResponse.json(
          { ok: false, error: "UNSUPPORTED_FILE_TYPE" },
          { status: 415 },
        );
      }
      attachments.push({
        filename: sanitizeFilename(file.name),
        content: buffer.toString("base64"),
        content_type: contentType,
      });
    }

    const trackReferral = formData.get("kind") === "challenge";
    const rawKey = formData.get("requestId");
    if (rawKey !== null && (typeof rawKey !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(rawKey))) {
      return NextResponse.json({ ok: false, error: "INVALID_REQUEST" }, { status: 400 });
    }
    const requestId = rawKey || randomUUID();
    const value = (name: string) => fields.find((field) => field.name === name)?.value || "";
    const name = value("name"), email = value("email").toLowerCase(), phone = value("phone"), company = value("organization");
    const notes = fields.filter((field) => !["name", "email", "phone", "organization"].includes(field.name)).map((field) => `${field.label}: ${field.value}`).join("\n\n");
    if (!name || name.length > 120 || !email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || company.length > 160 || !notes || (trackReferral && notes.length > 5000)) {
      return NextResponse.json({ ok: false, error: "INVALID_FIELDS" }, { status: 400 });
    }
    const referralCode = clean(formData.get("referralCode"), 81);
    const code = referralCode || request.cookies.get(REFERRAL_CODE_COOKIE)?.value?.trim() || "";
    const legacyPartnerId = request.cookies.get(LEGACY_PARTNER_REFERRAL_COOKIE)?.value;
    if (trackReferral && code.length > 80) return NextResponse.json({ ok: false, error: "INVALID_REFERRAL_CODE" }, { status: 400 });
    const kind = trackReferral ? "CHALLENGE" : "CONTACT";
    const payloadHash = createHash("sha256").update(JSON.stringify({ kind, subject, fields, attachments, ...(trackReferral ? { code, legacyPartnerId } : {}) })).digest("hex");
    // Persist a complete request and its attributed referral, with one admin
    // notification, before any provider call. Database failure is not success.
    let saved;
    try {
      saved = await db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"cw-public-request:" + requestId}, 0))::text`;
        const old = await tx.publicRequest.findUnique({ where: { id: requestId }, select: { id: true, payloadHash: true, deliveryStatus: true, referralId: true } });
        if (old) return old.payloadHash === payloadHash ? { request: old, fresh: false } : { error: "REQUEST_CONFLICT", status: 409 };
        // A reload or lost acknowledgement can generate a new request key.
        // Serialize identical payloads and coalesce only recent exact matches,
        // never unrelated messages from the same contact.
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"cw-public-payload:" + payloadHash}, 0))::text`;
        const duplicate = await tx.publicRequest.findFirst({ where: { payloadHash, createdAt: { gte: new Date(Date.now() - 10 * 60 * 1000) } }, orderBy: { createdAt: "desc" }, select: { id: true, deliveryStatus: true, referralId: true } });
        if (duplicate) return { request: duplicate, fresh: false };
        let referralId: string | null = null;
        if (trackReferral) {
          await lockReferralIdentity(tx, email, phone);
          const existingClient = await tx.user.findFirst({
            where: { AND: [{ OR: [{ email }, ...(phone ? [{ phone: { in: phoneIdentityCandidates(phone) } }] : [])] }, { OR: [{ role: "CLIENT" }, { clientEnabled: true }] }] }, select: { id: true },
          });
          if (existingClient) return { error: "EXISTING_CLIENT", status: 409 };
          if (await findDuplicateReferral(tx, email, phone)) return { error: "DUPLICATE_REFERRAL_EMAIL", status: 409 };
          const ambassadorNumber = parseAmbassadorReferralCode(code);
          const partnerNumber = ambassadorNumber ? null : parsePartnerReferralCode(code);
          const ambassador = ambassadorNumber ? await tx.ambassador.findFirst({ where: { referralNumber: ambassadorNumber, status: "ACTIVE", user: { isActive: true } }, select: { id: true } }) : null;
          const partner = ambassadorNumber ? null : partnerNumber ? await tx.partner.findFirst({ where: { referralNumber: partnerNumber, status: "ACTIVE", user: { isActive: true } }, select: { id: true } }) : legacyPartnerId && !code ? await tx.partner.findFirst({ where: { id: legacyPartnerId, status: "ACTIVE", user: { isActive: true } }, select: { id: true } }) : null;
          if (code && !ambassador && !partner) return { error: "INVALID_REFERRAL_CODE", status: 400 };
          const referral = await tx.partnerReferral.create({
            data: { name, email, phone: phone || null, company: company || null, notes, sourcePath: "/share-challenge", source: ambassador ? "AMBASSADOR" : partner ? "PARTNER" : "DIRECT", ambassadorId: ambassador?.id || null, partnerId: partner?.id || null, contactMethod: phone ? "البريد الإلكتروني والهاتف" : "البريد الإلكتروني" },
            select: { id: true },
          });
          referralId = referral.id;
        }
        const savedRequest = await tx.publicRequest.create({ data: { id: requestId, payloadHash, kind, subject, fields, attachments, attachmentNames: attachments.map((file) => file.filename), referralId }, select: { id: true, deliveryStatus: true, referralId: true } });
        await tx.adminNotification.create({ data: { title: trackReferral ? "طلب مشروع جديد" : "طلب تواصل جديد", body: null, href: "/admin/requests", kind: "PUBLIC_REQUEST_CREATED" } });
        return { request: savedRequest, fresh: true };
      });
    } catch {
      console.error("Public request persistence failed");
      return NextResponse.json({ ok: false, error: "SAVE_FAILED" }, { status: 503 });
    }
    if (!saved.request) return NextResponse.json({ ok: false, error: saved.error }, { status: saved.status });
    const receipt = (deliveryStatus: string) => NextResponse.json({ ok: true, saved: true, requestId: saved.request!.id, referralId: saved.request!.referralId, deliveryStatus }, { status: saved.fresh ? 201 : 200 });
    if (!saved.fresh) return receipt(saved.request.deliveryStatus);

    const apiKey = process.env.RESEND_API_KEY;
    const recipient = process.env.CONTACT_TO_EMAIL || "hello@cyberweel.com";
    const from = process.env.CONTACT_FROM_EMAIL || "CyberWeel <onboarding@resend.dev>";
    const text = fields
      .map((field) => `${field.label}:\n${field.value}`)
      .join("\n\n");

    const html = fields
      .map(
        (field) =>
          `<p><strong>${escapeHtml(field.label)}</strong><br>${escapeHtml(field.value).replace(/\n/g, "<br>")}</p>`,
      )
      .join("");

    const replyTo = fields.find((field) => field.name === "email")?.value;

    let deliveryStatus = "FAILED";
    if (apiKey) {
      try {
        const response = await fetch("https://api.resend.com/emails", {
          method: "POST",
          signal: AbortSignal.timeout(5000),
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
            "Idempotency-Key": "public-request/" + requestId,
          },
          body: JSON.stringify({
            from, to: [recipient], subject, text, html,
            ...(replyTo ? { reply_to: replyTo } : {}),
            ...(attachments.length ? { attachments } : {}),
          }),
        });

        if (response.ok) deliveryStatus = "ACCEPTED";
      } catch {
        // The provider may have accepted the request before a timeout. Never
        // retry blindly; the durable request is available independently.
        deliveryStatus = "UNKNOWN";
      }
    }
    try {
      await db.publicRequest.update({ where: { id: requestId }, data: { deliveryStatus, providerAcceptedAt: deliveryStatus === "ACCEPTED" ? new Date() : null } });
    } catch {
      // The persisted PENDING status honestly indicates an unresolved delivery.
      return receipt("PENDING");
    }
    return receipt(deliveryStatus);
  } catch (error) {
    console.error("Contact form error", error instanceof Error ? error.name : "unknown");
    return NextResponse.json(
      { ok: false, error: "INVALID_REQUEST" },
      { status: 400 },
    );
  }
}

function sanitizeFilename(value: string) {
  return value.replace(/[^\p{L}\p{N}._ -]/gu, "_").slice(0, 120) || "attachment";
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
