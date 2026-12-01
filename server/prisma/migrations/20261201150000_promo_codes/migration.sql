-- ENH-05 (KAN-110): promo codes for campaigns and partners.
CREATE TYPE "PromoKind" AS ENUM ('PERCENT', 'AMOUNT');

CREATE TABLE "promo_code" (
    "id" SERIAL NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "kind" "PromoKind" NOT NULL,
    "value" DECIMAL(10,2) NOT NULL,
    "validFrom" DATE NOT NULL,
    "validTo" DATE NOT NULL,
    "maxUses" INTEGER,
    "maxPerCustomer" INTEGER,
    "packageIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "promo_code_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "promo_code_upper_check" CHECK ("code" = UPPER("code")),
    CONSTRAINT "promo_code_value_check" CHECK ("value" > 0 AND ("kind" <> 'PERCENT' OR "value" <= 100)),
    CONSTRAINT "promo_code_dates_check" CHECK ("validTo" >= "validFrom")
);
CREATE UNIQUE INDEX "promo_code_code_key" ON "promo_code"("code");

ALTER TABLE "booking" ADD COLUMN "promoCodeId" INTEGER, ADD COLUMN "promoDiscount" DECIMAL(10,2);
CREATE INDEX "booking_promoCodeId_idx" ON "booking"("promoCodeId");
ALTER TABLE "booking" ADD CONSTRAINT "booking_promoCodeId_fkey" FOREIGN KEY ("promoCodeId") REFERENCES "promo_code"("id") ON DELETE SET NULL ON UPDATE CASCADE;
