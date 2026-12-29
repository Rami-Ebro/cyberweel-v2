import { adminPermissionError } from "@/lib/admin-permission-message";
import { NextRequest, NextResponse } from "next/server";
import { currentAdminAccess } from "@/lib/admin-permissions";
import { db } from "@/lib/db";
import { hasTrustedOrigin } from "@/lib/request-security";
import { mutateFinancialAdjustment } from "@/lib/financial-adjustments";

export async function GET(request: NextRequest) {
  const access = await currentAdminAccess(request);
  const refunds = access?.isOwner || access?.permissions.includes("invoices");
  const recoveries = access?.isOwner || access?.permissions.includes("rewards");
  if (!refunds && !recoveries) return NextResponse.json(adminPermissionError(request, "forbidden", "FORBIDDEN"), { status: 403});
  return NextResponse.json({
    refunds: refunds ? await db.invoiceRefund.findMany({orderBy:{createdAt:"desc"},include:{originalInvoice:{select:{number:true,projectId:true}},corrections:{select:{amount:true,status:true}}}}) : [],
    corrections: refunds ? await db.refundCorrection.findMany({orderBy:{createdAt:"desc"},include:{refund:{select:{originalInvoice:{select:{number:true}}}}}}) : [],
    recoveries: recoveries ? await db.commissionRecovery.findMany({orderBy:{createdAt:"desc"},include:{reward:{select:{project:{select:{title:true}},projectStage:{select:{name:true}}}}}}) : [],
    isOwner: access!.isOwner,
  });
}

export async function POST(request: NextRequest) {
  if (!hasTrustedOrigin(request)) return NextResponse.json(adminPermissionError(request, "origin", "INVALID_ORIGIN"), { status: 403 });
  const access=await currentAdminAccess(request);
  const input=await request.json().catch(()=>null);
  if(!input || typeof input!=="object" || !["refund","recovery","correction"].includes(input.kind) || !["create","approve","execute","cancel"].includes(input.verb)) return NextResponse.json({error:"بيانات العملية غير صالحة"},{status:400});
  const permission=input.kind==="recovery"?"rewards":"invoices";
  if(!access || (!access.isOwner && !access.permissions.includes(permission)) || (input.verb==="approve"&&!access.isOwner)) return NextResponse.json(adminPermissionError(request, "forbidden", "FORBIDDEN"), { status: 403});
  try {
    const row=await db.$transaction(tx=>mutateFinancialAdjustment(tx,input.kind,input.verb,input,access));
    return NextResponse.json({adjustment:row});
  } catch(error) {
    const codes:Record<string,string>={
      REFUND_INVALID_AMOUNT:"المبلغ غير صالح",
      REFUND_INVALID_INPUT:"بيانات العملية غير صالحة",
      REFUND_INVALID_DATE:"تاريخ التنفيذ غير صالح",
      REFUND_UNVERIFIED_INVOICE:"يجب ربط المرتجع بفاتورة مرحلة مدفوعة وموثقة",
      REFUND_LEGACY_RETURN_REVIEW:"توجد مرتجعات تاريخية تحتاج مراجعة مستقلة",
      REFUND_EXCEEDS_PAID:"مجموع المرتجعات يتجاوز المبلغ المدفوع",
      REFUND_REWARD_MISMATCH:"تعارض المكافأة مع الفاتورة الأصلية؛ يلزم التدقيق",
      REFUND_CURRENCY_MISMATCH:"العملة لا تطابق العملة الأصلية",
      REFUND_REQUEST_KEY_CONFLICT:"مرجع الطلب مكرر ببيانات مختلفة",
      REFUND_CORRECTION_EXCEEDS_REFUND:"التصحيح يتجاوز المرتجع المنفذ الأصلي",
      REFUND_RECOVERY_EXCEEDS_DUE:"المبلغ يتجاوز فرق العمولة الواجب مراجعته",
      REFUND_INVALID_STATE:"حالة العملية لا تسمح بهذا الإجراء",
    };
    const code=error instanceof Error?error.message:"";
    return NextResponse.json({error:codes[code]||"تعذر حفظ العملية؛ تحقق من الحالة والمرجع الفريد"},{status:409});
  }
}
