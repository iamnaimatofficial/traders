/**
 * The named periods a shop asks for, in one place.
 *
 * Shared by the date-range picker's own preset list and by any toolbar that
 * offers the same ranges as chips, so "This month" cannot come to mean one thing
 * in the calendar and another beside it.
 *
 * Everything here works in local calendar days. A range is submitted as two
 * `yyyy-mm-dd` strings and the server resolves both against the business time
 * zone, which is what makes "today" cover the hours the shop actually traded.
 */

/** `Date` → `yyyy-mm-dd`, read in local time so the day is the one that was picked. */
export function toIsoDate(date: Date | undefined): string {
  if (!date) return '';
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * `yyyy-mm-dd` → local midnight.
 *
 * `new Date('2026-06-01')` parses as UTC midnight, which in any zone behind UTC
 * is the previous day — the calendar would highlight 31 May for a range the user
 * set to 1 June. The parts are passed separately so the date stays local.
 */
export function fromIsoDate(value: string): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return undefined;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function startOfMonth(date: Date, monthsAgo = 0) {
  return new Date(date.getFullYear(), date.getMonth() - monthsAgo, 1);
}

function endOfMonth(date: Date, monthsAgo = 0) {
  return new Date(date.getFullYear(), date.getMonth() - monthsAgo + 1, 0);
}

function daysAgo(date: Date, days: number) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - days);
}

/** Monday. A trading week that started yesterday is not "this week" to a shopkeeper. */
function startOfWeek(date: Date) {
  // getDay() is 0 on Sunday, which is 6 days into a Monday-based week.
  return daysAgo(date, (date.getDay() + 6) % 7);
}

export interface RangePreset {
  label: string;
  from: Date;
  to: Date;
}

/**
 * The ranges a shop actually asks for. "Last 7 days" includes today, so it is
 * six days back rather than seven — a week's trade ending now.
 */
export function rangePresets(today: Date): RangePreset[] {
  return [
    { label: 'Today', from: today, to: today },
    { label: 'Yesterday', from: daysAgo(today, 1), to: daysAgo(today, 1) },
    { label: 'This week', from: startOfWeek(today), to: today },
    { label: 'Last 7 days', from: daysAgo(today, 6), to: today },
    { label: 'Last 30 days', from: daysAgo(today, 29), to: today },
    { label: 'This month', from: startOfMonth(today), to: today },
    { label: 'Last month', from: startOfMonth(today, 1), to: endOfMonth(today, 1) },
    { label: 'This year', from: new Date(today.getFullYear(), 0, 1), to: today },
  ];
}
