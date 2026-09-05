-- Stock may never go negative.
--
-- The rule is already enforced in `postStockTransaction`, atomically, under the
-- product row lock — that check is the one users actually meet, and it produces
-- a readable error naming the shortfall. This constraint is the backstop beneath
-- it: a seed, a migration, a repair script or a future service that writes
-- `currentStock` without going through the stock service cannot leave the
-- catalogue in a state the business rules say is impossible.
--
-- Written by hand because Prisma's schema language cannot express a CHECK
-- constraint. It is therefore invisible to `schema.prisma` and lives only here.
ALTER TABLE "Product"
    ADD CONSTRAINT "Product_currentStock_non_negative" CHECK ("currentStock" >= 0);
