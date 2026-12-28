import { partnerPhoneDigits } from "@/lib/partner-contact";
import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

export const PARTNER_SESSION_COOKIE = "cyberweel_partner_session";
const REMEMBERED_SESSION_MAX_AGE = 60 * 60 * 24 * 30;
const BROWSER_SESSION_MAX_AGE = 60 * 60 * 12;

function secret() {
  const value = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!value || value.length < 32) {
    throw new Error("AUTH_SECRET or NEXTAUTH_SECRET must be at least 32 characters");
  }
  return value;
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, expectedHex] = stored.split(":");
  if (!salt || !expectedHex) return false;
  const actual = scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, "hex");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

// Keep a server-side credential binding, not the password hash or raw bearer token.
function passwordBinding(passwordHash: string | null) {
  return createHmac("sha256", secret()).update("auth-session-password-v1\0").update(passwordHash ?? "").digest("hex");
}

function isSessionToken(token: string | null | undefined): token is string {
  // Old signed tokens cannot be revoked; deliberately require a fresh login.
  return typeof token === "string" && /^[0-9a-f]{64}$/.test(token);
}

export async function createPartnerSession(userId: string, remember: boolean, verifiedPasswordHash: string | null): Promise<string | null> {
  const { db } = await import("@/lib/db");
  const maxAge = remember ? REMEMBERED_SESSION_MAX_AGE : BROWSER_SESSION_MAX_AGE;
  const token = randomBytes(32).toString("hex");
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { role: true, isActive: true, passwordHash: true, adminProfile: { select: { isActive: true } }, partner: { select: { status: true } }, ambassador: { select: { status: true } } },
    });
    if (!user?.isActive || user.passwordHash !== verifiedPasswordHash || user.adminProfile?.isActive === false ||
        (user.role === "PARTNER" && user.partner?.status !== "ACTIVE") ||
        (user.role === "AMBASSADOR" && user.ambassador?.status !== "ACTIVE")) return null;
    const expiresAt = new Date(Date.now() + maxAge * 1000);
    await tx.authSession.create({
      data: { tokenHash: fingerprint(token), userId, passwordBinding: passwordBinding(verifiedPasswordHash), expiresAt },
    });
    // Bound stale cleanup to the user's rows; never revoke another valid device.
    await tx.authSession.deleteMany({ where: { userId, expiresAt: { lte: new Date() } } });
    return token;
  });
}

export async function readPartnerSession(token?: string | null): Promise<{ userId: string } | null> {
  if (!isSessionToken(token)) return null;
  const { db } = await import("@/lib/db");
  const session = await db.authSession.findUnique({
    where: { tokenHash: fingerprint(token) },
    select: { userId: true, passwordBinding: true, expiresAt: true, user: { select: { role: true, isActive: true, passwordHash: true, adminProfile: { select: { isActive: true } }, partner: { select: { status: true } }, ambassador: { select: { status: true } } } } },
  });
  if (!session || session.expiresAt <= new Date() || !session.user.isActive || session.user.adminProfile?.isActive === false ||
      (session.user.role === "PARTNER" && session.user.partner?.status !== "ACTIVE") ||
      (session.user.role === "AMBASSADOR" && session.user.ambassador?.status !== "ACTIVE")) return null;
  const actual = Buffer.from(session.passwordBinding);
  const expected = Buffer.from(passwordBinding(session.user.passwordHash));
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  return { userId: session.userId };
}

/**
 * Admin requests use one statement to validate and read the current account
 * and its permissions. This is deliberately not a cross-request cache: every
 * invocation rechecks the token, password binding, role, expiry and activation.
 */
export async function readAdminSession(token?: string | null) {
  if (!isSessionToken(token)) return null;
  const { db } = await import("@/lib/db");
  const [session] = await db.$queryRaw<Array<{
    userId: string;
    passwordBinding: string;
    expiresAt: Date;
    passwordHash: string | null;
    name: string | null;
    email: string;
    phone: string | null;
    createdAt: Date;
    profileOwner: boolean | null;
    profilePermissions: string[] | null;
  }>>`
    SELECT s."userId", s."passwordBinding", s."expiresAt",
           u."passwordHash", u."name", u."email", u."phone", u."createdAt",
           a."isOwner" AS "profileOwner", a."permissions" AS "profilePermissions"
    FROM "AuthSession" s
    JOIN "User" u ON u."id" = s."userId"
    LEFT JOIN "AdminProfile" a ON a."userId" = u."id"
    WHERE s."tokenHash" = ${fingerprint(token)}
      AND u."role" = 'ADMIN' AND u."isActive" = true
      AND (a."id" IS NULL OR a."isActive" = true)
  `;
  if (!session || session.expiresAt <= new Date()) return null;
  const actual = Buffer.from(session.passwordBinding);
  const expected = Buffer.from(passwordBinding(session.passwordHash));
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  // The credential material never leaves this helper.
  return {
    userId: session.userId,
    name: session.name,
    email: session.email,
    phone: session.phone,
    createdAt: session.createdAt,
    isOwner: session.profileOwner === true,
    permissions: session.profilePermissions ?? [],
  };
}

export async function revokePartnerSession(token?: string | null): Promise<void> {
  if (!isSessionToken(token)) return;
  const { db } = await import("@/lib/db");
  await db.authSession.deleteMany({ where: { tokenHash: fingerprint(token) } });
}

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function normalizePhone(value: string): string {
  const trimmed = partnerPhoneDigits(value);
  const hasPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/g, "");
  return digits ? `${hasPlus ? "+" : ""}${digits}` : "";
}

export function phoneIdentityCandidates(value: string): string[] {
  const normalized = normalizePhone(value);
  if (!normalized) return [];

  const digits = normalized.replace(/\D/g, "");
  const candidates = new Set<string>([normalized]);
  if (normalized.startsWith("+")) {
    candidates.add(digits);
    candidates.add(`00${digits}`);
  } else if (digits.startsWith("00") && digits.length > 2) {
    const internationalDigits = digits.slice(2);
    candidates.add(internationalDigits);
    candidates.add(`+${internationalDigits}`);
  } else if (!digits.startsWith("0")) {
    candidates.add(`+${digits}`);
    candidates.add(`00${digits}`);
  }

  // Historical profiles may contain Arabic-script digits. Match their exact
  // digit-script equivalents without rewriting stored account data.
  for (const candidate of [...candidates]) {
    candidates.add(candidate.replace(/\d/g, digit => String.fromCharCode(0x660 + Number(digit))));
    candidates.add(candidate.replace(/\d/g, digit => String.fromCharCode(0x6f0 + Number(digit))));
  }
  return [...candidates];
}

export function safeRedirectPath(value: unknown, fallback = "/partner/dashboard"): string {
  return typeof value === "string" && value.startsWith("/") && !value.startsWith("//") ? value : fallback;
}

export function partnerSessionCookieOptions(remember = false) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    priority: "high" as const,
    ...(remember ? { maxAge: REMEMBERED_SESSION_MAX_AGE } : {}),
  };
}

export function fingerprint(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
