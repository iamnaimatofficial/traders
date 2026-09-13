/**
 * Presentation formatting for documents and exports.
 *
 * Every function here takes the canonical decimal *string* the API already
 * produces and returns another string. Nothing is parsed into a JavaScript
 * number on the way: `Number('12345678901.55')` is already imprecise, and a
 * printed invoice is the last place that should be discovered.
 */

/** Inserts thousand separators into a run of digits. */
function group(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Splits a decimal string into sign, integer digits and fraction digits. */
function parts(value: string): { sign: string; whole: string; fraction: string } {
  const trimmed = value.trim();
  const sign = trimmed.startsWith('-') ? '-' : '';
  const unsigned = sign ? trimmed.slice(1) : trimmed;
  const [whole = '0', fraction = ''] = unsigned.split('.');
  return { sign, whole: whole || '0', fraction };
}

/** `1234.5` → `1,234.50`. Always two places, the way money is stored. */
export function formatMoney(value: string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  const { sign, whole, fraction } = parts(value);
  return `${sign}${group(whole)}.${fraction.padEnd(2, '0').slice(0, 2)}`;
}

/**
 * `12.500` → `12.5`, `12.000` → `12`.
 *
 * Quantities are stored with three places but rarely use them; trailing zeros
 * on every line make a stock report harder to scan, not more precise.
 */
export function formatQuantity(value: string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  const { sign, whole, fraction } = parts(value);
  const trimmed = fraction.replace(/0+$/, '');
  return `${sign}${group(whole)}${trimmed ? `.${trimmed}` : ''}`;
}

export function formatNumber(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  return group(String(value));
}

const DATE_OPTIONS: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'short', day: '2-digit' };
const TIME_OPTIONS: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit', hour12: false };

/** A calendar date as it reads in the business time zone. */
export function formatDate(value: Date | string | null | undefined, timeZone: string): string {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', { ...DATE_OPTIONS, timeZone }).format(date);
}

/**
 * `11-09-2026`: the date as one token.
 *
 * Used where a date sits in a narrow cell or beside a label and must never
 * break across two lines — a month name can, and "13 Sept" split from "2026"
 * reads as two different facts. Day first, as the shop writes it.
 */
export function formatDateNumeric(value: Date | string | null | undefined, timeZone: string): string {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone })
    .format(date)
    .replace(/\//g, '-');
}

/** Date and time in the business time zone — used where ordering matters. */
export function formatDateTime(value: Date | string | null | undefined, timeZone: string): string {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', { ...DATE_OPTIONS, ...TIME_OPTIONS, timeZone }).format(date);
}

/**
 * A value formatted according to a report column's declared type.
 *
 * One switch shared by the table, the sheet and the PDF, so the three renderings
 * of a report cannot format the same column three different ways.
 */
export function formatByType(
  value: string | number | null | undefined,
  format: 'text' | 'money' | 'quantity' | 'number' | 'date' | 'datetime',
  timeZone: string,
): string {
  switch (format) {
    case 'money':
      return formatMoney(value === null || value === undefined ? null : String(value));
    case 'quantity':
      return formatQuantity(value === null || value === undefined ? null : String(value));
    case 'number':
      return formatNumber(value);
    case 'date':
      return formatDate(value as string | null, timeZone);
    case 'datetime':
      return formatDateTime(value as string | null, timeZone);
    default:
      return value === null || value === undefined ? '' : String(value);
  }
}

/** Filenames for downloads: no separators, no characters a header dislikes. */
export function safeSlug(value: string, fallback = 'document'): string {
  const cleaned = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || fallback;
}
