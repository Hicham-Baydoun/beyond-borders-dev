-- ENH-06 (KAN-111): pay-by-link for phone and office bookings.
ALTER TYPE "TokenPurpose" ADD VALUE 'PAYMENT_LINK';

ALTER TABLE "auth_token" ADD COLUMN "bookingId" INTEGER;
CREATE INDEX "auth_token_bookingId_idx" ON "auth_token"("bookingId");
ALTER TABLE "auth_token" ADD CONSTRAINT "auth_token_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "booking"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "booking" ADD COLUMN "paymentLinkSentAt" TIMESTAMP(3), ADD COLUMN "paymentLinkOpenedAt" TIMESTAMP(3);
