-- Phase 5 — payments and ledgers.
--
-- The per-party indexes already serve a customer's or supplier's own payment
-- history. The combined payment log filters by party kind and orders by date
-- alone, which without this index degrades to a sequential scan plus a sort.
CREATE INDEX "Payment_partyType_date_idx" ON "Payment" ("partyType", "date");

-- "clientRequestId" makes payment recording idempotent, exactly as it does for
-- invoices. Without it a retry after a dropped connection would take the money
-- a second time. Nullable, because payments created alongside an invoice have
-- no separate client request behind them; the unique index ignores NULLs.
ALTER TABLE "Payment" ADD COLUMN "clientRequestId" UUID;

CREATE UNIQUE INDEX "Payment_clientRequestId_key" ON "Payment" ("clientRequestId");
