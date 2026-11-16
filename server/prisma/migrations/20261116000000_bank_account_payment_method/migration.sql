-- Bank accounts name the payment method that reaches them — Bank, JazzCash,
-- Easypaisa — and JazzCash and Easypaisa join the standard set of methods.
--
-- Additive. The column is nullable so an account the backfill cannot place is
-- kept as it was; the API requires a method for every account created from now on.

-- ---------------------------------------------------------------------------
-- The mobile wallets most shops are paid by, for databases set up before they
-- were part of the standard set. Matched ignoring case, because the payment
-- methods migration created a method from whatever was typed on old payments,
-- so a shop may already have "easypaisa" — and a second, differently cased row
-- would split its payments between two methods.
-- ---------------------------------------------------------------------------
INSERT INTO "PaymentMethod" ("id", "name", "isCash", "updatedAt")
SELECT gen_random_uuid(), wallet.name, false, CURRENT_TIMESTAMP
FROM (VALUES ('JazzCash'), ('Easypaisa')) AS wallet(name)
WHERE NOT EXISTS (
  SELECT 1 FROM "PaymentMethod" existing WHERE lower(existing."name") = lower(wallet.name)
);

-- AlterTable
ALTER TABLE "BankAccount" ADD COLUMN "paymentMethodId" UUID;

-- CreateIndex
CREATE INDEX "BankAccount_paymentMethodId_idx" ON "BankAccount"("paymentMethodId");

-- AddForeignKey
ALTER TABLE "BankAccount" ADD CONSTRAINT "BankAccount_paymentMethodId_fkey" FOREIGN KEY ("paymentMethodId") REFERENCES "PaymentMethod"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Backfill. An account named after a non-cash method is that method's — the
-- natural way to have recorded a wallet until now was a "bank" called JazzCash.
-- Every other account is a bank account. Cash methods are never chosen: money
-- in the drawer is in no account.
-- ---------------------------------------------------------------------------
UPDATE "BankAccount" AS account
SET "paymentMethodId" = COALESCE(
  (
    SELECT method."id" FROM "PaymentMethod" AS method
    WHERE NOT method."isCash" AND lower(method."name") = lower(btrim(account."bankName"))
    ORDER BY method."createdAt"
    LIMIT 1
  ),
  (
    SELECT method."id" FROM "PaymentMethod" AS method
    WHERE NOT method."isCash" AND lower(method."name") = 'bank'
    ORDER BY method."createdAt"
    LIMIT 1
  )
);
