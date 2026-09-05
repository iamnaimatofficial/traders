-- Stock movements record the unit they were entered in.
--
-- Until now a movement stored only a base-unit number, so receiving 50 cartons
-- meant typing 1200 and losing the fact that cartons were ever involved. The
-- three columns mirror `InvoiceItem`, which has carried the same snapshot since
-- multi-unit selling was added: the unit's name, the conversion in force at the
-- time, and what the person actually entered.
--
-- Hand-written rather than generated so the backfill is correct. Every existing
-- movement was, by definition, entered in the product's base unit at a
-- conversion of 1, so `enteredQuantity` equals the quantity already stored and
-- no historical figure changes.

ALTER TABLE "StockTransaction" ADD COLUMN "unitName" TEXT;
ALTER TABLE "StockTransaction" ADD COLUMN "conversion" DECIMAL(14,3) NOT NULL DEFAULT 1;
ALTER TABLE "StockTransaction" ADD COLUMN "enteredQuantity" DECIMAL(14,3);

UPDATE "StockTransaction" st
SET "unitName" = u.name,
    "enteredQuantity" = st.quantity
FROM "Product" p
JOIN "Unit" u ON u.id = p."baseUnitId"
WHERE p.id = st."productId";

-- A movement whose product has somehow gone is not expected — the foreign key
-- restricts deletion — but the columns must end up NOT NULL either way.
UPDATE "StockTransaction" SET "unitName" = '' WHERE "unitName" IS NULL;
UPDATE "StockTransaction" SET "enteredQuantity" = quantity WHERE "enteredQuantity" IS NULL;

ALTER TABLE "StockTransaction" ALTER COLUMN "unitName" SET NOT NULL;
ALTER TABLE "StockTransaction" ALTER COLUMN "enteredQuantity" SET NOT NULL;
