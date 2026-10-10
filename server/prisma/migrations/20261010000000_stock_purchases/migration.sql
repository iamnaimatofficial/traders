-- A stock entry can now be a purchase: it may carry what it cost and who it was
-- bought from. Both are optional, so every existing way of recording stock
-- (and any older build still running against this database) keeps working.

-- AlterTable
ALTER TABLE "StockTransaction"
  ADD COLUMN "unitCost" DECIMAL(14,2),
  ADD COLUMN "totalCost" DECIMAL(14,2),
  ADD COLUMN "supplierId" UUID,
  ADD COLUMN "costEstimated" BOOLEAN NOT NULL DEFAULT false;

-- AddForeignKey
ALTER TABLE "StockTransaction" ADD CONSTRAINT "StockTransaction_supplierId_fkey"
  FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateIndex
CREATE INDEX "StockTransaction_supplierId_createdAt_idx" ON "StockTransaction"("supplierId", "createdAt");

-- ---------------------------------------------------------------------------
-- Backfill: existing stock entries become purchases.
--
-- What this does NOT know is what was paid. Entries recorded before this
-- migration carried no cost and no supplier, so the figure written here is the
-- product's cost price as it stands now, times the unit the entry was made in —
-- an estimate, and every row it touches is flagged `costEstimated` so no report
-- or screen can present it as a real price.
--
-- What this deliberately leaves alone:
--   * Opening stock. It is the starting position, not something bought in a
--     period; counting it as a purchase would inflate every purchases figure.
--   * Supplier balances. Nothing is posted to any ledger. Shops that recorded
--     goods received as a manual adjustment on the supplier already have that
--     money in their balance, and posting it again would owe it twice.
--   * Product cost prices and every past invoice line. Profit is not rewritten.
--
-- Only IN entries are touched; `ENTRY` is always IN, the filter is belt and braces.
-- ---------------------------------------------------------------------------
UPDATE "StockTransaction" st
SET
  "unitCost"      = ROUND(p."purchasePrice" * st."conversion", 2),
  "totalCost"     = ROUND(st."enteredQuantity" * ROUND(p."purchasePrice" * st."conversion", 2), 2),
  "costEstimated" = true
FROM "Product" p
WHERE p."id" = st."productId"
  AND st."movementType" = 'ENTRY'
  AND st."direction" = 'IN'
  AND st."unitCost" IS NULL;

-- ---------------------------------------------------------------------------
-- Purchase fields exist only on an ENTRY, and only together: a cost without a
-- total, or a supplier on a sale, is a row the application could not have
-- written. Prisma cannot express CHECK constraints and does not see them when
-- it compares the schema, so this survives `migrate dev` but would not be
-- recreated from the schema file — it lives here and in the tests.
--
-- Added after the backfill so the rows it just wrote are checked too.
-- ---------------------------------------------------------------------------
ALTER TABLE "StockTransaction" ADD CONSTRAINT "StockTransaction_purchase_fields_check" CHECK (
  (
    "unitCost" IS NULL AND "totalCost" IS NULL AND "supplierId" IS NULL AND NOT "costEstimated"
  )
  OR (
    "movementType" = 'ENTRY'
    AND "unitCost" IS NOT NULL AND "totalCost" IS NOT NULL
    AND "unitCost" >= 0 AND "totalCost" >= 0
  )
);
