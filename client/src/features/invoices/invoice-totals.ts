import type { LineDiscountType } from './invoices.api';

/**
 * Display-only invoice arithmetic.
 *
 * Mirrors the server's calculation — each line rounded to two places, then
 * summed — so the figures the operator watches while typing match the ones that
 * are eventually stored. Nothing here is ever sent back as a total: the server
 * recomputes everything from the items and its own product data, and its result
 * is what is persisted.
 *
 * Rounding to whole cents at every step keeps the visible figures free of
 * floating-point residue such as 376.50000000000006.
 *
 * The hierarchy, shared with the server and the printed document:
 *
 *   line subtotal  = quantity × unit price
 *   line discount  = a percentage of the line subtotal, or a fixed amount
 *   line total     = line subtotal − line discount
 *   subtotal       = Σ line subtotals
 *   item discount  = Σ line discounts
 *   total          = subtotal − item discount − invoice discount
 */

export interface TotalsInput {
  productId?: string;
  unitId?: string;
  quantity?: string;
  unitPrice?: string;
  discountType?: LineDiscountType | string;
  discountValue?: string;
}

export interface DisplayLine {
  subtotal: string;
  discount: string;
  total: string;
}

export interface DisplayTotals {
  /** Per-line figures, aligned with the input array so a row can show its own. */
  lines: DisplayLine[];
  subtotal: string;
  itemDiscount: string;
  discount: string;
  total: string;
  paidAmount: string;
  creditAmount: string;
}

/** Parses a form value, treating blanks and malformed input as zero. */
function parse(value: string | undefined): number {
  if (!value) return 0;
  const parsed = Number(value.trim());
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/** Rounds to whole cents and returns the value as an integer count of cents. */
function cents(value: number): number {
  return Math.round(value * 100);
}

function fromCents(value: number): string {
  return (value / 100).toFixed(2);
}

function lineOf(item: TotalsInput): { subtotal: number; discount: number; total: number } {
  const subtotal = cents(parse(item.quantity) * parse(item.unitPrice));
  const value = parse(item.discountValue);

  // Clamped to what the server would accept, so a row never shows a negative
  // total while the operator is midway through typing.
  const discount =
    item.discountType === 'PERCENT'
      ? Math.min(Math.round((subtotal * Math.min(value, 100)) / 100), subtotal)
      : Math.min(cents(value), subtotal);

  return { subtotal, discount, total: subtotal - discount };
}

export function computeTotals(
  items: readonly TotalsInput[],
  discountInput: string,
  paidInput: string,
): DisplayTotals {
  const lines = items.map(lineOf);
  const subtotalCents = lines.reduce((sum, line) => sum + line.subtotal, 0);
  const itemDiscountCents = lines.reduce((sum, line) => sum + line.discount, 0);
  const afterItems = subtotalCents - itemDiscountCents;

  const discountCents = Math.min(cents(parse(discountInput)), afterItems);
  const totalCents = afterItems - discountCents;
  const paidCents = Math.min(cents(parse(paidInput)), totalCents);

  return {
    lines: lines.map((line) => ({
      subtotal: fromCents(line.subtotal),
      discount: fromCents(line.discount),
      total: fromCents(line.total),
    })),
    subtotal: fromCents(subtotalCents),
    itemDiscount: fromCents(itemDiscountCents),
    discount: fromCents(discountCents),
    total: fromCents(totalCents),
    paidAmount: fromCents(paidCents),
    creditAmount: fromCents(totalCents - paidCents),
  };
}
