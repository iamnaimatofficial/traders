-- AlterEnum
ALTER TYPE "InvoiceStatus" ADD VALUE 'DRAFT';

-- AlterTable
ALTER TABLE "Business" ADD COLUMN     "nextDraftNumber" INTEGER NOT NULL DEFAULT 1;
