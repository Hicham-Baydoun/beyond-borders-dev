-- ENH-03 (KAN-108): rooms and the single supplement. Existing bookings have no rooms (roomNo null) and no singles.
CREATE TYPE "RoomType" AS ENUM ('DOUBLE', 'TWIN', 'SINGLE');

ALTER TABLE "package" ADD COLUMN "singleSupplement" DECIMAL(10,2);
ALTER TABLE "package" ADD CONSTRAINT "package_single_supplement_check" CHECK ("singleSupplement" IS NULL OR "singleSupplement" >= 0);

ALTER TABLE "booking" ADD COLUMN "singleSupplement" DECIMAL(10,2);

ALTER TABLE "traveler" ADD COLUMN "roomNo" INTEGER, ADD COLUMN "roomType" "RoomType";
ALTER TABLE "traveler" ADD CONSTRAINT "traveler_room_check" CHECK (("roomNo" IS NULL) = ("roomType" IS NULL) AND ("roomNo" IS NULL OR "roomNo" BETWEEN 1 AND 9));
