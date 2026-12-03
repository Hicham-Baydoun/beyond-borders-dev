-- Card payments keep the card brand and last 4 digits in their own columns (never the whole number), so the staff
-- Payments page can show the brand and last 4 digits and filter by card or cash.

-- AlterTable
ALTER TABLE "payment" ADD COLUMN     "cardBrand" VARCHAR(20),
ADD COLUMN     "cardLast4" CHAR(4);

-- CreateIndex
CREATE INDEX "payment_type_method_paidOn_idx" ON "payment"("type", "method", "paidOn");


-- Demo card payments recorded so far stored "Visa ending 4242" as their receipt: move it into the new columns.
UPDATE "payment"
SET "cardBrand" = regexp_replace("receiptNo", ' ending [0-9]{4}$', ''), "cardLast4" = right("receiptNo", 4), "receiptNo" = NULL
WHERE "method" = 'CARD' AND "receiptNo" ~ '^[A-Za-z ]{1,20} ending [0-9]{4}$';

-- Their refunds show the same card.
UPDATE "payment" AS r
SET "cardBrand" = p."cardBrand", "cardLast4" = p."cardLast4"
FROM "payment" AS p
WHERE r."type" = 'REFUND' AND r."method" = 'CARD' AND r."cardLast4" IS NULL
  AND p."bookingId" = r."bookingId" AND p."type" = 'PAYMENT' AND p."method" = 'CARD' AND p."cardLast4" IS NOT NULL;

-- Cash at a branch: a customer waiting to pay cash is a "Cash to collect" alert for that branch's administrators.
ALTER TABLE "admin_alert" DROP CONSTRAINT "admin_alert_kind_check",
  ADD CONSTRAINT "admin_alert_kind_check" CHECK ("kind" IN ('WRONG_AMOUNT', 'PAID_LATE', 'REFUND_FAILED', 'MAIL_BUDGET', 'CASH_WAITING'));
