-- Phase 8 — units of measure, multi-unit products, line discounts.
--
-- Three changes, applied so that every existing row stays valid:
--
--   1. Units become reference data. `Product.unit` was free text; it becomes a
--      foreign key to a new `Unit` table, seeded from every distinct name the
--      catalogue already uses plus a standard set the shop can deactivate.
--      Ids for the seeded rows are derived from the name (`md5(name)::uuid`),
--      which needs no extension and is stable across environments.
--
--   2. A product may sell in more than one unit. `ProductUnit` holds each
--      extra unit with its conversion to the base unit, its own prices and an
--      optional barcode. Stock stays one figure in the base unit.
--
--   3. Invoice lines snapshot their unit, conversion and base quantity, carry
--      a line subtotal and a line discount, and the invoice carries the sum of
--      those discounts. Existing lines are backfilled as one base unit each with
--      no discount, so historical documents render exactly as they did.

-- 1. Units --------------------------------------------------------------------

CREATE TYPE "LineDiscountType" AS ENUM ('AMOUNT', 'PERCENT');

CREATE TABLE "Unit" (
  "id"        UUID         NOT NULL,
  "name"      TEXT         NOT NULL,
  "active"    BOOLEAN      NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Unit_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Unit_name_key" ON "Unit"("name");

-- Every unit the catalogue already refers to, so no product is left without one.
INSERT INTO "Unit" ("id", "name", "active", "createdAt", "updatedAt")
SELECT md5(lower(trim("unit")))::uuid, trim("unit"), true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM (SELECT DISTINCT "unit" FROM "Product" WHERE trim("unit") <> '') AS used
ON CONFLICT ("name") DO NOTHING;

-- The standard set. Names are the short forms printed on documents.
INSERT INTO "Unit" ("id", "name", "active", "createdAt", "updatedAt")
SELECT md5(lower(name))::uuid, name, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM (VALUES ('pcs'), ('pkt'), ('box'), ('bundle'), ('ctn'), ('dozen'), ('kg'), ('g'), ('ltr'), ('btl'), ('bag')) AS standard(name)
ON CONFLICT ("name") DO NOTHING;

ALTER TABLE "Product" ADD COLUMN "baseUnitId" UUID;

UPDATE "Product" p
SET "baseUnitId" = u."id"
FROM "Unit" u
WHERE u."name" = trim(p."unit");

-- A product whose unit was blank (the column allowed it) falls back to pieces.
UPDATE "Product"
SET "baseUnitId" = (SELECT "id" FROM "Unit" WHERE "name" = 'pcs')
WHERE "baseUnitId" IS NULL;

ALTER TABLE "Product" ALTER COLUMN "baseUnitId" SET NOT NULL;
ALTER TABLE "Product" DROP COLUMN "unit";

CREATE INDEX "Product_baseUnitId_idx" ON "Product"("baseUnitId");

ALTER TABLE "Product"
  ADD CONSTRAINT "Product_baseUnitId_fkey"
  FOREIGN KEY ("baseUnitId") REFERENCES "Unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 2. Additional selling units ----------------------------------------------

CREATE TABLE "ProductUnit" (
  "id"             UUID          NOT NULL,
  "productId"      UUID          NOT NULL,
  "unitId"         UUID          NOT NULL,
  "conversion"     DECIMAL(14,3) NOT NULL,
  "sellingPrice"   DECIMAL(14,2) NOT NULL,
  "wholesalePrice" DECIMAL(14,2),
  "barcode"        TEXT,
  "createdAt"      TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"      TIMESTAMP(3)  NOT NULL,
  CONSTRAINT "ProductUnit_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProductUnit_barcode_key" ON "ProductUnit"("barcode");
CREATE UNIQUE INDEX "ProductUnit_productId_unitId_key" ON "ProductUnit"("productId", "unitId");
CREATE INDEX "ProductUnit_unitId_idx" ON "ProductUnit"("unitId");

ALTER TABLE "ProductUnit"
  ADD CONSTRAINT "ProductUnit_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProductUnit"
  ADD CONSTRAINT "ProductUnit_unitId_fkey"
  FOREIGN KEY ("unitId") REFERENCES "Unit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 3. Invoice lines ----------------------------------------------------------

ALTER TABLE "Invoice" ADD COLUMN "itemDiscount" DECIMAL(14,2) NOT NULL DEFAULT 0;

ALTER TABLE "InvoiceItem"
  ADD COLUMN "unitName"      TEXT,
  ADD COLUMN "conversion"    DECIMAL(14,3) NOT NULL DEFAULT 1,
  ADD COLUMN "baseQuantity"  DECIMAL(14,3),
  ADD COLUMN "lineSubtotal"  DECIMAL(14,2),
  ADD COLUMN "discountType"  "LineDiscountType" NOT NULL DEFAULT 'AMOUNT',
  ADD COLUMN "discountValue" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "discount"      DECIMAL(14,2) NOT NULL DEFAULT 0;

-- Historical lines were sold in the product's base unit with no line discount.
UPDATE "InvoiceItem" item
SET "unitName"     = u."name",
    "baseQuantity" = item."quantity",
    "lineSubtotal" = item."lineTotal"
FROM "Product" p
JOIN "Unit" u ON u."id" = p."baseUnitId"
WHERE p."id" = item."productId";

ALTER TABLE "InvoiceItem"
  ALTER COLUMN "unitName"     SET NOT NULL,
  ALTER COLUMN "baseQuantity" SET NOT NULL,
  ALTER COLUMN "lineSubtotal" SET NOT NULL;
