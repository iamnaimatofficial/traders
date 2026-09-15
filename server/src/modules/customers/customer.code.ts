/**
 * Customer codes — the human-readable customer number printed on an invoice.
 *
 * The prefix is fixed rather than configurable. `invoicePrefix` is a shop's
 * choice because the invoice book is a document series the shop owns; a
 * customer code is an internal handle, and one shop-wide format means a code
 * read down the phone is unambiguous without first asking which prefix this
 * deployment uses.
 */
export const CUSTOMER_CODE_PREFIX = 'C-';

/** Formats a sequential customer number, e.g. `C-000123`. */
export function formatCustomerCode(sequence: number): string {
  return `${CUSTOMER_CODE_PREFIX}${String(sequence).padStart(6, '0')}`;
}
