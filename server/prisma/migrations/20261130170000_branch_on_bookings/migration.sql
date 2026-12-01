-- BRN-01 (KAN-95): the branch that made each booking; null = online.
ALTER TABLE "booking" ADD COLUMN "branchId" INTEGER;
ALTER TABLE "booking" ADD CONSTRAINT "booking_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "booking_branchId_createdAt_idx" ON "booking"("branchId", "createdAt");
-- Existing agent bookings belong to the branch of the agent who made them.
UPDATE "booking" b SET "branchId" = s."branchId"
FROM "staff_user" s
WHERE b."createdByStaffId" = s.id AND b.channel = 'AGENT' AND b."branchId" IS NULL;
