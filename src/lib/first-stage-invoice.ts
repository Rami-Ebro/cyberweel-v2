import type { Prisma } from "@prisma/client";
import { requireCommercialAgreement } from "@/lib/commercial-agreement";

function normalizeDigits(value: string) {
  return value
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)));
}

function stageAmount(line: string, currency: string) {
  const normalized = normalizeDigits(line).trim();
  const match = normalized.match(/^(\$\s*)?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?:\s*(\$|[A-Z]{3}|دولارات?|يورو|ليرة))?$/i);
  if (!match) return null;
  const unit = match[3]?.toUpperCase();
  if (match[1] && (currency !== "USD" || unit)) return null;
  if (unit) {
    const valid = unit === currency ||
      (currency === "USD" && ["$", "دولار", "دولارات"].includes(unit)) ||
      (currency === "EUR" && unit === "يورو") ||
      (["SYP", "TRY"].includes(currency) && unit === "ليرة");
    if (!valid) return null;
  }
  const amount = Number(match[2].replace(/,/g, ""));
  return Number.isFinite(amount) && amount > 0 && amount <= 9_999_999_999.99 ? amount : null;
}

/** Both creation endpoints require one explicitly priced stage per line. */
export function projectCreationStages(stagesValue: unknown, financialPlanValue: unknown, currency: string) {
  const names = typeof stagesValue === "string" && stagesValue.trim()
    ? stagesValue.trim().split(/\r?\n/).map((line) => line.trim())
    : [];
  const amounts = typeof financialPlanValue === "string" && financialPlanValue.trim()
    ? financialPlanValue.trim().split(/\r?\n/).map((line) => stageAmount(line, currency))
    : [];
  if (!names.length) return { stages: [], error: "أضف مرحلة واحدة على الأقل للمشروع." };
  if (names.length > 30 || names.some((name) => !name) || names.length !== amounts.length || amounts.some((amount) => amount === null)) {
    return { stages: [], error: "كل مرحلة تحتاج مبلغًا موجبًا صحيحًا بعملة المشروع. راجع أسماء المراحل ومبالغها (30 مرحلة كحد أقصى)." };
  }
  return {
    stages: names.map((name, index) => ({ name: name.slice(0, 160), amount: amounts[index] as number, currency })),
    error: null as string | null,
  };
}

type CreatedProject = { id: string; clientId: string; title: string; createdAt: Date };
type FirstStage = { id: string; name: string; amount: number; currency: string };

/** Call once inside the transaction that creates a NEW project and its stages. */
export async function createFirstStageInvoice(
  tx: Pick<Prisma.TransactionClient, "invoiceSequence" | "clientInvoice" | "clientNotification" | "$queryRaw">,
  project: CreatedProject,
  stage: FirstStage,
) {
  await requireCommercialAgreement(tx, project.id);
  const issuedAt = new Date();
  const year = issuedAt.getUTCFullYear();
  const sequence = await tx.invoiceSequence.upsert({
    where: { year },
    create: { year, lastNumber: 1 },
    update: { lastNumber: { increment: 1 } },
  });
  const number = `CW-${year}-${String(sequence.lastNumber).padStart(4, "0")}`;
  await tx.clientInvoice.create({
    data: {
      projectId: project.id,
      stageId: stage.id,
      number,
      type: "STANDARD",
      amount: stage.amount,
      currency: stage.currency,
      status: "DUE",
      dueAt: issuedAt,
    },
  });
  await tx.clientNotification.create({
    data: {
      clientId: project.clientId,
      title: "مطالبة دفع للمرحلة الأولى",
      body: `${project.title} — ${stage.name} — ${stage.amount} ${stage.currency} — ${number}`,
      section: "invoices",
    },
  });
  return number;
}
