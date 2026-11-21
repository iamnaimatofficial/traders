import { unprocessable } from './app-error.js';

/**
 * Timezone-aware date boundaries.
 *
 * Every timestamp in the database is a UTC instant. A question like "what did we
 * sell today" only has an answer once something says which zone the day belongs
 * to, so these helpers turn a business timezone plus a moment into the pair of
 * UTC instants that bound it. Queries then compare instants to instants, which
 * is the only comparison that is unambiguous.
 *
 * Deliberately pure and free of database access: the boundary arithmetic is the
 * part most likely to be subtly wrong, and this way it can be tested directly
 * against known instants rather than inferred from query results.
 */

export interface DateRange {
  /** Inclusive lower bound, as a UTC instant. */
  start: Date;
  /** Exclusive upper bound, as a UTC instant. */
  end: Date;
}

/** Throws unless the string is a zone this runtime recognises. */
export function assertValidTimeZone(timeZone: string): void {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
  } catch {
    throw unprocessable(`"${timeZone}" is not a recognised time zone.`, {
      fieldErrors: { timezone: ['Choose a valid time zone, for example Asia/Karachi.'] },
    });
  }
}

/**
 * The calendar parts of an instant, as seen in a given zone.
 *
 * `Intl` is used rather than manual offset arithmetic because it accounts for
 * daylight saving and for zones whose offset has changed historically.
 *
 * One formatter per zone is kept: building one costs far more than using it, and
 * the recovery status calls this for every ledger entry it reads.
 */
const dateFormatters = new Map<string, Intl.DateTimeFormat>();

function dateFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = dateFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    dateFormatters.set(timeZone, formatter);
  }
  return formatter;
}

function partsInZone(instant: Date, timeZone: string): { year: number; month: number; day: number } {
  const parts = dateFormatter(timeZone).formatToParts(instant);
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value);

  return { year: read('year'), month: read('month'), day: read('day') };
}

/** The offset, in minutes, that `timeZone` was at the given instant. */
function offsetMinutes(instant: Date, timeZone: string): number {
  // Formatting the instant in the target zone and reading it back as if it were
  // UTC yields the shifted wall-clock time; the difference is the offset.
  const asZoned = new Date(instant.toLocaleString('en-US', { timeZone }));
  const asUtc = new Date(instant.toLocaleString('en-US', { timeZone: 'UTC' }));

  // The project bans Math.round in server code to keep floating point out of
  // money. This is clock arithmetic, not currency: the difference is always a
  // whole number of minutes, and rounding only absorbs the sub-second residue
  // that `toLocaleString` drops.
  // eslint-disable-next-line no-restricted-syntax
  return Math.round((asZoned.getTime() - asUtc.getTime()) / 60_000);
}

/**
 * The UTC instant at which a given local calendar day begins in `timeZone`.
 *
 * Resolved in two passes because the offset itself depends on the instant: the
 * first guess picks an offset, and the second confirms it against the instant
 * that guess produced. This is what makes the result correct on the days a zone
 * changes its offset.
 */
export function startOfDayUtc(year: number, month: number, day: number, timeZone: string): Date {
  const naiveUtc = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
  const firstGuess = new Date(naiveUtc - offsetMinutes(new Date(naiveUtc), timeZone) * 60_000);
  return new Date(naiveUtc - offsetMinutes(firstGuess, timeZone) * 60_000);
}

/** The local day containing `instant`, as a UTC half-open range. */
export function dayRange(instant: Date, timeZone: string): DateRange {
  const { year, month, day } = partsInZone(instant, timeZone);
  const start = startOfDayUtc(year, month, day, timeZone);
  const end = startOfDayUtc(year, month, day + 1, timeZone);
  return { start, end };
}

/** The local calendar month containing `instant`, as a UTC half-open range. */
export function monthRange(instant: Date, timeZone: string): DateRange {
  const { year, month } = partsInZone(instant, timeZone);
  const start = startOfDayUtc(year, month, 1, timeZone);
  const end = startOfDayUtc(month === 12 ? year + 1 : year, month === 12 ? 1 : month + 1, 1, timeZone);
  return { start, end };
}

/**
 * The local day `offsetDays` from the day containing `instant`, as a UTC
 * half-open range: `-7` is the same weekday last week. Counted in calendar
 * days through `startOfDayUtc`, so a day on which the zone changes its offset
 * is still exactly one day.
 */
