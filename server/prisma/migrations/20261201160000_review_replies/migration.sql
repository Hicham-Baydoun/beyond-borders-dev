-- ENH-10 (KAN-115): the agency replies to reviews.
ALTER TABLE "review" ADD COLUMN "reply" VARCHAR(1000), ADD COLUMN "repliedAt" TIMESTAMP(3), ADD COLUMN "repliedByStaffId" INTEGER;
ALTER TABLE "review" ADD CONSTRAINT "review_repliedByStaffId_fkey" FOREIGN KEY ("repliedByStaffId") REFERENCES "staff_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
