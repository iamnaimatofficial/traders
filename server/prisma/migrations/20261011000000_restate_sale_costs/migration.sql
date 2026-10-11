-- Restate the cost on past sales to the products' current purchase rates.
--
-- A sale copies the product's cost onto its invoice line the moment it is made,
-- and profit is worked out from those copies. That is deliberate: it is what
-- stops a rate change today from rewriting last month's profit. It also means a
-- rate that was entered wrongly and later corrected leaves the wrong cost
-- behind on every sale made while it was wrong. This brings those lines into
-- line with the rates as they stand now, once.
--
-- It is NOT a rule the application applies from here on. From this point a
-- change to a product's rate affects only sales made afterwards, exactly as
-- before. Running this treats today's rates as the true cost of every past
-- sale, so a cost that legitimately moved over time is flattened to its latest
-- value for all of history.

-- AlterTable
ALTER TABLE "InvoiceItem"
  ADD COLUMN "costRestatedFrom" DECIMAL(14,2),
  ADD COLUMN "costRestatedAt" TIMESTAMP(3);

-- ---------------------------------------------------------------------------
-- The restatement.
--
-- The new cost is calculated exactly as a sale calculates it: the product's cost
-- per base unit, times the base units in the unit that was sold, to the cent.
-- A line sold by the carton therefore gets the carton's cost, not the piece's.
--
-- Only lines that actually differ are touched, so a line already on the current
-- rate keeps NULL in both audit columns — "restated" then means exactly that.
-- The previous cost is saved on the line in the same statement; every value on
-- the right of the SET is read from the row as it was before the update.
--
-- Posted invoices only. A cancelled sale is not in any profit figure, and a
-- draft takes the product's cost afresh when it is posted.
-- ---------------------------------------------------------------------------
UPDATE "InvoiceItem" item
SET
  "costRestatedFrom" = item."purchasePrice",
  "costRestatedAt"   = CURRENT_TIMESTAMP,
  "purchasePrice"    = ROUND(p."purchasePrice" * item."conversion", 2)
FROM "Invoice" i, "Product" p
WHERE i."id" = item."invoiceId"
  AND p."id" = item."productId"
  AND i."status" = 'POSTED'
  AND item."purchasePrice" <> ROUND(p."purchasePrice" * item."conversion", 2);

-- To see what this changed, afterwards:
--   SELECT COUNT(*) FROM "InvoiceItem" WHERE "costRestatedFrom" IS NOT NULL;
--
-- To undo it, put every restated line back and clear the marks:
--   UPDATE "InvoiceItem"
--   SET "purchasePrice" = "costRestatedFrom", "costRestatedFrom" = NULL, "costRestatedAt" = NULL
--   WHERE "costRestatedFrom" IS NOT NULL;
