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
 */

export interface TotalsInput {
  productId?: string;
  quantity?: string;
  unitPrice?: string;
}

export interface DisplayTotals {
  /** Per-line totals, aligned with the input array so a row can show its own. */
  lines: string[];
  subtotal: string;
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

export function computeTotals(
  items: readonly TotalsInput[],
  discountInput: string,
  paidInput: string,
): DisplayTotals {
  const lineCents = items.map((item) => cents(parse(item.quantity) * parse(item.unitPrice)));
  const subtotalCents = lineCents.reduce((sum, line) => sum + line, 0);

  // Both are clamped to the range the server would accept, so the panel never
  // shows a negative total while the operator is midway through typing.
  const discountCents = Math.min(cents(parse(discountInput)), subtotalCents);
  const totalCents = subtotalCents - discountCents;
  const paidCents = Math.min(cents(parse(paidInput)), totalCents);

  return {
    lines: lineCents.map(fromCents),
    subtotal: fromCents(subtotalCents),
    discount: fromCents(discountCents),
    total: fromCents(totalCents),
    paidAmount: fromCents(paidCents),
    creditAmount: fromCents(totalCents - paidCents),
  };
}
