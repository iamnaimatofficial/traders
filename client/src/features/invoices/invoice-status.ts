import type { InvoiceStatus } from './invoices.api';

/**
 * How each invoice status is shown.
 *
 * One table, shared by the list, the detail page and anything else that labels
 * an invoice, so two screens cannot end up calling the same state different
 * things.
 *
 * The tones are chosen to say what the operator should *do*, not to decorate:
 * a posted sale is settled business (success), a cancelled one is a reversal
 * that needs to stand out (danger), and a draft is simply not a sale yet — it
 * gets the neutral tone rather than a warning, because there is nothing wrong
 * with it.
 */
export const INVOICE_STATUS: Record<
  InvoiceStatus,
  { label: string; tone: 'neutral' | 'success' | 'danger' }
> = {
  DRAFT: { label: 'Draft', tone: 'neutral' },
  POSTED: { label: 'Posted', tone: 'success' },
  CANCELLED: { label: 'Cancelled', tone: 'danger' },
};
