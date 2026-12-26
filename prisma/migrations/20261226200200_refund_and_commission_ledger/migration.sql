-- Additive only: preserve original invoices/rewards, rates and evidence.
CREATE TYPE "FinancialAdjustmentStatus" AS ENUM ('DRAFT','APPROVED','EXECUTED','CANCELLED');
ALTER TABLE "AmbassadorReward" ADD COLUMN "settlementAmount" DECIMAL(12,2);
ALTER TABLE "AmbassadorReward" ADD CONSTRAINT "AmbassadorReward_settlement_amount_check" CHECK ("settlementAmount" IS NULL OR ("settlementAmount" >= 0 AND "settlementAmount" <= "amount"));
CREATE TABLE "InvoiceRefund" (
 "id" TEXT NOT NULL PRIMARY KEY, "originalInvoiceId" TEXT NOT NULL, "requestKey" TEXT NOT NULL, "reference" TEXT,
 "amount" DECIMAL(12,2) NOT NULL CHECK ("amount" > 0), "currency" TEXT NOT NULL, "reason" TEXT NOT NULL, "evidence" TEXT,
 "status" "FinancialAdjustmentStatus" NOT NULL DEFAULT 'DRAFT',
 "createdById" TEXT NOT NULL, "approvedById" TEXT, "executedById" TEXT, "cancelledById" TEXT,
 "approvedAt" TIMESTAMP(3), "executedAt" TIMESTAMP(3), "cancelledAt" TIMESTAMP(3), "cancellationReason" TEXT,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "InvoiceRefund_originalInvoiceId_fkey" FOREIGN KEY ("originalInvoiceId") REFERENCES "ClientInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "InvoiceRefund_state_check" CHECK (
 ("status"='DRAFT' AND "approvedAt" IS NULL AND "executedAt" IS NULL AND "cancelledAt" IS NULL) OR
 ("status"='APPROVED' AND "approvedAt" IS NOT NULL AND "approvedById" IS NOT NULL AND "executedAt" IS NULL AND "cancelledAt" IS NULL) OR
 ("status"='EXECUTED' AND "approvedAt" IS NOT NULL AND "approvedById" IS NOT NULL AND "executedAt" IS NOT NULL AND "executedById" IS NOT NULL AND "reference" IS NOT NULL AND length(trim("reference"))>0 AND "evidence" IS NOT NULL AND length(trim("evidence"))>0 AND "cancelledAt" IS NULL) OR
 ("status"='CANCELLED' AND "executedAt" IS NULL AND "cancelledAt" IS NOT NULL AND "cancelledById" IS NOT NULL AND "cancellationReason" IS NOT NULL))
);
CREATE UNIQUE INDEX "InvoiceRefund_requestKey_key" ON "InvoiceRefund"("requestKey");
CREATE UNIQUE INDEX "InvoiceRefund_reference_key" ON "InvoiceRefund"("reference");
CREATE INDEX "InvoiceRefund_originalInvoiceId_status_idx" ON "InvoiceRefund"("originalInvoiceId","status");
CREATE TABLE "RefundCorrection" (
 "id" TEXT NOT NULL PRIMARY KEY, "refundId" TEXT NOT NULL, "requestKey" TEXT NOT NULL, "reference" TEXT,
 "amount" DECIMAL(12,2) NOT NULL CHECK ("amount">0), "currency" TEXT NOT NULL, "reason" TEXT NOT NULL, "evidence" TEXT,
 "status" "FinancialAdjustmentStatus" NOT NULL DEFAULT 'DRAFT',
 "createdById" TEXT NOT NULL, "approvedById" TEXT, "executedById" TEXT, "cancelledById" TEXT,
 "approvedAt" TIMESTAMP(3), "executedAt" TIMESTAMP(3), "cancelledAt" TIMESTAMP(3), "cancellationReason" TEXT,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "RefundCorrection_refundId_fkey" FOREIGN KEY ("refundId") REFERENCES "InvoiceRefund"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "RefundCorrection_state_check" CHECK (
 ("status"='DRAFT' AND "approvedAt" IS NULL AND "executedAt" IS NULL AND "cancelledAt" IS NULL) OR
 ("status"='APPROVED' AND "approvedAt" IS NOT NULL AND "approvedById" IS NOT NULL AND "executedAt" IS NULL AND "cancelledAt" IS NULL) OR
 ("status"='EXECUTED' AND "approvedAt" IS NOT NULL AND "approvedById" IS NOT NULL AND "executedAt" IS NOT NULL AND "executedById" IS NOT NULL AND "reference" IS NOT NULL AND length(trim("reference"))>0 AND "evidence" IS NOT NULL AND length(trim("evidence"))>0 AND "cancelledAt" IS NULL) OR
 ("status"='CANCELLED' AND "executedAt" IS NULL AND "cancelledAt" IS NOT NULL AND "cancelledById" IS NOT NULL AND "cancellationReason" IS NOT NULL))
);
CREATE UNIQUE INDEX "RefundCorrection_requestKey_key" ON "RefundCorrection"("requestKey");
CREATE UNIQUE INDEX "RefundCorrection_reference_key" ON "RefundCorrection"("reference");
CREATE INDEX "RefundCorrection_refundId_status_idx" ON "RefundCorrection"("refundId","status");
CREATE TABLE "CommissionReversal" (
 "id" TEXT NOT NULL PRIMARY KEY, "refundId" TEXT NOT NULL, "correctionId" TEXT, "rewardId" TEXT NOT NULL,
 "rewardStatus" "AmbassadorRewardStatus" NOT NULL, "amount" DECIMAL(12,2) NOT NULL,
 "currency" TEXT NOT NULL, "lockedRate" DECIMAL(5,2) NOT NULL CHECK ("lockedRate">0 AND "lockedRate"<=100),
 "cumulativeRefund" DECIMAL(12,2) NOT NULL CHECK ("cumulativeRefund">=0), "netReward" DECIMAL(12,2) NOT NULL CHECK ("netReward">=0),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "CommissionReversal_signed_amount_check" CHECK (("correctionId" IS NULL AND "amount">=0) OR ("correctionId" IS NOT NULL AND "amount"<=0)),
 CONSTRAINT "CommissionReversal_correctionId_fkey" FOREIGN KEY ("correctionId") REFERENCES "RefundCorrection"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "CommissionReversal_refundId_fkey" FOREIGN KEY ("refundId") REFERENCES "InvoiceRefund"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "CommissionReversal_rewardId_fkey" FOREIGN KEY ("rewardId") REFERENCES "AmbassadorReward"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "CommissionReversal_refundId_rewardId_correctionId_key" ON "CommissionReversal"("refundId","rewardId","correctionId");
CREATE UNIQUE INDEX "CommissionReversal_original_once" ON "CommissionReversal"("refundId","rewardId") WHERE "correctionId" IS NULL;
CREATE UNIQUE INDEX "CommissionReversal_correctionId_rewardId_key" ON "CommissionReversal"("correctionId","rewardId");
CREATE INDEX "CommissionReversal_rewardId_idx" ON "CommissionReversal"("rewardId");
CREATE TABLE "CommissionRecovery" (
 "id" TEXT NOT NULL PRIMARY KEY, "rewardId" TEXT NOT NULL, "requestKey" TEXT NOT NULL, "reference" TEXT,
 "amount" DECIMAL(12,2) NOT NULL CHECK ("amount">0), "currency" TEXT NOT NULL, "reason" TEXT NOT NULL, "evidence" TEXT,
 "status" "FinancialAdjustmentStatus" NOT NULL DEFAULT 'DRAFT',
 "createdById" TEXT NOT NULL, "approvedById" TEXT, "executedById" TEXT, "cancelledById" TEXT,
 "approvedAt" TIMESTAMP(3), "executedAt" TIMESTAMP(3), "cancelledAt" TIMESTAMP(3), "cancellationReason" TEXT,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "CommissionRecovery_rewardId_fkey" FOREIGN KEY ("rewardId") REFERENCES "AmbassadorReward"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "CommissionRecovery_state_check" CHECK (
 ("status"='DRAFT' AND "approvedAt" IS NULL AND "executedAt" IS NULL AND "cancelledAt" IS NULL) OR
 ("status"='APPROVED' AND "approvedAt" IS NOT NULL AND "approvedById" IS NOT NULL AND "executedAt" IS NULL AND "cancelledAt" IS NULL) OR
 ("status"='EXECUTED' AND "approvedAt" IS NOT NULL AND "approvedById" IS NOT NULL AND "executedAt" IS NOT NULL AND "executedById" IS NOT NULL AND "reference" IS NOT NULL AND length(trim("reference"))>0 AND "evidence" IS NOT NULL AND length(trim("evidence"))>0 AND "cancelledAt" IS NULL) OR
 ("status"='CANCELLED' AND "executedAt" IS NULL AND "cancelledAt" IS NOT NULL AND "cancelledById" IS NOT NULL AND "cancellationReason" IS NOT NULL))
);
CREATE UNIQUE INDEX "CommissionRecovery_requestKey_key" ON "CommissionRecovery"("requestKey");
CREATE UNIQUE INDEX "CommissionRecovery_reference_key" ON "CommissionRecovery"("reference");
CREATE INDEX "CommissionRecovery_rewardId_status_idx" ON "CommissionRecovery"("rewardId","status");
-- Immutable terminal evidence and reversal ledger (no correction by overwriting).
CREATE FUNCTION "prevent_financial_adjustment_rewrite"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'financial adjustment history is immutable'; END IF;
 IF OLD."status" IN ('EXECUTED','CANCELLED') THEN RAISE EXCEPTION 'terminal financial adjustment is immutable'; END IF;
 IF NOT ((OLD."status"='DRAFT' AND NEW."status" IN ('APPROVED','CANCELLED')) OR (OLD."status"='APPROVED' AND NEW."status" IN ('EXECUTED','CANCELLED'))) THEN RAISE EXCEPTION 'invalid financial adjustment transition'; END IF;
 IF (to_jsonb(NEW)-ARRAY['status','reference','evidence','approvedById','executedById','cancelledById','approvedAt','executedAt','cancelledAt','cancellationReason','updatedAt']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','reference','evidence','approvedById','executedById','cancelledById','approvedAt','executedAt','cancelledAt','cancellationReason','updatedAt']) THEN RAISE EXCEPTION 'financial adjustment terms are immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "InvoiceRefund_prevent_rewrite" BEFORE UPDATE OR DELETE ON "InvoiceRefund" FOR EACH ROW EXECUTE FUNCTION "prevent_financial_adjustment_rewrite"();
CREATE TRIGGER "RefundCorrection_prevent_rewrite" BEFORE UPDATE OR DELETE ON "RefundCorrection" FOR EACH ROW EXECUTE FUNCTION "prevent_financial_adjustment_rewrite"();
CREATE TRIGGER "CommissionRecovery_prevent_rewrite" BEFORE UPDATE OR DELETE ON "CommissionRecovery" FOR EACH ROW EXECUTE FUNCTION "prevent_financial_adjustment_rewrite"();
CREATE FUNCTION "prevent_commission_reversal_rewrite"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'commission reversal history is immutable'; END $$;
CREATE TRIGGER "CommissionReversal_prevent_rewrite" BEFORE UPDATE OR DELETE ON "CommissionReversal" FOR EACH ROW EXECUTE FUNCTION "prevent_commission_reversal_rewrite"();
-- Prevent other administrative paths from invalidating the source of approved
-- or executed financial adjustments; normal milestone completion may proceed.
CREATE FUNCTION "protect_refund_source"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME='ClientInvoice' THEN
   IF EXISTS(SELECT 1 FROM "InvoiceRefund" r WHERE r."originalInvoiceId"=OLD.id AND r.status IN ('APPROVED','EXECUTED')) THEN
     IF (NEW."stageId",NEW."projectId",NEW."currency",NEW."amount",NEW."status",NEW."type",NEW."paidAt") IS DISTINCT FROM (OLD."stageId",OLD."projectId",OLD."currency",OLD."amount",OLD."status",OLD."type",OLD."paidAt") THEN
       RAISE EXCEPTION 'approved refund source invoice cannot be amended';
     END IF;
   END IF;
 ELSIF TG_TABLE_NAME='ProjectStage' THEN
   IF EXISTS(SELECT 1 FROM "InvoiceRefund" r JOIN "ClientInvoice" i ON i.id=r."originalInvoiceId" WHERE i."stageId"=OLD.id AND r.status IN ('APPROVED','EXECUTED')) THEN
     IF (NEW."projectId",NEW."currency",NEW."amount",NEW."paymentStatus",NEW."paidAt") IS DISTINCT FROM (OLD."projectId",OLD."currency",OLD."amount",OLD."paymentStatus",OLD."paidAt") OR NEW.status='CANCELLED' OR (OLD.status='COMPLETED' AND NEW.status<>'COMPLETED') OR (OLD."approvedAt" IS NOT NULL AND NEW."approvedAt" IS DISTINCT FROM OLD."approvedAt") THEN
       RAISE EXCEPTION 'approved refund source stage cannot be amended';
     END IF;
   END IF;
 ELSIF TG_TABLE_NAME='ClientProject' THEN
   IF EXISTS(SELECT 1 FROM "InvoiceRefund" r JOIN "ClientInvoice" i ON i.id=r."originalInvoiceId" WHERE i."projectId"=OLD.id AND r.status IN ('APPROVED','EXECUTED')) THEN
     IF (NEW."currency",NEW."ambassadorRewardRate",NEW."referralId",NEW."clientId") IS DISTINCT FROM (OLD."currency",OLD."ambassadorRewardRate",OLD."referralId",OLD."clientId") THEN
       RAISE EXCEPTION 'approved refund source project cannot be amended';
     END IF;
   END IF;
 ELSIF TG_TABLE_NAME='AmbassadorReward' THEN
   IF EXISTS(SELECT 1 FROM "CommissionReversal" r WHERE r."rewardId"=OLD.id) THEN
     IF (NEW."baseAmount",NEW."amount",NEW."rate",NEW."currency",NEW."ambassadorId",NEW."referralId",NEW."clientId",NEW."projectId",NEW."projectStageId") IS DISTINCT FROM (OLD."baseAmount",OLD."amount",OLD."rate",OLD."currency",OLD."ambassadorId",OLD."referralId",OLD."clientId",OLD."projectId",OLD."projectStageId") OR NEW.status='CANCELLED' OR (OLD.status='PAID' AND (NEW.status<>'PAID' OR NEW."paidAt" IS DISTINCT FROM OLD."paidAt" OR NEW."adminNotes" IS DISTINCT FROM OLD."adminNotes" OR NEW."settlementAmount" IS DISTINCT FROM OLD."settlementAmount")) THEN
       RAISE EXCEPTION 'adjusted commission history cannot be amended';
     END IF;
   END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "ClientInvoice_protect_refund_source" BEFORE UPDATE ON "ClientInvoice" FOR EACH ROW EXECUTE FUNCTION "protect_refund_source"();
CREATE TRIGGER "ProjectStage_protect_refund_source" BEFORE UPDATE ON "ProjectStage" FOR EACH ROW EXECUTE FUNCTION "protect_refund_source"();
CREATE TRIGGER "ClientProject_protect_refund_source" BEFORE UPDATE ON "ClientProject" FOR EACH ROW EXECUTE FUNCTION "protect_refund_source"();
CREATE TRIGGER "AmbassadorReward_protect_refund_source" BEFORE UPDATE ON "AmbassadorReward" FOR EACH ROW EXECUTE FUNCTION "protect_refund_source"();
CREATE FUNCTION "reject_new_legacy_return"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.type='RETURN' AND (TG_OP='INSERT' OR OLD.type IS DISTINCT FROM NEW.type) THEN RAISE EXCEPTION 'use linked refund register'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "ClientInvoice_reject_new_legacy_return" BEFORE INSERT OR UPDATE OF "type" ON "ClientInvoice" FOR EACH ROW EXECUTE FUNCTION "reject_new_legacy_return"();
