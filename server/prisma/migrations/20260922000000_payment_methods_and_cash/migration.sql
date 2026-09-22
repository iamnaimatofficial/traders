-- CreateTable
CREATE TABLE "PaymentMethod" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "isCash" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentMethod_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PaymentMethod_name_key" ON "PaymentMethod"("name");

-- CreateIndex
CREATE INDEX "PaymentMethod_active_name_idx" ON "PaymentMethod"("active", "name");

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN "paymentMethodId" UUID;

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN "paymentMethodId" UUID;

-- AlterTable
ALTER TABLE "Business"
  ADD COLUMN "openingCashBalance" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "openingCashDate" DATE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_paymentMethodId_fkey"
  FOREIGN KEY ("paymentMethodId") REFERENCES "PaymentMethod"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_paymentMethodId_fkey"
  FOREIGN KEY ("paymentMethodId") REFERENCES "PaymentMethod"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateIndex
CREATE INDEX "Payment_paymentMethodId_date_idx" ON "Payment"("paymentMethodId", "date");

-- CreateIndex
CREATE INDEX "Expense_paymentMethodId_date_idx" ON "Expense"("paymentMethodId", "date");

-- ---------------------------------------------------------------------------
-- Seed the methods the application has always suggested, so an existing
-- database is usable the moment this lands rather than after someone visits
-- Settings. `Cash` is the only one flagged as touching the drawer.
--
-- Deliberately NOT restricted to fresh databases: the names are unique, so the
-- ON CONFLICT makes this safe to run over a database where somebody has already
-- created them by hand.
-- ---------------------------------------------------------------------------
INSERT INTO "PaymentMethod" ("id", "name", "isCash", "updatedAt") VALUES
  (gen_random_uuid(), 'Cash',  true,  CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'Bank',  false, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'Other', false, CURRENT_TIMESTAMP)
ON CONFLICT ("name") DO NOTHING;

-- ---------------------------------------------------------------------------
-- Backfill the new foreign keys from the free text already stored.
--
-- Case-insensitive because the column was only ever trimmed, so a shop that
-- typed "cash" gets linked just as one that typed "Cash" does. Rows whose text
-- matches no method keep a null id — `cash.service` falls back to a name match
-- for those, so no history is lost and nothing is silently reclassified.
--
-- Any method a business invented and typed freely (say "Easypaisa") is created
-- here too, flagged as not cash: inventing rows is better than leaving those
-- payments unattributable, and an administrator can tick the box if it is in
-- fact a till method.
-- ---------------------------------------------------------------------------
INSERT INTO "PaymentMethod" ("id", "name", "isCash", "updatedAt")
SELECT DISTINCT gen_random_uuid(), btrim(source."paymentMethod"), false, CURRENT_TIMESTAMP
FROM (
  SELECT "paymentMethod" FROM "Payment"
  UNION
  SELECT "paymentMethod" FROM "Expense"
) AS source
WHERE btrim(source."paymentMethod") <> ''
  AND NOT EXISTS (
    SELECT 1 FROM "PaymentMethod" m
    WHERE lower(m."name") = lower(btrim(source."paymentMethod"))
  )
ON CONFLICT ("name") DO NOTHING;

UPDATE "Payment" p SET "paymentMethodId" = m."id"
FROM "PaymentMethod" m
WHERE lower(m."name") = lower(btrim(p."paymentMethod"));

UPDATE "Expense" e SET "paymentMethodId" = m."id"
FROM "PaymentMethod" m
WHERE lower(m."name") = lower(btrim(e."paymentMethod"));
