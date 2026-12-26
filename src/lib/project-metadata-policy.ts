/** Legacy project summaries are not a second execution/finance ledger. */
type ProjectMetadata = {
  currency: string;
  financialPlan: string | null;
  stages: string | null;
  status: string;
  progress: number;
};

export function projectMetadataPolicy(
  existing: ProjectMetadata,
  body: Record<string, unknown>,
  statusField: "status" | "projectStatus",
  hasStructuredStages: boolean,
): { error: string | null; archivalStatus?: "ON_HOLD" | "CANCELLED" } {
  if (body.currency != null && (typeof body.currency !== "string" || body.currency.trim().toUpperCase() !== existing.currency)) {
    return { error: "عملة المشروع مقفلة بعد الإنشاء." };
  }
  for (const key of ["financialPlan", "stages"] as const) {
    if (!(key in body)) continue;
    const value = body[key];
    if ((value !== null && typeof value !== "string") || (typeof value === "string" ? value.trim() : "") !== (existing[key] || "").trim()) {
      return { error: "المراحل والخطة المالية تُعدَّل من خطة التنفيذ فقط." };
    }
  }
  if (body.progress != null && ((typeof body.progress !== "number" && typeof body.progress !== "string") || String(body.progress).trim() === "" || Number(body.progress) !== existing.progress)) {
    return { error: "نسبة الإنجاز تُحسب من مراحل التنفيذ ولا تُعدَّل يدويًا." };
  }
  const status = body[statusField];
  if (status != null && status !== existing.status) {
    // An old project without structured stages may be placed on hold or
    // archived, without changing historical settlement data.
    if (!hasStructuredStages && !["COMPLETED", "CANCELLED"].includes(existing.status) && (status === "ON_HOLD" || status === "CANCELLED")) {
      return { error: null, archivalStatus: status };
    }
    return { error: "غيّر الحالة التشغيلية أو أغلق المشروع من خطة التنفيذ فقط." };
  }
  return { error: null };
}