export function localDayOffset(instant: Date, offsetDays: number, timeZone: string): DateRange {
  const { year, month, day } = partsInZone(instant, timeZone);
  return {
    start: startOfDayUtc(year, month, day + offsetDays, timeZone),
    end: startOfDayUtc(year, month, day + offsetDays + 1, timeZone),
  };
}

/**
 * The same stretch of last month as the month so far: from its 1st through the
 * day number of `instant`, capped at that month's last day. On 31 March that
 * is all of February rather than a date that does not exist.
 */
export function previousMonthToDate(instant: Date, timeZone: string): DateRange {
  const { year, month, day } = partsInZone(instant, timeZone);
  const previousYear = month === 1 ? year - 1 : year;
  const previousMonth = month === 1 ? 12 : month - 1;
  // Day 0 of the following month is the last day of this one.
  const daysInPreviousMonth = new Date(Date.UTC(previousYear, previousMonth, 0)).getUTCDate();

  return {
    start: startOfDayUtc(previousYear, previousMonth, 1, timeZone),
    end: startOfDayUtc(previousYear, previousMonth, Math.min(day, daysInPreviousMonth) + 1, timeZone),
  };
}

/**
 * The last `days` local days ending with the one containing `instant`.
 *
 * `days = 1` is today alone, so a 30-day window is 29 days of history plus
 * today rather than 30 days plus today.
 */
export function trailingDaysRange(instant: Date, days: number, timeZone: string): DateRange {
  const { year, month, day } = partsInZone(instant, timeZone);
  return {
    start: startOfDayUtc(year, month, day - (days - 1), timeZone),
    end: startOfDayUtc(year, month, day + 1, timeZone),
  };
}

/**
 * The local calendar date of an instant, as `YYYY-MM-DD`.
 *
 * Used to label chart buckets, so a point sits on the day the shop experienced
 * rather than the day it was in UTC.
 */
export function localDateKey(instant: Date, timeZone: string): string {
  const { year, month, day } = partsInZone(instant, timeZone);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const timeFormatters = new Map<string, Intl.DateTimeFormat>();

/** The local wall-clock time of an instant in `timeZone`, as `HH:mm` on the 24-hour clock. */
export function localTimeKey(instant: Date, timeZone: string): string {
  let formatter = timeFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    timeFormatters.set(timeZone, formatter);
  }
  const parts = formatter.formatToParts(instant);
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? '00';
  return `${read('hour')}:${read('minute')}`;
}

/** Every local date key in a range, in order — used to fill gaps in a series. */
export function enumerateDateKeys(range: DateRange, timeZone: string): string[] {
  const keys: string[] = [];
  const { year, month, day } = partsInZone(range.start, timeZone);

  for (let offset = 0; ; offset += 1) {
    const dayStart = startOfDayUtc(year, month, day + offset, timeZone);
    if (dayStart >= range.end) break;
    keys.push(localDateKey(dayStart, timeZone));

    // Guard against a malformed range spinning forever.
    if (offset > 1000) break;
  }

  return keys;
}

/**
 * The UTC instants that bound a requested span of local calendar dates.
 *
 * Both ends are `yyyy-mm-dd` strings read in `timeZone`, which is what a list
 * filter and a report both receive from the date picker. The result is half-open:
 * `end` is the start of the day *after* `dateTo`, so a sale at 23:59 on the closing
 * day is inside the range. An inclusive end implemented as `<= dateTo` — or as
 * `setHours(23, 59, 59, 999)` in whatever zone the server process happens to run
 * in — silently moves the day boundary by the server's own UTC offset, which is
 * how a screen can disagree with the dashboard about what "today" contains.
 *
 * Either end may be omitted for an open-ended range. The shape is validated by
 * the request schemas before it gets here, so a value that does not parse is
 * simply ignored rather than reported a second time.
 */
export function localDateBounds(
  dateFrom: string | undefined,
  dateTo: string | undefined,
  timeZone: string,
): { start?: Date; end?: Date } {
  const parse = (value: string | undefined): [number, number, number] | undefined => {
    const match = value ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
    return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : undefined;
  };

  const from = parse(dateFrom);
  const to = parse(dateTo);

  return {
    ...(from ? { start: startOfDayUtc(from[0], from[1], from[2], timeZone) } : {}),
    ...(to ? { end: startOfDayUtc(to[0], to[1], to[2] + 1, timeZone) } : {}),
  };
}
