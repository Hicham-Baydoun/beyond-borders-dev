-- BRN-05 (KAN-98): branch running costs per month.
CREATE TYPE "ExpenseCategory" AS ENUM ('RENT', 'SALARIES', 'UTILITIES', 'MARKETING', 'OTHER');
CREATE TABLE "branch_expense" (
    "id" SERIAL NOT NULL,
    "branchId" INTEGER NOT NULL,
    "month" DATE NOT NULL,
    "category" "ExpenseCategory" NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "note" VARCHAR(200),
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "branch_expense_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "branch_expense_amount_check" CHECK ("amount" > 0)
);
CREATE INDEX "branch_expense_branchId_month_idx" ON "branch_expense"("branchId", "month");
ALTER TABLE "branch_expense" ADD CONSTRAINT "branch_expense_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "branch_expense" ADD CONSTRAINT "branch_expense_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "staff_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
