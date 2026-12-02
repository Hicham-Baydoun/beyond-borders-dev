-- The invoice layout head office designs (M6). Every save is a new row and the newest one prints; layout NULL means
-- the built-in invoice. No row yet: the built-in invoice, as before.

-- CreateTable
CREATE TABLE "invoice_layout" (
    "id" SERIAL NOT NULL,
    "layout" JSONB,
    "createdById" INTEGER,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_layout_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "invoice_layout_createdAt_idx" ON "invoice_layout"("createdAt");
