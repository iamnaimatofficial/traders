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
