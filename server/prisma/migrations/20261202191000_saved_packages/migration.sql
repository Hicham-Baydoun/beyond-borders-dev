-- ENH-08 (KAN-113): saved trips. A customer saves a package with the heart button and can turn on email alerts for
-- it (new departure dates, a lower price per person), at most one email a week per trip. New table only: nothing
-- existing changes.

-- CreateTable
CREATE TABLE "saved_package" (
    "id" SERIAL NOT NULL,
    "customerId" INTEGER NOT NULL,
    "packageId" INTEGER NOT NULL,
    "alerts" BOOLEAN NOT NULL DEFAULT false,
    "lastPrice" DECIMAL(10,2) NOT NULL,
    "pendingDates" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "saved_package_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "saved_package_packageId_idx" ON "saved_package"("packageId");

-- CreateIndex
CREATE UNIQUE INDEX "saved_package_customerId_packageId_key" ON "saved_package"("customerId", "packageId");

-- AddForeignKey
ALTER TABLE "saved_package" ADD CONSTRAINT "saved_package_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "saved_package" ADD CONSTRAINT "saved_package_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "package"("id") ON DELETE CASCADE ON UPDATE CASCADE;
