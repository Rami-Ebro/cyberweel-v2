-- Additive metadata only. Historical public requests are not silently resent.
CREATE TABLE "EmailDelivery" (
 "id" TEXT NOT NULL, "kind" TEXT NOT NULL, "referenceId" TEXT NOT NULL,
 "status" TEXT NOT NULL DEFAULT 'PENDING', "attempts" INTEGER NOT NULL DEFAULT 0,
 "providerId" TEXT, "providerEvent" TEXT, "errorCode" TEXT,
 "nextAttemptAt" TIMESTAMP(3), "lastAttemptAt" TIMESTAMP(3),
 "acceptedAt" TIMESTAMP(3), "deliveredAt" TIMESTAMP(3), "lastCheckedAt" TIMESTAMP(3),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updatedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "EmailDelivery_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "EmailDelivery_kind_referenceId_key" ON "EmailDelivery"("kind","referenceId");
CREATE UNIQUE INDEX "EmailDelivery_providerId_key" ON "EmailDelivery"("providerId");
CREATE INDEX "EmailDelivery_status_nextAttemptAt_idx" ON "EmailDelivery"("status","nextAttemptAt");
CREATE INDEX "EmailDelivery_status_lastCheckedAt_idx" ON "EmailDelivery"("status","lastCheckedAt");
