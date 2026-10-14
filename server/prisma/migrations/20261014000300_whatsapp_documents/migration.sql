-- WhatsApp documents: the outbox can now carry an invoice, an account statement or a
-- balance reminder, not only typed text.
--
-- Additive. A row stores a reference (which invoice, which period), never the
-- document itself: the PDF is rendered at the moment of sending and not kept.

ALTER TYPE "WhatsAppMessageKind" ADD VALUE 'INVOICE';
ALTER TYPE "WhatsAppMessageKind" ADD VALUE 'STATEMENT';
ALTER TYPE "WhatsAppMessageKind" ADD VALUE 'REMINDER';

ALTER TABLE "WhatsAppMessage"
  ADD COLUMN "invoiceId" UUID,
  ADD COLUMN "rangeFrom" TEXT,
  ADD COLUMN "rangeTo" TEXT;

CREATE INDEX "WhatsAppMessage_invoiceId_idx" ON "WhatsAppMessage"("invoiceId");

ALTER TABLE "WhatsAppMessage"
  ADD CONSTRAINT "WhatsAppMessage_invoiceId_fkey"
  FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;
