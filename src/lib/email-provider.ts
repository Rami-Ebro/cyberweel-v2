export type MailProviderResult = { status: "ACCEPTED" | "FAILED" | "RETRY" | "UNKNOWN"; providerId?: string; errorCode?: string };
export const MAX_MAIL_ATTEMPTS = 4;
export function retryAt(attempt: number, now = Date.now()) {
  return attempt >= MAX_MAIL_ATTEMPTS ? null : new Date(now + [60_000, 300_000, 1_800_000][Math.max(0, attempt - 1)]);
}
export async function sendProviderMail(payload: object, apiKey: string | undefined, key: string, transport: typeof fetch = fetch): Promise<MailProviderResult> {
  if (!apiKey) return { status: "RETRY", errorCode: "EMAIL_NOT_CONFIGURED" };
  try {
    const response = await transport("https://api.resend.com/emails", {
      method: "POST", redirect: "error",
      signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": key },
      body: JSON.stringify(payload),
    });
    if (response.status === 429) return { status: "RETRY", errorCode: "RATE_LIMITED" };
    // A timeout, server-side failure, conflict, redirect or malformed success never proves non-acceptance.
    if (response.status === 408 || response.status === 409 || response.status >= 500 || response.status < 400 && !response.ok) return { status: "UNKNOWN", errorCode: "PROVIDER_UNCERTAIN" };
    if (!response.ok) return { status: "FAILED", errorCode: "PROVIDER_REJECTED" };
    const body = await response.json().catch(() => null);
    if (typeof body?.id !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(body.id)) return { status: "UNKNOWN", errorCode: "MISSING_PROVIDER_ID" };
    return { status: "ACCEPTED", providerId: body.id };
  } catch { return { status: "UNKNOWN", errorCode: "TRANSPORT_UNCERTAIN" }; }
}
export function providerEvidence(event: unknown) {
  switch (event) {
    case "delivered": return "DELIVERED";
    case "bounced": return "BOUNCED";
    case "complained": return "COMPLAINED";
    case "suppressed": return "SUPPRESSED";
    case "failed": return "FAILED_DELIVERY";
    case "delivery_delayed": return "DELAYED";
    case "sent": case "queued": case "opened": case "clicked": return "ACCEPTED";
    default: return null;
  }
}
