/**
 * Checks for what a person types into a payroll title or amount box.
 *
 * Browser-side convenience only: the server checks every one of these again and is
 * the authority. They exist so the person is told what is wrong beside the box,
 * instead of after a round trip.
 */

/** Null when the title is acceptable, otherwise what to tell the person. */
export function validateTitle(value: string): string | null {
  const title = value.trim();
  if (title.length < 2) return 'Enter a title of at least 2 characters.';
  if (title.length > 80) return 'Keep the title to 80 characters.';
  return null;
}

/** Null when the amount is above zero with at most two decimal places. */
export function validateAmount(value: string): string | null {
  const amount = value.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(amount)) return 'Enter an amount, like 2500 or 2500.50.';
  if (Number(amount) <= 0) return 'Enter an amount above zero.';
  return null;
}
