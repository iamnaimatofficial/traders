-- Automatic sending of new invoices.
--
-- Additive. Settings default to off, and a missing settings row means off, so a
-- deployment that never visits the WhatsApp settings behaves exactly as before.

CREATE TABLE "WhatsAppSettings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "autoSendInvoices" BOOLEAN NOT NULL DEFAULT false,
    "autoSendInvoicesSince" TIMESTAMPTZ(3),
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "updatedByName" TEXT,

    CONSTRAINT "WhatsAppSettings_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "WhatsAppMessage"
  ADD COLUMN "automatic" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "expiresAt" TIMESTAMPTZ(3);
