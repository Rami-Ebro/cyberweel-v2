import { Prisma } from "@prisma/client";
import { writeAdminAudit } from "./admin-audit";
import { lockProject } from "./stage-invoice-link";
import { calculateRewardReversal, parseRefundAmount, rewardFinancialBalance } from "./refund-policy";

type Tx = Prisma.TransactionClient;
type Kind = "refund" | "recovery" | "correction";
type Input = Record<string, unknown>;
function required(value: unknown, max = 255) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) throw new Error("REFUND_INVALID_INPUT");
  return value.trim();
}
function reference(value: unknown) {
  // Normalize NFC, case and whitespace so a retried receipt cannot evade uniqueness.
  return required(value, 180).normalize("NFC").replace(/\s+/gu, " ").toUpperCase();
}
function executedDate(value: unknown) {
  const date = new Date(required(value, 40));
  if (!Number.isFinite(date.getTime()) || date.getTime() > Date.now() + 300_000) throw new Error("REFUND_INVALID_DATE");
  return date;
}
function currency(value: unknown) {
  const result = required(value, 3).toUpperCase();
  if (!/^[A-Z]{3}$/.test(result)) throw new Error("REFUND_INVALID_INPUT");
  return result;
}
const zero = new Prisma.Decimal(0);

async function verifiedInvoice(tx: Tx, invoiceId: string) {
  const invoice = await tx.clientInvoice.findUnique({
    where: { id: invoiceId },
    include: { stage: true, project: { select: { clientId: true, ambassadorRewardRate: true, referral: { select: { ambassadorId: true } } } } },
  });
  if (!invoice || invoice.type !== "STANDARD" || invoice.status !== "PAID" || !invoice.paidAt ||
      !invoice.stageId || !invoice.stage || invoice.stage.projectId !== invoice.projectId ||
      invoice.stage.paymentStatus !== "PAID" || !invoice.stage.paidAt || invoice.stage.currency !== invoice.currency ||
      !invoice.stage.amount.eq(invoice.amount)) throw new Error("REFUND_UNVERIFIED_INVOICE");
  const paymentEvents=await tx.adminAuditLog.findMany({where:{entityType:"CLIENT_INVOICE",entityId:invoice.id,action:"CLIENT_INVOICE_PAID"},select:{after:true}});
  if(paymentEvents.length!==1) throw new Error("REFUND_UNVERIFIED_INVOICE");
  const proof=paymentEvents[0].after as Prisma.JsonObject | null;
  if(!proof || proof.status!=="PAID" || proof.currency!==invoice.currency || proof.stageId!==invoice.stageId ||
     typeof proof.paidAt!=="string" || new Date(proof.paidAt).getTime()!==invoice.paidAt.getTime() ||
     typeof proof.amount!=="string" || !invoice.amount.eq(proof.amount) ||
     typeof proof.paymentMethod!=="string" || !proof.paymentMethod.trim() ||
     typeof proof.paymentReference!=="string" || !proof.paymentReference.trim()) throw new Error("REFUND_UNVERIFIED_INVOICE");
  // Old unlinked returns have no reversal semantics; never infer an outstanding balance.
  if (await tx.clientInvoice.count({where: {projectId:invoice.projectId,type:"RETURN",status:{not:"CANCELLED"}}}))
    throw new Error("REFUND_LEGACY_RETURN_REVIEW");
  return invoice;
}

