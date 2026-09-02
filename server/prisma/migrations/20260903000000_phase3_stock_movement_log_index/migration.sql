-- Phase 3 — stock management.
--
-- The per-product history is already served by ("productId", "createdAt"), but
-- the whole-catalogue movement log orders by time alone. Without this index that
-- listing degrades to a sequential scan plus a sort as movement volume grows.
CREATE INDEX "StockTransaction_createdAt_idx" ON "StockTransaction" ("createdAt");
