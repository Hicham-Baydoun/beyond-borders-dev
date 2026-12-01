-- ENH-02 (KAN-107): child and infant prices by age. Every existing traveler paid the booking's price per person,
-- so they are ADULT at that price and every existing total still equals the sum of its travelers.
CREATE TYPE "PriceCategory" AS ENUM ('ADULT', 'CHILD', 'INFANT');

ALTER TABLE "package" ADD COLUMN "childPercent" INTEGER, ADD COLUMN "infantPercent" INTEGER;
ALTER TABLE "package" ADD CONSTRAINT "package_child_percent_check" CHECK ("childPercent" IS NULL OR "childPercent" BETWEEN 0 AND 100);
ALTER TABLE "package" ADD CONSTRAINT "package_infant_percent_check" CHECK ("infantPercent" IS NULL OR "infantPercent" BETWEEN 0 AND 100);

ALTER TABLE "traveler" ADD COLUMN "price" DECIMAL(10,2), ADD COLUMN "priceCategory" "PriceCategory" NOT NULL DEFAULT 'ADULT';
UPDATE "traveler" t SET "price" = b."pricePerPerson" FROM "booking" b WHERE b.id = t."bookingId";
ALTER TABLE "traveler" ALTER COLUMN "price" SET NOT NULL;
