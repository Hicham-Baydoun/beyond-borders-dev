-- ENH-04 (KAN-109): optional extras on packages, frozen on bookings.
CREATE TYPE "ExtraUnit" AS ENUM ('PERSON', 'BOOKING');

CREATE TABLE "package_extra" (
    "id" SERIAL NOT NULL,
    "packageId" INTEGER NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "price" DECIMAL(10,2) NOT NULL,
    "per" "ExtraUnit" NOT NULL,
    "refundable" BOOLEAN NOT NULL DEFAULT true,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "package_extra_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "package_extra_price_check" CHECK ("price" >= 0)
);
CREATE INDEX "package_extra_packageId_idx" ON "package_extra"("packageId");
ALTER TABLE "package_extra" ADD CONSTRAINT "package_extra_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "package"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "booking_extra" (
    "id" SERIAL NOT NULL,
    "bookingId" INTEGER NOT NULL,
    "packageExtraId" INTEGER,
    "name" VARCHAR(80) NOT NULL,
    "unitPrice" DECIMAL(10,2) NOT NULL,
    "per" "ExtraUnit" NOT NULL,
    "quantity" INTEGER NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "refundable" BOOLEAN NOT NULL,
    CONSTRAINT "booking_extra_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "booking_extra_amount_check" CHECK ("quantity" >= 1 AND "amount" = "unitPrice" * "quantity")
);
CREATE INDEX "booking_extra_bookingId_idx" ON "booking_extra"("bookingId");
ALTER TABLE "booking_extra" ADD CONSTRAINT "booking_extra_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "booking"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "booking_extra" ADD CONSTRAINT "booking_extra_packageExtraId_fkey" FOREIGN KEY ("packageExtraId") REFERENCES "package_extra"("id") ON DELETE SET NULL ON UPDATE CASCADE;
