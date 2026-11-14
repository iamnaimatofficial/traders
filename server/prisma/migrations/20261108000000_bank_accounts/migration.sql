-- Bank accounts: the accounts the shop's money goes into or out of, and the
-- account (with a label snapshot) on each payment.
--
-- Additive. Existing payments get NULL in both new columns; there is nothing
-- reliable to backfill them from.

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "bankAccountId" UUID,
ADD COLUMN     "bankAccountLabel" TEXT;

-- CreateTable
CREATE TABLE "BankAccount" (
    "id" UUID NOT NULL,
    "bankName" TEXT NOT NULL,
    "accountTitle" TEXT NOT NULL,
    "accountNumber" TEXT NOT NULL,
    "iban" TEXT,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BankAccount_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Payment_bankAccountId_date_idx" ON "Payment"("bankAccountId", "date");

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Two rules Prisma cannot express, so they are written here by hand.
--
-- At most one account is the default. This index, not the service, is the real
-- guard: two requests that both clear the old default and set a new one at the
-- same moment cannot both commit.
CREATE UNIQUE INDEX "BankAccount_single_default" ON "BankAccount" ("isDefault") WHERE "isDefault";

-- An account number is unique among active accounts only, so the number of a
-- closed account can be reused.
CREATE UNIQUE INDEX "BankAccount_active_number" ON "BankAccount" ("accountNumber") WHERE "active";

-- The default is always active. The service refuses to promote or retire an
-- account in a way that breaks this, but two requests interleaving between its
-- read and its write can still slip past it, so the database says no as well.
ALTER TABLE "BankAccount" ADD CONSTRAINT "BankAccount_default_is_active" CHECK (NOT "isDefault" OR "active");
