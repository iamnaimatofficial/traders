import { useQuery } from '@tanstack/react-query';
import { fromIsoDate, toIsoDate } from '@/lib/date-ranges';
import { bookingSummaryQueryKey, fetchBookingDaySummary } from './bookings.api';

/** Every day at once, rather than one. */
export const ALL_DAYS = 'all';
export type Day = string;

/**
 * Today as the shop counts it, as `YYYY-MM-DD`.
 *
 * The office, the reports and the server all count a day in the shop's time zone,
 * so "today" must be that day even on a phone set to another zone. Until the
 * shop's zone is known it is the phone's own.
 */
export function shopToday(timeZone?: string, now: Date = new Date()): string {
  try {
    // The Canadian English format is the one that writes a date as year-month-day.
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  } catch {
    return toIsoDate(now);
  }
}

/** The day before a `YYYY-MM-DD` day, in the same form. */
export function dayBefore(today: string): string {
  const date = fromIsoDate(today) ?? new Date();
  return toIsoDate(new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1));
}

/**
 * The figures for one day; not asked for while every day is showing.
 * `everyone` adds up every booker's orders, which only the office may see.
 */
export function useDaySummary(day: Day, options: { whose?: 'mine' | 'everyone'; refetchInterval?: number } = {}) {
  const { whose = 'mine', refetchInterval } = options;
  return useQuery({
    queryKey: bookingSummaryQueryKey(day, whose),
    queryFn: ({ signal }) => fetchBookingDaySummary(day, signal, whose),
    enabled: day !== ALL_DAYS,
    refetchInterval,
  });
}
