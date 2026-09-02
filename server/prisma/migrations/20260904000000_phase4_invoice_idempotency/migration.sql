-- Phase 4 — sales invoices.
--
-- "clientRequestId" makes invoice creation idempotent. The browser generates one
-- identifier per invoice being drafted and sends it with the request; a retry
-- after a dropped connection, or a double-submitted form, carries the same value
-- and returns the invoice already posted rather than selling the stock twice.
--
-- Nullable because invoices created by other means (imports, future integrations)
-- have no client request behind them; the unique index ignores NULLs.
ALTER TABLE "Invoice" ADD COLUMN "clientRequestId" UUID;

CREATE UNIQUE INDEX "Invoice_clientRequestId_key" ON "Invoice" ("clientRequestId");
