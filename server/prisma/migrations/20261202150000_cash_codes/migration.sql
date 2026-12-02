-- Cash at a branch, confirmed with a one-time code that the branch's staff type on the customer's screen.
-- Only an HMAC of the code is kept. Staff recording cash themselves (POST /payments/office) need no code.

-- CreateEnum
CREATE TYPE "CashRequestStatus" AS ENUM ('WAITING', 'PAID', 'CANCELLED');

-- CreateTable
CREATE TABLE "cash_request" (
    "id" SERIAL NOT NULL,
    "bookingId" INTEGER NOT NULL,
    "branchId" INTEGER NOT NULL,
    "status" "CashRequestStatus" NOT NULL DEFAULT 'WAITING',
    "codeHash" TEXT,
    "codeExpiresAt" TIMESTAMP(3),
    "codeIssuedAt" TIMESTAMP(3),
    "codeIssuedById" INTEGER,
    "wrongCodes" INTEGER NOT NULL DEFAULT 0,
    "paymentId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),

    CONSTRAINT "cash_request_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "cash_request_paymentId_key" ON "cash_request"("paymentId");

-- CreateIndex
CREATE INDEX "cash_request_branchId_status_idx" ON "cash_request"("branchId", "status");

-- CreateIndex
CREATE INDEX "cash_request_bookingId_idx" ON "cash_request"("bookingId");

-- AddForeignKey
ALTER TABLE "cash_request" ADD CONSTRAINT "cash_request_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "booking"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_request" ADD CONSTRAINT "cash_request_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_request" ADD CONSTRAINT "cash_request_codeIssuedById_fkey" FOREIGN KEY ("codeIssuedById") REFERENCES "staff_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_request" ADD CONSTRAINT "cash_request_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- At most one request waiting per booking: choosing another branch cancels the old one first.
CREATE UNIQUE INDEX "cash_request_one_waiting_per_booking" ON "cash_request"("bookingId") WHERE "status" = 'WAITING';
