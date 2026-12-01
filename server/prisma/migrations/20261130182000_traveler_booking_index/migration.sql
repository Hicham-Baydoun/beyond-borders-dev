-- NFR-PER-01 (KAN-70): places left (every search, every booking) joins traveler to booking on "bookingId".
-- Without it, every search scanned the whole traveler table.
CREATE INDEX "traveler_bookingId_idx" ON "traveler"("bookingId");
