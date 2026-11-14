/**
 * How an invoice was paid, as a tag reads it.
 *
 * Read from the invoice itself rather than stored: a cancelled invoice is
 * Cancelled whatever was paid on it; otherwise nothing on credit is Paid, all
 * of it on credit is On credit, and anything between is Part paid. The tone is
 * the Badge tone for that meaning (emerald paid, indigo part paid, amber
 * credit, rose cancelled).
 */
export type PaymentTagLabel = 'Paid' | 'Part paid' | 'On credit' | 'Cancelled' | 'Draft';
export type PaymentTagTone = 'success' | 'info' | 'warning' | 'danger' | 'neutral';

export interface PaymentTag {
  label: PaymentTagLabel;
  tone: PaymentTagTone;
}

export function paymentTag(invoice: { status: string; total: string; creditAmount: string }): PaymentTag {
  if (invoice.status === 'CANCELLED') return { label: 'Cancelled', tone: 'danger' };
  if (invoice.status === 'DRAFT') return { label: 'Draft', tone: 'neutral' };

  // Comparisons of the server's own figures, not arithmetic on them.
  const credit = Number(invoice.creditAmount);
  const total = Number(invoice.total);
  if (!(credit > 0)) return { label: 'Paid', tone: 'success' };
  if (credit >= total) return { label: 'On credit', tone: 'warning' };
  return { label: 'Part paid', tone: 'info' };
}
