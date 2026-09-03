-- Phase 9 — expenses.
--
-- What the shop spends to keep trading: rent, electricity, salaries, fuel.
-- Gross profit alone flatters a business, because it only nets sales against
-- the cost of the goods sold; the figure an owner actually cares about is what
-- is left after the running costs. Recording those costs here is what makes
-- net profit derivable rather than worked out on paper.
--
-- Two tables, deliberately:
--
--   `ExpenseCategory` is reference data on the same footing as product
--   categories and units. Free text would give "Rent", "rent" and "RENT" three
--   headings in the monthly summary, which is exactly the report that has to be
--   readable. Seeded here with a standard set the shop can rename or deactivate.
--
--   `Expense` is standalone. It touches no ledger, no stock and no customer
--   balance, so unlike a payment it can be corrected in place — there is
--   nothing downstream that a reversing record would have to explain.

CREATE TABLE "ExpenseCategory" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExpenseCategory_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Expense" (
    "id" UUID NOT NULL,
    "categoryId" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paymentMethod" TEXT NOT NULL,
    "reference" TEXT,
    "notes" TEXT,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Expense_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ExpenseCategory_name_key" ON "ExpenseCategory"("name");
CREATE INDEX "ExpenseCategory_active_name_idx" ON "ExpenseCategory"("active", "name");
CREATE INDEX "Expense_date_idx" ON "Expense"("date");
CREATE INDEX "Expense_categoryId_date_idx" ON "Expense"("categoryId", "date");

ALTER TABLE "Expense" ADD CONSTRAINT "Expense_categoryId_fkey"
  FOREIGN KEY ("categoryId") REFERENCES "ExpenseCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Expense" ADD CONSTRAINT "Expense_createdById_fkey"
  FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The starting headings. Ids are derived from the name (`md5(name)::uuid`),
-- which needs no extension and is stable across environments, matching how the
-- units migration seeded its own set.
INSERT INTO "ExpenseCategory" ("id", "name", "active", "createdAt", "updatedAt")
SELECT md5(lower(name))::uuid, name, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM (VALUES
  ('Shop rent'),
  ('Electricity'),
  ('Salaries'),
  ('Transport'),
  ('Repairs & maintenance'),
  ('Packing & stationery'),
  ('Phone & internet'),
  ('Refreshments'),
  ('Other')
) AS defaults(name)
ON CONFLICT ("name") DO NOTHING;
