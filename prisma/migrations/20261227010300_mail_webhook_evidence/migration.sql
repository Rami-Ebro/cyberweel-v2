-- Minimal signed evidence only. No event bodies, addresses or raw signatures.
ALTER TABLE "EmailDelivery" ADD COLUMN "providerEventAt" TIMESTAMP(3),
ADD COLUMN "providerEventId" TEXT;
