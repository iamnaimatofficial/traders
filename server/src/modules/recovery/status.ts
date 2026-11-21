import type { LedgerEntryType } from '@prisma/client';
import { localDateKey } from '../../utils/date-range.js';
import { toDecimal } from '../../utils/numeric.js';
import type { RecoverySettingsView } from './recovery-settings.js';

/**
 * A customer's recovery status, computed from their ledger every time and never
 * stored.
 *
 * Payments and returns clear the oldest charges first, so lateness is the age of
 * the oldest unpaid amount. Paying half or more and then buying again restarts the
 * clock from that new invoice. The reminder ladder and the Warning / Needs a visit
 * states are counted in days from the clock date.
 *
 * Pure: no database, no clock. Money is handled in integer paisa and dates as local
 * `YYYY-MM-DD` keys.
 */

export type RecoveryState = 'CLEAR' | 'NOT_DUE' | 'LATE' | 'WARNING' | 'NEEDS_VISIT';

export interface RecoveryEntry {
  id: string;
  type: LedgerEntryType;
  /** Signed, as the ledger stores it: charges positive, payments and returns negative. */
  amount: string;
  createdAt: Date;
  invoiceId: string | null;
}

export interface PauseState {
  paused: boolean;
  resumedAt: Date | null;
}

export type LadderSettings = Pick<
  RecoverySettingsView,
  'agreedDays' | 'reminder2Day' | 'repeatEveryDays' | 'maxReminders' | 'warningDay'
>;

export interface RecoveryStatus {
  balance: string;
  overdueAmount: string;
  clockDate: string | null;
  /** clockDate + agreedDays. */
  dueDate: string | null;
  daysSinceClock: number;
  daysLate: number;
  status: RecoveryState;
  paused: boolean;
  /** The latest ladder step reached; only for LATE and WARNING. */
  ladderStepDue: number | null;
  ladder: { kind: 'MAIN' } | { kind: 'RESUMED'; resumeDate: string } | null;
}

const MS_PER_DAY = 86_400_000;

// ---------------------------------------------------------------------------
// Date keys
// ---------------------------------------------------------------------------

/** Calendar maths in UTC, so a day is always 24 hours whatever the shop's zone does. */
function keyToUtc(dateKey: string): number {
  const [year, month, day] = dateKey.split('-').map(Number) as [number, number, number];
  return Date.UTC(year, month - 1, day);
}

export function addDaysToKey(dateKey: string, days: number): string {
  return new Date(keyToUtc(dateKey) + days * MS_PER_DAY).toISOString().slice(0, 10);
}

export function daysBetweenKeys(from: string, to: string): number {
  return (keyToUtc(to) - keyToUtc(from)) / MS_PER_DAY;
}

const earlierKey = (a: string, b: string) => (a < b ? a : b);

// ---------------------------------------------------------------------------
// The ladder
// ---------------------------------------------------------------------------

/** The day of each step, counted from the clock date. Defaults: 8, 15, 19, 23, 27, 31. */
export function ladderStepDays(s: LadderSettings): number[] {
  const days = [s.agreedDays + 1, s.reminder2Day];
  while (days.length < s.maxReminders) days.push(days[days.length - 1]! + s.repeatEveryDays);
  return days.slice(0, s.maxReminders);
}

/** The date a step falls on, on whichever ladder the status is running. */
export function ladderStepDate(status: RecoveryStatus, s: LadderSettings, step: number): string {
  const stepDay = ladderStepDays(s)[step - 1];
  if (status.clockDate === null || stepDay === undefined) {
    throw new RangeError(`Step ${step} is not on this customer's ladder.`);
  }
  if (status.ladder?.kind === 'RESUMED') {
    return addDaysToKey(status.ladder.resumeDate, (step - 1) * s.repeatEveryDays);
  }
  return addDaysToKey(status.clockDate, stepDay);
}

/** The highest step whose date is on or before today, or 0 before the first. */
function latestStepReached(stepDates: string[], today: string): number {
  return stepDates.filter((date) => date <= today).length;
}

// ---------------------------------------------------------------------------
// Walking the ledger
// ---------------------------------------------------------------------------

interface OpenCharge {
  date: string;
  remaining: number;
}

interface Walk {
  balance: number;
  charges: OpenCharge[];
}

const toPaisa = (amount: string) => toDecimal(amount).mul(100).toNumber();
const formatPaisa = (paisa: number) => toDecimal(String(paisa)).div(100).toFixed(2);

