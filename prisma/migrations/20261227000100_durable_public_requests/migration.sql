CREATE TABLE "PublicRequest" (
    "id" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "fields" JSONB NOT NULL,
    "attachmentNames" TEXT[] DEFAULT ARRAY[]::TEXT[] NOT NULL,
    "attachments" JSONB NOT NULL,
    "referralId" TEXT,
    "deliveryStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "providerAcceptedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PublicRequest_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PublicRequest_createdAt_idx" ON "PublicRequest"("createdAt");
CREATE INDEX "PublicRequest_referralId_idx" ON "PublicRequest"("referralId");
CREATE INDEX "PublicRequest_payloadHash_createdAt_idx" ON "PublicRequest"("payloadHash", "createdAt");
