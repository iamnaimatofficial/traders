-- The scan box on New sale, for a barcode scanner. Off by default, so the sale screen
-- stays as it is until a shop turns it on in Settings, Invoicing.
ALTER TABLE "Business" ADD COLUMN "barcodeScanner" BOOLEAN NOT NULL DEFAULT false;