async function claimReference(tx: Tx, ref: string) {
  const key="cw-adjustment-reference:"+ref;
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text AS locked`;
  if(await tx.invoiceRefund.count({where:{reference:ref}}) || await tx.commissionRecovery.count({where:{reference:ref}}) || await tx.refundCorrection.count({where:{reference:ref}}))
    throw new Error("REFUND_REQUEST_KEY_CONFLICT");
}
async function refundCapacity(tx: Tx, invoiceId: string, amount: Prisma.Decimal, available: Prisma.Decimal) {
  const reservations = await tx.invoiceRefund.aggregate({
    where: { originalInvoiceId: invoiceId, status: {in:["APPROVED","EXECUTED"]} },
    _sum: {amount:true},
  });
  const restored=await tx.refundCorrection.aggregate({where:{refund:{originalInvoiceId:invoiceId},status:"EXECUTED"},_sum:{amount:true}});
  if ((reservations._sum.amount ?? zero).sub(restored._sum.amount??zero).add(amount).gt(available)) throw new Error("REFUND_EXCEEDS_PAID");
}

async function cumulativeRefund(tx:Tx,invoiceId:string){
  const refunds=await tx.invoiceRefund.aggregate({where:{originalInvoiceId:invoiceId,status:"EXECUTED"},_sum:{amount:true}});
  const corrections=await tx.refundCorrection.aggregate({where:{refund:{originalInvoiceId:invoiceId},status:"EXECUTED"},_sum:{amount:true}});
  const net=(refunds._sum.amount??zero).sub(corrections._sum.amount??zero);
  if(net.lt(0)) throw new Error("REFUND_REWARD_MISMATCH");
  return net;
}
async function verifiedRecovery(tx: Tx, rewardId: string) {
  const reward = await tx.ambassadorReward.findUnique({where:{id:rewardId},
    include:{reversals:true,recoveries:true}});
  if (!reward || reward.status!=="PAID" || !reward.paidAt) throw new Error("REFUND_UNVERIFIED_REWARD");
  return { reward, balance:rewardFinancialBalance(reward) };
}

type Actor={userId:string;isOwner:boolean};
export async function mutateFinancialAdjustment(tx: Tx, kind: Kind, verb: string, input: Input, actor: Actor) {
  const create = verb === "create";
  if (!["create","approve","execute","cancel"].includes(verb)) throw new Error("REFUND_INVALID_ACTION");
  if (verb === "approve" && !actor.isOwner) throw new Error("REFUND_OWNER_APPROVAL_REQUIRED");
  if (kind==="refund") {
    const id = create ? null : required(input.id,160);
    const parent = create ? required(input.originalInvoiceId,160) :
      (await tx.invoiceRefund.findUnique({where:{id:id!},select:{originalInvoiceId:true}}))?.originalInvoiceId;
    if (!parent) throw new Error("REFUND_NOT_FOUND");
    const source=await tx.clientInvoice.findUnique({where:{id:parent},select:{projectId:true}});
    if (!source) throw new Error("REFUND_NOT_FOUND");
    await lockProject(tx,source.projectId);
    const invoice=await verifiedInvoice(tx,parent);
    if (create) {
      const requestKey=required(input.requestKey,160), amount=parseRefundAmount(input.amount), code=currency(input.currency), reason=required(input.reason,1000);
      const existing=await tx.invoiceRefund.findUnique({where:{requestKey}});
      if (existing) {
        if(existing.originalInvoiceId!==parent || !existing.amount.eq(amount) || existing.currency!==code || existing.reason!==reason) throw new Error("REFUND_REQUEST_KEY_CONFLICT");
        return existing;
      }
      if(code!==invoice.currency) throw new Error("REFUND_CURRENCY_MISMATCH");
      await refundCapacity(tx,parent,amount,invoice.amount);
      const created=await tx.invoiceRefund.create({data:{originalInvoiceId:parent,requestKey,amount,currency:code,reason,createdById:actor.userId}});
      await writeAdminAudit(tx,{actorId:actor.userId,action:"INVOICE_REFUND_DRAFT",category:"SENSITIVE",entityType:"INVOICE_REFUND",entityId:created.id,after:{invoiceId:parent,amount:amount.toFixed(2),currency:code,status:"DRAFT"}});
      return created;
    }
    const current=await tx.invoiceRefund.findUniqueOrThrow({where:{id:id!}});
    if(current.currency!==invoice.currency) throw new Error("REFUND_CURRENCY_MISMATCH");
    let saved;
    if(verb==="cancel"){
      if(current.status==="CANCELLED") return current;
      if(!["DRAFT","APPROVED"].includes(current.status)) throw new Error("REFUND_INVALID_STATE");
      saved=await tx.invoiceRefund.update({where:{id:id!},data:{status:"CANCELLED",cancelledAt:new Date(),cancelledById:actor.userId,cancellationReason:required(input.reason,1000)}});
    } else if(verb==="approve"){
      if(current.status==="APPROVED") return current;
      if(current.status!=="DRAFT") throw new Error("REFUND_INVALID_STATE");
      await refundCapacity(tx,parent,current.amount,invoice.amount);
      saved=await tx.invoiceRefund.update({where:{id:id!},data:{status:"APPROVED",approvedAt:new Date(),approvedById:actor.userId}});
    } else {
      const ref=reference(input.reference), evidence=required(input.evidence,2000), date=executedDate(input.executedAt);
      if(current.status==="EXECUTED"){
        if (current.reference!==ref || current.evidence!==evidence || current.executedAt?.getTime()!==date.getTime()) throw new Error("REFUND_REQUEST_KEY_CONFLICT");
        return current;
      }
      if(current.status!=="APPROVED" || !current.approvedAt || date.getTime()<current.approvedAt.getTime() || date.getTime()<invoice.paidAt!.getTime()) throw new Error("REFUND_INVALID_STATE");
      await claimReference(tx,ref);
      const cumulative=(await cumulativeRefund(tx,parent)).add(current.amount);
      if(cumulative.gt(invoice.amount)) throw new Error("REFUND_EXCEEDS_PAID");
      const rewards=await tx.ambassadorReward.findMany({where:{projectStageId:invoice.stageId!},
        include:{reversals:true,recoveries:true}});
      const eligible=rewards.filter(row=>row.status!=="CANCELLED");
      if (eligible.length>1 || (invoice.project.referral?.ambassadorId && invoice.project.ambassadorRewardRate && eligible.length!==1))
        throw new Error("REFUND_REWARD_MISMATCH");
      for(const reward of eligible){
        if(reward.projectId!==invoice.projectId || reward.currency!==invoice.currency || !reward.baseAmount.eq(invoice.amount) ||
          (invoice.project.ambassadorRewardRate && !reward.rate.eq(invoice.project.ambassadorRewardRate)) ||
          (invoice.project.referral?.ambassadorId && reward.ambassadorId!==invoice.project.referral.ambassadorId))
          throw new Error("REFUND_REWARD_MISMATCH");
        const prior=reward.reversals.reduce((amount,row)=>amount.add(row.amount),zero);
        const result=calculateRewardReversal({original:reward.amount,base:reward.baseAmount,rate:reward.rate,cumulativeRefund:cumulative,priorReversal:prior});
        // Record even a zero-cent differential (proof of incremental rounding and request).
        await tx.commissionReversal.create({data:{refundId:current.id,rewardId:reward.id,rewardStatus:reward.status,
          amount:result.delta,currency:reward.currency,lockedRate:reward.rate,cumulativeRefund:cumulative,netReward:result.net}});
      }
      saved=await tx.invoiceRefund.update({where:{id:id!},data:{status:"EXECUTED",reference:ref,evidence,executedAt:date,executedById:actor.userId}});
      await tx.clientNotification.create({data:{clientId:invoice.project.clientId,title:"تم تسجيل مرتجع منفذ",body:`${invoice.number} — ${current.amount.toFixed(2)} ${current.currency}`, section:"invoices"}});
    }
    await writeAdminAudit(tx,{actorId:actor.userId,action:`INVOICE_REFUND_${saved.status}`,category:"SENSITIVE",entityType:"INVOICE_REFUND",entityId:saved.id,before:{status:current.status},after:{invoiceId:parent,status:saved.status,amount:saved.amount.toFixed(2),currency:saved.currency}});
    return saved;
  }
  if(kind==="correction"){
    const id=create?null:required(input.id,160);
    const parent=create?required(input.refundId,160):(await tx.refundCorrection.findUnique({where:{id:id!},select:{refundId:true}}))?.refundId;
    if(!parent) throw new Error("REFUND_NOT_FOUND");
    const source=await tx.invoiceRefund.findUnique({where:{id:parent},include:{originalInvoice:{select:{projectId:true}}}});
    if(!source) throw new Error("REFUND_NOT_FOUND");
    await lockProject(tx,source.originalInvoice.projectId);
    const refund=await tx.invoiceRefund.findUniqueOrThrow({where:{id:parent}});
    const invoice=await verifiedInvoice(tx,refund.originalInvoiceId);
    if(refund.status!=="EXECUTED"||!refund.executedAt||refund.currency!==invoice.currency) throw new Error("REFUND_INVALID_STATE");
    const reserved=await tx.refundCorrection.aggregate({where:{refundId:parent,status:{in:["APPROVED","EXECUTED"]}},_sum:{amount:true}});
    if(create){
      const requestKey=required(input.requestKey,160), amount=parseRefundAmount(input.amount), code=currency(input.currency), reason=required(input.reason,1000);
      const existing=await tx.refundCorrection.findUnique({where:{requestKey}});
      if(existing){
        if(existing.refundId!==parent||!existing.amount.eq(amount)||existing.currency!==code||existing.reason!==reason)throw new Error("REFUND_REQUEST_KEY_CONFLICT");
        return existing;
      }
      if(code!==refund.currency) throw new Error("REFUND_CURRENCY_MISMATCH");
      if((reserved._sum.amount??zero).add(amount).gt(refund.amount)) throw new Error("REFUND_CORRECTION_EXCEEDS_REFUND");
      const row=await tx.refundCorrection.create({data:{refundId:parent,requestKey,amount,currency:code,reason,createdById:actor.userId}});
      await writeAdminAudit(tx,{actorId:actor.userId,action:"REFUND_CORRECTION_DRAFT",category:"SENSITIVE",entityType:"REFUND_CORRECTION",entityId:row.id,after:{refundId:parent,status:row.status,amount:row.amount.toFixed(2),currency:row.currency}});
      return row;
    }
    const current=await tx.refundCorrection.findUniqueOrThrow({where:{id:id!}});
    if(current.currency!==refund.currency)throw new Error("REFUND_CURRENCY_MISMATCH");
    let saved;
    if(verb==="cancel"){
      if(current.status==="CANCELLED")return current;
      if(!["DRAFT","APPROVED"].includes(current.status))throw new Error("REFUND_INVALID_STATE");
      saved=await tx.refundCorrection.update({where:{id:id!},data:{status:"CANCELLED",cancelledAt:new Date(),cancelledById:actor.userId,cancellationReason:required(input.reason,1000)}});
    }else if(verb==="approve"){
      if(current.status==="APPROVED")return current;
      if(current.status!=="DRAFT")throw new Error("REFUND_INVALID_STATE");
      if((reserved._sum.amount??zero).add(current.amount).gt(refund.amount))throw new Error("REFUND_CORRECTION_EXCEEDS_REFUND");
      saved=await tx.refundCorrection.update({where:{id:id!},data:{status:"APPROVED",approvedAt:new Date(),approvedById:actor.userId}});
    }else{
      const ref=reference(input.reference),evidence=required(input.evidence,2000),date=executedDate(input.executedAt);
      if(current.status==="EXECUTED"){
        if(current.reference!==ref||current.evidence!==evidence||current.executedAt?.getTime()!==date.getTime())throw new Error("REFUND_REQUEST_KEY_CONFLICT");
        return current;
      }
      if(current.status!=="APPROVED"||!current.approvedAt||date.getTime()<current.approvedAt.getTime()||date.getTime()<refund.executedAt.getTime())throw new Error("REFUND_INVALID_STATE");
      await claimReference(tx,ref);
      const executed=await tx.refundCorrection.aggregate({where:{refundId:parent,status:"EXECUTED"},_sum:{amount:true}});
      if((executed._sum.amount??zero).add(current.amount).gt(refund.amount))throw new Error("REFUND_CORRECTION_EXCEEDS_REFUND");
      const cumulative=(await cumulativeRefund(tx,invoice.id)).sub(current.amount);
      if(cumulative.lt(0))throw new Error("REFUND_CORRECTION_EXCEEDS_REFUND");
      const originalReversals=await tx.commissionReversal.findMany({where:{refundId:parent,correctionId:null},include:{reward:{include:{reversals:true,recoveries:true}}}});
      for(const row of originalReversals){
        const reward=row.reward;
        if(reward.projectId!==invoice.projectId||reward.projectStageId!==invoice.stageId||reward.currency!==invoice.currency||!reward.baseAmount.eq(invoice.amount)||reward.status==="CANCELLED")throw new Error("REFUND_REWARD_MISMATCH");
        const prior=reward.reversals.reduce((sum,item)=>sum.add(item.amount),zero);
        const result=calculateRewardReversal({original:reward.amount,base:reward.baseAmount,rate:reward.rate,cumulativeRefund:cumulative,priorReversal:prior,correction:true});
        await tx.commissionReversal.create({data:{refundId:parent,correctionId:current.id,rewardId:reward.id,rewardStatus:reward.status,amount:result.delta,currency:reward.currency,lockedRate:reward.rate,cumulativeRefund:cumulative,netReward:result.net}});
      }
      saved=await tx.refundCorrection.update({where:{id:id!},data:{status:"EXECUTED",reference:ref,evidence,executedAt:date,executedById:actor.userId}});
      await tx.clientNotification.create({data:{clientId:invoice.project.clientId,title:"تم تسجيل تصحيح مرتجع منفذ",body:`${invoice.number} — ${current.amount.toFixed(2)} ${current.currency}`,section:"invoices"}});
    }
    await writeAdminAudit(tx,{actorId:actor.userId,action:`REFUND_CORRECTION_${saved.status}`,category:"SENSITIVE",entityType:"REFUND_CORRECTION",entityId:saved.id,before:{status:current.status},after:{refundId:parent,status:saved.status,amount:saved.amount.toFixed(2),currency:saved.currency}});
    return saved;
  }
  const id=create?null:required(input.id,160);
  const parent=create?required(input.rewardId,160):(await tx.commissionRecovery.findUnique({where:{id:id!},select:{rewardId:true}}))?.rewardId;
  if(!parent) throw new Error("REFUND_NOT_FOUND");
  const source=await tx.ambassadorReward.findUnique({where:{id:parent},select:{projectId:true}});
  if(!source) throw new Error("REFUND_NOT_FOUND");
  await lockProject(tx,source.projectId);
  const {reward,balance}=await verifiedRecovery(tx,parent);
  const reserved=reward.recoveries.filter(row=>row.status==="APPROVED").reduce((sum,row)=>sum.add(row.amount),zero);
  if(create){
    const requestKey=required(input.requestKey,160), amount=parseRefundAmount(input.amount), code=currency(input.currency), reason=required(input.reason,1000);
    const existing=await tx.commissionRecovery.findUnique({where:{requestKey}});
    if(existing){
      if(existing.rewardId!==parent || !existing.amount.eq(amount)||existing.currency!==code||existing.reason!==reason) throw new Error("REFUND_REQUEST_KEY_CONFLICT");
      return existing;
    }
    if(code!==reward.currency) throw new Error("REFUND_CURRENCY_MISMATCH");
    if(reserved.add(amount).gt(balance.recoveryDue)) throw new Error("REFUND_RECOVERY_EXCEEDS_DUE");
    const row=await tx.commissionRecovery.create({data:{rewardId:parent,requestKey,amount,currency:code,reason,createdById:actor.userId}});
    await writeAdminAudit(tx,{actorId:actor.userId,action:"COMMISSION_RECOVERY_DRAFT",category:"SENSITIVE",entityType:"COMMISSION_RECOVERY",entityId:row.id,after:{rewardId:parent,status:row.status,amount:row.amount.toFixed(2),currency:row.currency}});
    return row;
  }
  const current=await tx.commissionRecovery.findUniqueOrThrow({where:{id:id!}});
  if(current.currency!==reward.currency) throw new Error("REFUND_CURRENCY_MISMATCH");
  let saved;
  if(verb==="cancel"){
    if(current.status==="CANCELLED") return current;
    if(!["DRAFT","APPROVED"].includes(current.status)) throw new Error("REFUND_INVALID_STATE");
    saved=await tx.commissionRecovery.update({where:{id:id!},data:{status:"CANCELLED",cancelledAt:new Date(),cancelledById:actor.userId,cancellationReason:required(input.reason,1000)}});
  }else if(verb==="approve"){
    if(current.status==="APPROVED") return current;
    if(current.status!=="DRAFT") throw new Error("REFUND_INVALID_STATE");
    if(reserved.add(current.amount).gt(balance.recoveryDue)) throw new Error("REFUND_RECOVERY_EXCEEDS_DUE");
    saved=await tx.commissionRecovery.update({where:{id:id!},data:{status:"APPROVED",approvedAt:new Date(),approvedById:actor.userId}});
  }else{
    const ref=reference(input.reference), evidence=required(input.evidence,2000), date=executedDate(input.executedAt);
    if(current.status==="EXECUTED"){
      if(current.reference!==ref || current.evidence!==evidence || current.executedAt?.getTime()!==date.getTime()) throw new Error("REFUND_REQUEST_KEY_CONFLICT");
      return current;
    }
    if(current.status!=="APPROVED" || !current.approvedAt || date.getTime()<current.approvedAt.getTime() || current.amount.gt(balance.recoveryDue) || date.getTime()<reward.paidAt!.getTime()) throw new Error("REFUND_INVALID_STATE");
    await claimReference(tx,ref);
    saved=await tx.commissionRecovery.update({where:{id:id!},data:{status:"EXECUTED",reference:ref,evidence,executedAt:date,executedById:actor.userId}});
  }
  await writeAdminAudit(tx,{actorId:actor.userId,action:`COMMISSION_RECOVERY_${saved.status}`,category:"SENSITIVE",entityType:"COMMISSION_RECOVERY",entityId:saved.id,before:{status:current.status},after:{rewardId:parent,status:saved.status,amount:saved.amount.toFixed(2),currency:saved.currency}});
  return saved;
}
