-- Add individual acknowledgement state without reassigning or modifying historical global reads.
-- AdminNotification.readAt remains the legacy fallback: historical read stays read.
CREATE TABLE "AdminNotificationRead" (
    "notificationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "readAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AdminNotificationRead_pkey" PRIMARY KEY ("notificationId", "userId")
);
CREATE INDEX "AdminNotificationRead_userId_readAt_idx" ON "AdminNotificationRead"("userId", "readAt");
CREATE INDEX "AdminNotification_kind_createdAt_idx" ON "AdminNotification"("kind", "createdAt");
ALTER TABLE "AdminNotificationRead" ADD CONSTRAINT "AdminNotificationRead_notificationId_fkey"
    FOREIGN KEY ("notificationId") REFERENCES "AdminNotification"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AdminNotificationRead" ADD CONSTRAINT "AdminNotificationRead_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
