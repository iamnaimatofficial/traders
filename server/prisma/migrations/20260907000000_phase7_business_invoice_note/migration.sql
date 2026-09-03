-- Phase 7 — invoice document.
--
-- The printed invoice carries a standing note beneath the items ("check the
-- stock and amount on the spot…") that the customer signs against. It is a
-- business setting rather than a constant in the template so the wording can be
-- changed — or translated — without a release.
--
-- Nullable with a default: existing installations get the standard wording,
-- and clearing the field in settings prints no note at all.
ALTER TABLE "Business" ADD COLUMN "invoiceNote" TEXT DEFAULT 'Please check the stock and amount against this bill on the spot. The distributor will not be responsible for any shortage afterwards.';
