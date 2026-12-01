-- ALERT-01 (KAN-101): payments and refunds an administrator must act on.
CREATE TABLE "admin_alert" (
    "id" SERIAL NOT NULL,
    "kind" TEXT NOT NULL,
    "bookingId" INTEGER NOT NULL,
    "reference" TEXT NOT NULL,
    "branchId" INTEGER,
    "paymentId" INTEGER,
    "amount" DECIMAL(10,2),
    "message" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "handledAt" TIMESTAMP(3),
    "handledById" INTEGER,
    "handledByName" TEXT,

    CONSTRAINT "admin_alert_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "admin_alert_kind_check" CHECK ("kind" IN ('WRONG_AMOUNT', 'PAID_LATE', 'REFUND_FAILED'))
);

CREATE INDEX "admin_alert_handledAt_createdAt_idx" ON "admin_alert"("handledAt", "createdAt");
CREATE INDEX "admin_alert_kind_paymentId_idx" ON "admin_alert"("kind", "paymentId");
