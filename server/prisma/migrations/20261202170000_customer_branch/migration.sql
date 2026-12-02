-- Customers belong to a branch: its staff see the customer and the customer's online bookings. A customer with no
-- branch is seen by super admins (head office) only. Customers choose their branch when they register; an agent's
-- new customer gets the agent's branch.

-- AlterTable
ALTER TABLE "customer" ADD COLUMN "branchId" INTEGER;

-- CreateIndex
CREATE INDEX "customer_branchId_idx" ON "customer"("branchId");

-- AddForeignKey
ALTER TABLE "customer" ADD CONSTRAINT "customer_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Existing customers keep the branch that already serves them: the branch of the staff member who created them,
-- otherwise the branch of their latest booking made at a branch. The others are head office's until a super admin
-- moves them, or they choose a branch on their profile.
UPDATE "customer" c SET "branchId" = s."branchId"
FROM "staff_user" s
WHERE c."createdByStaffId" = s."id" AND s."branchId" IS NOT NULL;

UPDATE "customer" c SET "branchId" = (
  SELECT b."branchId" FROM "booking" b
  WHERE b."customerId" = c."id" AND b."branchId" IS NOT NULL
  ORDER BY b."createdAt" DESC, b."id" DESC
  LIMIT 1
)
WHERE c."branchId" IS NULL;
