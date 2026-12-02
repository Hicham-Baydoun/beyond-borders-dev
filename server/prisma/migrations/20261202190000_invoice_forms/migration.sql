-- Invoice forms head office designs (M6). Each branch prints its invoices with the form assigned to it; a branch with
-- no form, and an online booking of a customer with no branch, use the default form, or the built-in invoice when
-- there is none. No form yet: every invoice prints as before.

-- CreateTable
CREATE TABLE "invoice_form" (
    "id" SERIAL NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "layout" JSONB NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedById" INTEGER,
    "updatedByName" TEXT NOT NULL,

    CONSTRAINT "invoice_form_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "branch_invoice_form" (
    "branchId" INTEGER NOT NULL,
    "formId" INTEGER NOT NULL,

    CONSTRAINT "branch_invoice_form_pkey" PRIMARY KEY ("branchId")
);

-- CreateIndex
CREATE UNIQUE INDEX "invoice_form_name_key" ON "invoice_form"("name");

-- CreateIndex
CREATE INDEX "branch_invoice_form_formId_idx" ON "branch_invoice_form"("formId");

-- AddForeignKey
ALTER TABLE "branch_invoice_form" ADD CONSTRAINT "branch_invoice_form_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branch_invoice_form" ADD CONSTRAINT "branch_invoice_form_formId_fkey" FOREIGN KEY ("formId") REFERENCES "invoice_form"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- At most one default form (the service also switches the old one off in the same transaction).
CREATE UNIQUE INDEX "invoice_form_one_default" ON "invoice_form"("isDefault") WHERE "isDefault";
