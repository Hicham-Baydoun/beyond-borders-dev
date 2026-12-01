-- ENH-01 (KAN-106): waiting list for full departures.
CREATE TYPE "WaitlistStatus" AS ENUM ('WAITING', 'OFFERED', 'BOOKED', 'EXPIRED', 'LEFT');

CREATE TABLE "waitlist_entry" (
    "id" SERIAL NOT NULL,
    "departureId" INTEGER NOT NULL,
    "customerId" INTEGER NOT NULL,
    "travelers" INTEGER NOT NULL,
    "status" "WaitlistStatus" NOT NULL DEFAULT 'WAITING',
    "offeredAt" TIMESTAMP(3),
    "offerExpiresAt" TIMESTAMP(3),
    "bookingId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "waitlist_entry_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "waitlist_entry_travelers_check" CHECK ("travelers" BETWEEN 1 AND 9),
    CONSTRAINT "waitlist_entry_offer_check" CHECK ("status" <> 'OFFERED' OR "offerExpiresAt" IS NOT NULL)
);
CREATE INDEX "waitlist_entry_departureId_status_createdAt_idx" ON "waitlist_entry"("departureId", "status", "createdAt");
CREATE INDEX "waitlist_entry_customerId_idx" ON "waitlist_entry"("customerId");
-- One active entry per customer and departure ("You are already on the waiting list for this departure.").
CREATE UNIQUE INDEX "waitlist_entry_one_active" ON "waitlist_entry"("departureId", "customerId") WHERE "status" IN ('WAITING', 'OFFERED');
ALTER TABLE "waitlist_entry" ADD CONSTRAINT "waitlist_entry_departureId_fkey" FOREIGN KEY ("departureId") REFERENCES "departure"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "waitlist_entry" ADD CONSTRAINT "waitlist_entry_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
