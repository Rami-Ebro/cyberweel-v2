-- Existing invoices and stages are not modified and no historic acceptance is inferred.
CREATE TABLE "CommercialAgreementAcceptance" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "projectId" TEXT NOT NULL REFERENCES "ClientProject"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "actorId" TEXT NOT NULL,
  "version" TEXT NOT NULL,
  "snapshot" JSONB NOT NULL,
  "evidence" TEXT NOT NULL,
  "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CommercialAgreementAcceptance_projectId_version_key" UNIQUE ("projectId","version")
);
CREATE INDEX "CommercialAgreementAcceptance_projectId_acceptedAt_idx" ON "CommercialAgreementAcceptance"("projectId","acceptedAt");

CREATE FUNCTION "commercialAgreementSnapshot"(pid TEXT) RETURNS JSONB LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('projectId',p.id,'clientId',p."clientId",'title',p.title,
 'description',p.description,'agreementDetails',p."agreementDetails",'currency',p.currency,
 'financialPlan',p."financialPlan",'stages',p.stages,'dueAt',p."dueAt",'links',p.links,
 'pricedStages',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'position',s.position,'amount',s.amount::text,'currency',s.currency) ORDER BY s.position,s."createdAt",s.id) FROM "ProjectStage" s WHERE s."projectId"=p.id),'[]'::jsonb))
 FROM "ClientProject" p WHERE p.id=pid
$$;

CREATE FUNCTION "commercialAgreementAcceptanceGuard"() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE current_snapshot JSONB;
BEGIN
 IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'AGREEMENT_ACCEPTANCE_IMMUTABLE'; END IF;
 PERFORM 1 FROM "ClientProject" WHERE id=NEW."projectId" FOR UPDATE;
 current_snapshot := "commercialAgreementSnapshot"(NEW."projectId");
 IF current_snapshot IS NULL OR NEW."snapshot" IS DISTINCT FROM current_snapshot
    OR NEW."version" <> md5(current_snapshot::text)
    OR NEW."actorId" <> current_snapshot->>'clientId'
    OR length(trim(COALESCE(current_snapshot->>'agreementDetails','')))=0
    OR NEW."evidence" <> 'AUTHENTICATED_CLIENT_EXPLICIT_ACCEPTANCE_V1'
    OR NOT EXISTS(SELECT 1 FROM "User" WHERE id=NEW."actorId" AND "isActive" AND ("role"='CLIENT' OR "clientEnabled"))
 THEN RAISE EXCEPTION 'AGREEMENT_ACCEPTANCE_INVALID'; END IF;
 NEW."acceptedAt" := CURRENT_TIMESTAMP;
 RETURN NEW;
END $$;
CREATE TRIGGER "CommercialAgreementAcceptanceGuard" BEFORE INSERT OR UPDATE OR DELETE ON "CommercialAgreementAcceptance" FOR EACH ROW EXECUTE FUNCTION "commercialAgreementAcceptanceGuard"();

CREATE FUNCTION "commercialInvoiceAcceptanceGuard"() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE current_snapshot JSONB;
BEGIN
 -- Historical invoices remain payable and correctable through the existing policies.
 IF TG_OP='UPDATE' AND OLD.type='STANDARD' AND
    (NEW.type IS DISTINCT FROM OLD.type OR NEW."projectId" IS DISTINCT FROM OLD."projectId"
      OR NEW.amount IS DISTINCT FROM OLD.amount OR NEW.currency IS DISTINCT FROM OLD.currency)
 THEN RAISE EXCEPTION 'ISSUED_INVOICE_AMOUNT_LOCKED'; END IF;
 IF NEW.type <> 'STANDARD' THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND OLD.type='STANDARD' AND NOT (OLD.status='DRAFT' AND NEW.status IN ('DUE','OVERDUE','PAID')) THEN RETURN NEW; END IF;
 PERFORM 1 FROM "ClientProject" WHERE id=NEW."projectId" FOR UPDATE;
 current_snapshot := "commercialAgreementSnapshot"(NEW."projectId");
 IF NOT EXISTS(SELECT 1 FROM "CommercialAgreementAcceptance" a WHERE a."projectId"=NEW."projectId" AND a."snapshot"=current_snapshot)
 THEN RAISE EXCEPTION 'COMMERCIAL_AGREEMENT_NOT_ACCEPTED'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "CommercialInvoiceAcceptanceGuard" BEFORE INSERT OR UPDATE ON "ClientInvoice" FOR EACH ROW EXECUTE FUNCTION "commercialInvoiceAcceptanceGuard"();
