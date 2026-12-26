-- Additive only: previous invoices remain untouched and nullable.
ALTER TABLE "ClientInvoice" ADD COLUMN "stageId" TEXT;
CREATE UNIQUE INDEX "ClientInvoice_stageId_key" ON "ClientInvoice"("stageId");
ALTER TABLE "ClientInvoice" ADD CONSTRAINT "ClientInvoice_stageId_fkey"
FOREIGN KEY ("stageId") REFERENCES "ProjectStage"("id") ON DELETE SET NULL ON UPDATE CASCADE;
