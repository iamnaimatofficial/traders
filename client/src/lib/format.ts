/**
 * Display formatting.
 *
 * These helpers format values for reading only. Every monetary figure shown by
 * the app is calculated on the server and arrives as a decimal string; nothing
 * here recomputes a total, and no display value is ever sent back as input.
 */

/** One formatter per currency: building an `Intl.NumberFormat` is far costlier than using one. */
const moneyFormatters = new Map<string, Intl.NumberFormat>();

function moneyFormatter(currency: string): Intl.NumberFormat {
  let formatter = moneyFormatters.get(currency);
  if (!formatter) {
    formatter = new Intl.NumberFormat('en-PK', {
      style: 'currency',
      currency,
      currencyDisplay: 'narrowSymbol',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    moneyFormatters.set(currency, formatter);
  }
  return formatter;
}

/** A server decimal as a finite number, or null when there is nothing to show. */
function amountOf(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const amount = typeof value === 'string' ? Number(value) : value;
  return Number.isFinite(amount) ? amount : null;
}

/** Formats a server decimal string as currency, without re-deriving the amount. */
export function formatMoney(value: string | number | null | undefined, currency = 'PKR'): string {
  const amount = amountOf(value);
  if (amount === null) return '—';

  return (
    moneyFormatter(currency)
      .format(amount)
      // Intl may fall back to the ISO code for less common currencies; a plain
      // prefix reads better than "PKR 1,200.00 PKR".
      .replace(/\u00a0/g, ' ')
  );
}

/** The pieces of a formatted amount: what `MoneyText` sets at different sizes. */
export interface MoneyParts {
  sign: string;
  /** The currency symbol, "Rs". */
  prefix: string;
  /** The rupees, with their grouping commas. */
  whole: string;
  /** The decimal point and the paisa. */
  fraction: string;
}

/**
 * An amount split by the same formatter `formatMoney` uses, so the two can
 * never disagree on a digit. Built from `formatToParts` rather than by cutting
 * up a formatted string, which would break on any locale that orders the parts
 * differently. Spaces between the pieces are dropped; the layout draws them.
 */
export function moneyParts(value: string | number | null | undefined, currency = 'PKR'): MoneyParts | null {
  const amount = amountOf(value);
  if (amount === null) return null;

  const parts: MoneyParts = { sign: '', prefix: '', whole: '', fraction: '' };
  for (const part of moneyFormatter(currency).formatToParts(amount)) {
    if (part.type === 'minusSign') parts.sign += part.value;
    else if (part.type === 'currency') parts.prefix += part.value;
    else if (part.type === 'integer' || part.type === 'group') parts.whole += part.value;
    else if (part.type === 'decimal' || part.type === 'fraction') parts.fraction += part.value;
  }
  return parts;
}

/**
 * A percentage change from the server ("12.0", "-4.3") as a chip shows it:
 * "12%", "4.3%". The sign is dropped because the chip's arrow carries it.
 */
export function formatChange(percent: string): string {
  return `${Number(Math.abs(Number(percent)).toFixed(1))}%`;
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

/** A server percentage ("25.2", "-3.4", "25.0") as a caption shows it: "25.2%", "-3.4%", "25%". */
export function formatPercent(percent: string): string {
  return `${Number(Number(percent).toFixed(1))}%`;
}

const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The month of a local date key, 0–11. */
function monthIndexOf(key: string): number {
  return Number(key.slice(5, 7)) - 1;
}

/**
 * A local date key as the dashboard heads its page: "Saturday 14 November 2026".
 *
 * Built from fixed parts rather than an `Intl` pattern: the punctuation and
 * month abbreviations of a locale's patterns differ between ICU versions (a
 * comma after the weekday, "Sept" for September), and a heading should read
 * the same on every machine.
 */
export function formatLongDateKey(key: string): string {
  return `${weekdayOfKey(key)} ${Number(key.slice(8, 10))} ${MONTHS_LONG[monthIndexOf(key)]} ${key.slice(0, 4)}`;
}

/** The weekday of a local date key: "Saturday". */
export function weekdayOfKey(key: string): string {
  return new Intl.DateTimeFormat('en-GB', { weekday: 'long' }).format(new Date(`${key}T00:00:00`));
}

/** The city of an IANA time zone, as a person says it: `Asia/Karachi` is "Karachi". */
export function timeZoneCity(zone: string): string {
  return (zone.split('/').pop() ?? zone).replaceAll('_', ' ');
}

/** A month key, `2026-08`, as a chart names it: "Aug", or in full, "August 2026". */
export function formatMonthKey(key: string, style: 'short' | 'long' = 'short'): string {
  const index = monthIndexOf(key);
  return style === 'short' ? (MONTHS_SHORT[index] ?? key) : `${MONTHS_LONG[index] ?? key} ${key.slice(0, 4)}`;
}

/** A local date key as an axis names a day or a week: "3 Aug". */
export function formatDayMonthKey(key: string): string {
  return `${Number(key.slice(8, 10))} ${MONTHS_SHORT[monthIndexOf(key)]}`;
}

/** A stretch of days within one month as a caption reads it: "1 to 14 Nov". */
export function formatDayRange(fromKey: string, toKey: string): string {
  return `${Number(fromKey.slice(8, 10))} to ${Number(toKey.slice(8, 10))} ${MONTHS_SHORT[monthIndexOf(toKey)]}`;
}

/** A count with its noun: "1 invoice", "3 invoices". */
export function countOf(count: number, noun: string, plural = `${noun}s`): string {
  return `${count} ${count === 1 ? noun : plural}`;
}
