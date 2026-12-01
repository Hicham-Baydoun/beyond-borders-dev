-- FR-NOT-01..04: one email per event (dedupe key) and a retry deadline that "Resend" can move.
ALTER TABLE "email_message" ADD COLUMN "dedupeKey" TEXT;
ALTER TABLE "email_message" ADD COLUMN "retryUntil" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
UPDATE "email_message" SET "retryUntil" = "createdAt" + INTERVAL '24 hours';
CREATE UNIQUE INDEX "email_message_dedupeKey_key" ON "email_message"("dedupeKey");
-- The text part as the template wrote it.
ALTER TABLE "email_message" ADD COLUMN "bodyText" TEXT;
