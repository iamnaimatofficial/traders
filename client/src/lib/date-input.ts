import { fromIsoDate, toIsoDate } from './date-ranges';

/**
 * Typed dates, in and out.
 *
 * A date box in this app is a text field with a calendar beside it: a counter
 * types a date straight in, and anyone else points at it. The text is written day
 * first, `15-12-2026`, the way the shop writes it everywhere else, and read back
 * leniently — a different separator, no separator at all, a two-digit year or the
 * `2026-12-15` the browser's own date box used to take all mean the same day.
 *
 * Everything inside the app still passes dates around as `yyyy-mm-dd` strings.
 */

/** The earliest and latest year a typed date may name; outside is a slip of the keys. */
const FIRST_YEAR = 1900;
const LAST_YEAR = 2100;

/** `2026-12-15` → `15-12-2026`. Empty for nothing, or for something that is not a date. */
export function formatDateInput(iso: string): string {
  const date = fromIsoDate(iso);
  // `fromIsoDate` rolls an unreal date over (`2026-13-45` becomes February 2027), so
  // a round trip is what proves the text named a day.
  if (!date || toIsoDate(date) !== iso) return '';
  return `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;
}

function realDate(year: number, month: number, day: number): string | null {
  if (year < FIRST_YEAR || year > LAST_YEAR) return null;
  const date = new Date(year, month - 1, day);
  // Constructing `31 Feb` gives 3 March; a date that moved is a date that was not there.
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return toIsoDate(date);
}

/** A two-digit year: 00–49 are this century, 50–99 the last. */
const fullYear = (year: string) => (year.length === 2 ? (Number(year) < 50 ? 2000 : 1900) + Number(year) : Number(year));

/**
 * What was typed, as `yyyy-mm-dd`, or `null` when it is not a real day.
 *
 * `null` rather than a best guess: a date saved on a slip of the keys is a wrong
 * record, while a field that will not take it is one more look at the screen.
 */
export function parseDateInput(text: string): string | null {
  const value = text.trim();
  if (!value) return null;

  // Year first, the shape the browser's own date box used: 2026-12-15, 2026/12/15.
  const yearFirst = /^(\d{4})[-/.\s](\d{1,2})[-/.\s](\d{1,2})$/.exec(value);
  if (yearFirst) return realDate(Number(yearFirst[1]), Number(yearFirst[2]), Number(yearFirst[3]));

  // Day first, with any one separator, and a two or four digit year.
  const dayFirst = /^(\d{1,2})[-/.\s](\d{1,2})[-/.\s](\d{4}|\d{2})$/.exec(value);
  if (dayFirst) return realDate(fullYear(dayFirst[3] as string), Number(dayFirst[2]), Number(dayFirst[1]));

  // Nothing between the digits: 15122026.
  const compact = /^(\d{2})(\d{2})(\d{4})$/.exec(value);
  if (compact) return realDate(Number(compact[3]), Number(compact[2]), Number(compact[1]));

  return null;
}

/** Whether `iso` falls between `min` and `max`, either end included; an empty end is no end. */
export function isWithin(iso: string, min?: string, max?: string): boolean {
  // `yyyy-mm-dd` sorts as text in the same order as it does as dates.
  if (min && iso < min) return false;
  if (max && iso > max) return false;
  return true;
}
