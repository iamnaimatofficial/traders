/**
 * Display formatting.
 *
 * These helpers format values for reading only. Every monetary figure shown by
 * the app is calculated on the server and arrives as a decimal string; nothing
 * here recomputes a total, and no display value is ever sent back as input.
 */

/** Formats a server decimal string as currency, without re-deriving the amount. */
export function formatMoney(value: string | number | null | undefined, currency = 'PKR'): string {
  if (value === null || value === undefined || value === '') return '—';
  const amount = typeof value === 'string' ? Number(value) : value;
  if (!Number.isFinite(amount)) return '—';

  return new Intl.NumberFormat('en-PK', {
    style: 'currency',
    currency,
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
    .format(amount)
    // Intl may fall back to the ISO code for less common currencies; a plain
    // prefix reads better than "PKR 1,200.00 PKR".
    .replace(/\u00a0/g, ' ');
}

/** Formats a quantity, trimming trailing zeros from the 3-decimal storage format. */
export function formatQuantity(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const amount = typeof value === 'string' ? Number(value) : value;
  if (!Number.isFinite(amount)) return '—';
  return new Intl.NumberFormat('en-PK', { maximumFractionDigits: 3 }).format(amount);
}

export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-PK', { day: '2-digit', month: 'short', year: 'numeric' }).format(date);
}

/**
 * A shop date key, `2026-10-16`, written as `16 Oct 2026`.
 *
 * A key names a calendar day, not a moment. Read as a `Date` it would be midnight UTC,
 * which is still yesterday on a device behind UTC; reading it as local midnight keeps
 * the day the key names whatever the device's zone.
 */
export function formatDateKey(key: string | null | undefined): string {
  if (!key) return '—';
  return formatDate(new Date(`${key}T00:00:00`));
}

/**
 * `11-09-2026`: the date as one token, day first as the shop writes it.
 *
 * For a narrow cell or a line beside a label, where a month name could break
 * across two lines and "13 Sept" split from "2026" reads as two facts.
 */
export function formatDateNumeric(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' })
    .format(date)
    .replace(/\//g, '-');
}

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-PK', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

/** Initials for an avatar placeholder. */
export function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('');
}

/**
 * `part` as a share of `whole`, for a caption such as "62% of sales".
 *
 * Null when there is no whole to be a share of — a card should say nothing then
 * rather than "NaN%" or "0%" of nothing. Two edges are handled so the figure never
 * overstates: a nonzero share under one percent reads "<1%" instead of rounding
 * to a "0%" that looks like none, and a share that falls short of the whole never
 * rounds *up* to "100%", which would read as fully settled when it is not.
 */
export function formatShare(part: string | number, whole: string | number): string | null {
  const total = Number(whole);
  const portion = Number(part);
  if (!Number.isFinite(total) || !Number.isFinite(portion) || total <= 0) return null;

  const percent = (portion / total) * 100;
  if (percent <= 0) return '0%';
  if (percent < 1) return '<1%';

  const rounded = Math.round(percent);
  return `${rounded === 100 && portion < total ? 99 : rounded}%`;
}