function byLedgerOrder(a: RecoveryEntry, b: RecoveryEntry): number {
  const byTime = a.createdAt.getTime() - b.createdAt.getTime();
  if (byTime !== 0) return byTime;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * A cancelled sale is an INVOICE plus a REVERSAL for the same invoice id. Everything
 * carrying that id sums to zero, so all of it is left out. Today that is the sale
 * and its reversal alone, since cancelling deletes the payment taken on the sale;
 * a sale cancelled before then also carries that payment and a second, positive
 * reversal of it, which cancel out the same way. Any other REVERSAL counts by its
 * sign.
 */
function withoutCancelledSales(entries: RecoveryEntry[]): RecoveryEntry[] {
  const idsOf = (type: LedgerEntryType) =>
    new Set(entries.filter((e) => e.type === type && e.invoiceId !== null).map((e) => e.invoiceId));
  const invoiced = idsOf('INVOICE');
  const reversed = idsOf('REVERSAL');
  return entries.filter((e) => e.invoiceId === null || !(invoiced.has(e.invoiceId) && reversed.has(e.invoiceId)));
}

/** First in, first out: credits clear the oldest charges, and leftover credit pays the next charge. */
function walkLedger(entries: RecoveryEntry[], timeZone: string): Walk {
  let balance = 0;
  let credit = 0;
  let charges: OpenCharge[] = [];
  // A PAYMENT of half or more of what was owed arms the reset; the next INVOICE fires it.
  let resetArmed = false;

  for (const entry of entries) {
    const amount = toPaisa(entry.amount);
    const date = localDateKey(entry.createdAt, timeZone);

    if (entry.type === 'PAYMENT' && balance > 0 && -amount * 2 >= balance) resetArmed = true;
    if (entry.type === 'INVOICE' && resetArmed) {
      charges = charges.map((charge) => ({ ...charge, date }));
      resetArmed = false;
    }

    if (amount > 0) {
      const used = Math.min(credit, amount);
      credit -= used;
      if (amount > used) charges.push({ date, remaining: amount - used });
    } else {
      credit += clearOldest(charges, -amount);
    }
    balance += amount;
  }

  return { balance, charges };
}

/** Takes `amount` off the oldest charges in place, dropping the ones paid off, and returns what is left over. */
function clearOldest(charges: OpenCharge[], amount: number): number {
  let left = amount;
  while (left > 0 && charges.length > 0) {
    const oldest = charges[0]!;
    const taken = Math.min(oldest.remaining, left);
    oldest.remaining -= taken;
    left -= taken;
    if (oldest.remaining === 0) charges.shift();
  }
  return left;
}

// ---------------------------------------------------------------------------
// The status
// ---------------------------------------------------------------------------

type LadderPosition = Pick<RecoveryStatus, 'status' | 'ladderStepDue' | 'ladder'>;

/** Where an overdue customer stands on the main ladder, or on a resumed one. */
function ladderPosition(
  clockDate: string,
  today: string,
  s: LadderSettings,
  resumedAt: Date | null,
  timeZone: string,
): LadderPosition {
  const mainDates = ladderStepDays(s).map((day) => addDaysToKey(clockDate, day));
  const needsVisitDate = addDaysToKey(mainDates[mainDates.length - 1]!, 1);

  // A resume only counts once the main ladder has ended. An older one belongs to
  // an earlier clock that a reset has since replaced.
  const resumeDate = resumedAt ? earlierKey(localDateKey(resumedAt, timeZone), today) : null;
  if (resumeDate !== null && resumeDate >= needsVisitDate) {
    const resumedDates = Array.from({ length: s.maxReminders }, (_, k) =>
      addDaysToKey(resumeDate, k * s.repeatEveryDays),
    );
    const step = latestStepReached(resumedDates, today);
    const ended = today > resumedDates[resumedDates.length - 1]!;
    return {
      status: ended ? 'NEEDS_VISIT' : 'WARNING',
      ladderStepDue: ended ? null : step,
      ladder: { kind: 'RESUMED', resumeDate },
    };
  }

  if (today >= needsVisitDate) return { status: 'NEEDS_VISIT', ladderStepDue: null, ladder: { kind: 'MAIN' } };
  const warning = daysBetweenKeys(clockDate, today) >= s.warningDay;
  return {
    status: warning ? 'WARNING' : 'LATE',
    ladderStepDue: latestStepReached(mainDates, today),
    ladder: { kind: 'MAIN' },
  };
}

export function recoveryStatus(
  entries: RecoveryEntry[],
  s: LadderSettings,
  pause: PauseState,
  now: Date,
  timeZone: string,
): RecoveryStatus {
  const today = localDateKey(now, timeZone);
  const ordered = [...entries].sort(byLedgerOrder);
  const { balance, charges } = walkLedger(withoutCancelledSales(ordered), timeZone);

  if (balance <= 0 || charges.length === 0) {
    return {
      balance: formatPaisa(balance),
      overdueAmount: formatPaisa(0),
      clockDate: null,
      dueDate: null,
      daysSinceClock: 0,
      daysLate: 0,
      status: 'CLEAR',
      paused: pause.paused,
      ladderStepDue: null,
      ladder: null,
    };
  }

  // A clock date in the future (clock skew) is treated as today.
  const clockDate = earlierKey(charges.map((charge) => charge.date).reduce(earlierKey), today);
  const daysSinceClock = daysBetweenKeys(clockDate, today);
  const overdue = charges
    .filter((charge) => daysBetweenKeys(charge.date, today) > s.agreedDays)
    .reduce((sum, charge) => sum + charge.remaining, 0);

  const position: LadderPosition =
    overdue === 0
      ? { status: 'NOT_DUE', ladderStepDue: null, ladder: null }
      : ladderPosition(clockDate, today, s, pause.resumedAt, timeZone);

  return {
    balance: formatPaisa(balance),
    overdueAmount: formatPaisa(overdue),
    clockDate,
    dueDate: addDaysToKey(clockDate, s.agreedDays),
    daysSinceClock,
    daysLate: Math.max(0, daysSinceClock - s.agreedDays),
    paused: pause.paused,
    ...position,
  };
}

/**
 * The reminder the customer gets next: the step due now if it has not been queued
 * (sent today), otherwise the following step on its own date. Null when no ladder
 * reminder is coming.
 */
export function nextReminder(
  status: RecoveryStatus,
  s: LadderSettings,
  today: string,
  queuedSteps: number[],
): { step: number; date: string } | null {
  const step = status.ladderStepDue;
  if (status.paused || step === null || (status.status !== 'LATE' && status.status !== 'WARNING')) return null;
  if (!queuedSteps.includes(step)) return { step, date: today };
  if (step >= s.maxReminders) return null;
  return { step: step + 1, date: ladderStepDate(status, s, step + 1) };
}
