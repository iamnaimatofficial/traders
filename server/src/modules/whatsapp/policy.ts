import { dayRange } from '../../utils/date-range.js';

/**
 * How carefully the shop sends.
 *
 * WhatsApp does not publish the rules an unofficial client has to stay inside, so
 * these are deliberately conservative: they make the account behave like a person
 * with a phone, not a program with a list. They live in one place so they can be
 * tuned — and, for the ones a shop may reasonably want to change, moved into
 * settings — without hunting through the sending code.
 */
export const POLICY = {
  /** The pause between one send and the next, chosen at random inside this range. */
  gapMinMs: 4_000,
  gapMaxMs: 10_000,
  /** Messages sent per shop day. Resets at the shop's midnight. */
  dailyCap: 200,
  /** The hours messages may go out, in the shop's time zone: from `start`, up to but not including `end`. */
  windowStartHour: 9,
  windowEndHour: 20,
  /** Tries for one message, counting the first. */
  maxAttempts: 3,
  /** The wait before try 2, and before try 3. */
  retryDelaysMs: [60_000, 5 * 60_000],
  /** A message claimed this long ago and never finished was interrupted by the process dying. */
  staleSendingMs: 10 * 60_000,
  /** How long a "this number has WhatsApp" answer is trusted, and a "does not" answer. */
  registeredTtlMs: 30 * 24 * 60 * 60_000,
  unregisteredTtlMs: 7 * 24 * 60 * 60_000,
} as const;

/** A random gap, so the rhythm of sending is not a metronome. */
export function randomGapMs(random: () => number = Math.random): number {
  return POLICY.gapMinMs + Math.floor(random() * (POLICY.gapMaxMs - POLICY.gapMinMs + 1));
}

/** The wait before the next try, given how many have been made. */
export function retryDelayMs(attemptsMade: number): number {
  const index = Math.min(Math.max(attemptsMade - 1, 0), POLICY.retryDelaysMs.length - 1);
  return POLICY.retryDelaysMs[index] ?? POLICY.retryDelaysMs[POLICY.retryDelaysMs.length - 1] ?? 60_000;
}

/** The hour of day (0–23) it currently is in a time zone. */
export function hourInZone(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone }).formatToParts(instant);
  return Number(parts.find((part) => part.type === 'hour')?.value ?? '0');
}

/** Whether messages may go out right now. */
export function isInsideSendingWindow(instant: Date, timeZone: string): boolean {
  const hour = hourInZone(instant, timeZone);
  return hour >= POLICY.windowStartHour && hour < POLICY.windowEndHour;
}

/** When the sending window next opens, for telling a person when a held message will go. */
export function nextWindowOpen(instant: Date, timeZone: string): Date {
  if (isInsideSendingWindow(instant, timeZone)) return instant;
  const today = dayRange(instant, timeZone);
  const opensToday = new Date(today.start.getTime() + POLICY.windowStartHour * 3_600_000);
  if (opensToday.getTime() > instant.getTime()) return opensToday;
  return new Date(today.end.getTime() + POLICY.windowStartHour * 3_600_000);
}

/** The shop day containing an instant, as a half-open UTC range. */
export function shopDay(instant: Date, timeZone: string) {
  return dayRange(instant, timeZone);
}
