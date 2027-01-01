-- A salary with a commission on top, a commission on recovery, and which sale each returned
-- item came from. No existing row changes.
-- AlterEnum
ALTER TYPE "SalaryType" ADD VALUE 'SALARY_COMMISSION';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "recoveryRate" DECIMAL(5,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "SalesReturnSource" (
    "returnItemId" UUID NOT NULL,
    "invoiceItemId" UUID NOT NULL,
    "baseQuantity" DECIMAL(14,3) NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "SalesReturnSource_pkey" PRIMARY KEY ("returnItemId","invoiceItemId")
);

-- CreateIndex
CREATE INDEX "SalesReturnSource_invoiceItemId_idx" ON "SalesReturnSource"("invoiceItemId");

-- AddForeignKey
ALTER TABLE "SalesReturnSource" ADD CONSTRAINT "SalesReturnSource_returnItemId_fkey" FOREIGN KEY ("returnItemId") REFERENCES "SalesReturnItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesReturnSource" ADD CONSTRAINT "SalesReturnSource_invoiceItemId_fkey" FOREIGN KEY ("invoiceItemId") REFERENCES "InvoiceItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
