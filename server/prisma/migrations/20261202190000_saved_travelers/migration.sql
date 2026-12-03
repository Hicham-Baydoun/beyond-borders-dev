-- ENH-07 (KAN-112): saved travelers in the customer account. New table only; existing bookings and travelers are
-- not touched. The passport number is encrypted like traveler's (NFR-SEC-03); expiryReminderSentAt marks the one
-- passport-expiry email per passport.

-- CreateTable
CREATE TABLE "saved_traveler" (
    "id" SERIAL NOT NULL,
    "customerId" INTEGER NOT NULL,
    "fullName" TEXT NOT NULL,
    "dateOfBirth" DATE NOT NULL,
    "passportNoEncrypted" TEXT NOT NULL,
    "passportLast3" VARCHAR(3) NOT NULL,
    "passportExpiry" DATE NOT NULL,
    "expiryReminderSentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "saved_traveler_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "saved_traveler_customerId_idx" ON "saved_traveler"("customerId");

-- CreateIndex
CREATE INDEX "saved_traveler_passportExpiry_idx" ON "saved_traveler"("passportExpiry");

-- AddForeignKey
ALTER TABLE "saved_traveler" ADD CONSTRAINT "saved_traveler_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

