-- Customer codes and the invoice SKU switch.
--
-- `Customer.code` is a human-readable customer number for the printed invoice.
-- Existing rows are numbered in creation order so the oldest customer gets the
-- lowest code, which is what a shop expects when it first sees the column, and
-- the Business counter is advanced past everything issued here so the next
-- customer created by the application cannot collide with a backfilled code.
--
-- The column is added nullable, filled, and only then made NOT NULL: a NOT NULL
-- column with no default cannot be added to a table that already has rows.

ALTER TABLE "Business" ADD COLUMN "nextCustomerNumber" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "Business" ADD COLUMN "invoiceShowSku" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "Customer" ADD COLUMN "code" TEXT;

WITH numbered AS (
  SELECT id, ROW_NUMBER() OVER (ORDER BY "createdAt", id) AS sequence
  FROM "Customer"
)
UPDATE "Customer" AS c
SET "code" = 'C-' || LPAD(numbered.sequence::text, 6, '0')
FROM numbered
WHERE numbered.id = c.id;

-- The counter names the *next* code to issue, and the application uses the
-- pre-increment value, so it is one past the highest sequence just written.
UPDATE "Business" SET "nextCustomerNumber" = (SELECT COUNT(*) + 1 FROM "Customer");

ALTER TABLE "Customer" ALTER COLUMN "code" SET NOT NULL;

CREATE UNIQUE INDEX "Customer_code_key" ON "Customer"("code");
