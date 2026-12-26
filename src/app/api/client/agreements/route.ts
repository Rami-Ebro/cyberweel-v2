import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { PARTNER_SESSION_COOKIE, readPartnerSession } from "@/lib/partner-auth";
import { hasTrustedOrigin, invalidOriginResponse } from "@/lib/request-security";
import { commercialAgreementState } from "@/lib/commercial-agreement";
import { lockProject } from "@/lib/stage-invoice-link";
import { createFirstStageInvoice } from "@/lib/first-stage-invoice";

export async function POST(request: NextRequest) {
  if (!hasTrustedOrigin(request)) return invalidOriginResponse();
  const session=await readPartnerSession(request.cookies.get(PARTNER_SESSION_COOKIE)?.value);
  if (!session) return NextResponse.json({error:"غير مصرح"},{status:403});
  const body=await request.json().catch(()=>null);
  if (body?.accept!==true || typeof body?.projectId!=="string" || typeof body?.version!=="string" || !/^[a-f0-9]{32}$/.test(body.version))
    return NextResponse.json({error:"تأكيد الاتفاق وإصداره مطلوبان"},{status:400});
  try {
    return await db.$transaction(async tx=>{
      await lockProject(tx,body.projectId);
      const project=await tx.clientProject.findFirst({where:{id:body.projectId,clientId:session.userId,client:{isActive:true,OR:[{role:"CLIENT"},{clientEnabled:true}]}},include:{projectStages:{orderBy:[{position:"asc"},{createdAt:"asc"},{id:"asc"}]}}});
      if (!project) return NextResponse.json({error:"غير مصرح"},{status:403});
      const state=await commercialAgreementState(tx,project.id);
      if (!state?.ready || state.version!==body.version)
        return NextResponse.json({error:"الاتفاق غير مكتمل أو تغير إصداره؛ أعد تحميله قبل القبول",code:"AGREEMENT_CHANGED"},{status:409});
      if (state.acceptedAt) return NextResponse.json({acceptedAt:state.acceptedAt,version:state.version});
      const acceptance=await tx.commercialAgreementAcceptance.create({data:{projectId:project.id,actorId:session.userId,version:state.version,snapshot:state.snapshot,evidence:"AUTHENTICATED_CLIENT_EXPLICIT_ACCEPTANCE_V1"}});
      const first=project.projectStages[0];
      const existingInvoices=await tx.clientInvoice.count({where:{projectId:project.id}});
      const firstInvoiceNumber=first && !existingInvoices && project.status==="PLANNING" && first.status==="NOT_STARTED" && first.paymentStatus==="PENDING"
        ? await createFirstStageInvoice(tx,project,{...first,amount:Number(first.amount)}) : null;
      return NextResponse.json({acceptedAt:acceptance.acceptedAt,version:acceptance.version,firstInvoiceNumber});
    });
  } catch (error) {
    console.error("[client-agreements] Acceptance failed",error);
    return NextResponse.json({error:"تعذر توثيق قبول الاتفاق"},{status:409});
  }
}
