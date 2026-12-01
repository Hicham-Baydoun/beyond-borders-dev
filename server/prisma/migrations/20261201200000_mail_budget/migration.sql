CREATE TABLE "mail_budget" (day TEXT PRIMARY KEY, reserved INTEGER NOT NULL DEFAULT 0);
ALTER TABLE "admin_alert" ALTER COLUMN "bookingId" DROP NOT NULL, ALTER COLUMN "reference" DROP NOT NULL, ADD COLUMN "budgetDay" TEXT;
CREATE UNIQUE INDEX "admin_alert_budgetDay_key" ON "admin_alert"("budgetDay");
