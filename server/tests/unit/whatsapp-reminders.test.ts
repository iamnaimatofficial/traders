import { beforeEach, describe, expect, it } from 'vitest';
import { pino } from 'pino';
import { ReminderScheduler, STATEMENT_DAYS, dueNow } from '../../src/modules/whatsapp/reminders.js';
import type { Debtor, Period, ReminderStore } from '../../src/modules/whatsapp/reminders.js';
import type { WhatsAppSettingsView } from '../../src/modules/whatsapp/settings.js';
import { DEFAULT_SETTINGS } from '../../src/modules/whatsapp/settings.js';

/**
 * The reminder schedule, by naming dates.
 *
 * Karachi is UTC+5 all year, so 10:00 there is 05:00Z. October 2026 for reference:
 *
 *     Mon 12   Tue 13   Wed 14   Thu 15   Fri 16   Sat 17   Sun 18   Mon 19
 *
 * Every case is a statement of the form "on this day, with this schedule, the
 * reminder for that week is (or is not) due".
 */

const ZONE = 'Asia/Karachi';
/** A moment at 10:00 shop time on a given October day. */
const oct = (day: number, hour = 10) => new Date(Date.UTC(2026, 9, day, hour - 5, 0, 0));
const at = (iso: string) => new Date(iso);

const schedule = (overrides: Partial<WhatsAppSettingsView> = {}) => ({
  reminderFrequency: 'WEEKLY' as const,
  reminderWeekday: 6,
  reminderMonthDay: 1,
  // Switched on well before any date below, unless a test says otherwise.
  remindersSince: at('2026-09-01T05:00:00Z').toISOString(),
  ...overrides,
});

describe('daily reminders', () => {
  it('are due every day, once, under that day’s key', () => {
    const settings = schedule({ reminderFrequency: 'DAILY' });

    expect(dueNow(settings, oct(14), ZONE)).toMatchObject({ key: 'D2026-10-14', scheduledDate: '2026-10-14' });
    expect(dueNow(settings, oct(15), ZONE)).toMatchObject({ key: 'D2026-10-15' });
  });

  it('stay due all day, but a new day has a new key', () => {
    const settings = schedule({ reminderFrequency: 'DAILY' });

    expect(dueNow(settings, oct(14, 9), ZONE)?.key).toBe('D2026-10-14');
    expect(dueNow(settings, oct(14, 19), ZONE)?.key).toBe('D2026-10-14');
  });

  it('expire at the end of the shop’s day, not UTC’s', () => {
    const period = dueNow(schedule({ reminderFrequency: 'DAILY' }), oct(14), ZONE)!;

    // Midnight Karachi on the 15th is 19:00Z on the 14th.
    expect(period.expiresAt).toEqual(at('2026-10-14T19:00:00Z'));
  });

  it('start the day they are switched on, if it is still that day', () => {
    const settings = schedule({ reminderFrequency: 'DAILY', remindersSince: oct(14, 15).toISOString() });

    expect(dueNow(settings, oct(14, 16), ZONE)?.key).toBe('D2026-10-14');
  });
});

describe('weekly reminders (Saturday)', () => {
  const settings = schedule({ reminderFrequency: 'WEEKLY', reminderWeekday: 6 });

  it('wait until the day arrives', () => {
    for (const day of [12, 13, 14, 15, 16]) expect(dueNow(settings, oct(day), ZONE)).toBeNull();
  });

  it('are due on the day, under the key of that week’s Monday', () => {
    expect(dueNow(settings, oct(17), ZONE)).toMatchObject({ key: 'W2026-10-12', scheduledDate: '2026-10-17' });
  });

  it('catch up the next day if the machine was off on the day', () => {
    expect(dueNow(settings, oct(18), ZONE)).toMatchObject({ key: 'W2026-10-12', scheduledDate: '2026-10-17' });
  });

  it('do not reach into a week that has gone: Monday belongs to the new week, which is not due yet', () => {
    expect(dueNow(settings, oct(19), ZONE)).toBeNull();
    expect(dueNow(settings, oct(23), ZONE)).toBeNull();
    expect(dueNow(settings, oct(24), ZONE)).toMatchObject({ key: 'W2026-10-19', scheduledDate: '2026-10-24' });
  });

  it('give a message four days from the scheduled day before it is dropped', () => {
    const period = dueNow(settings, oct(17), ZONE)!;

    // Start of the 21st in Karachi.
    expect(period.expiresAt).toEqual(at('2026-10-20T19:00:00Z'));
  });

  it('are not sent for a Saturday that passed before they were switched on', () => {
    // Switched on Sunday 18th: that week's Saturday is already behind it.
    const lateStart = schedule({ reminderWeekday: 6, remindersSince: oct(18, 11).toISOString() });

    expect(dueNow(lateStart, oct(18), ZONE)).toBeNull();
    expect(dueNow(lateStart, oct(24), ZONE)).toMatchObject({ key: 'W2026-10-19' });
  });

  it('are sent the same day if switched on that morning', () => {
    const sameDay = schedule({ reminderWeekday: 6, remindersSince: oct(17, 9).toISOString() });

    expect(dueNow(sameDay, oct(17, 10), ZONE)).toMatchObject({ key: 'W2026-10-12' });
  });
});

describe('weekly reminders on other days', () => {
  it('Monday is the first day of its own week', () => {
    const settings = schedule({ reminderWeekday: 1 });

    expect(dueNow(settings, oct(12), ZONE)).toMatchObject({ scheduledDate: '2026-10-12', key: 'W2026-10-12' });
    expect(dueNow(settings, oct(14), ZONE)).toMatchObject({ scheduledDate: '2026-10-12' });
  });

  it('Sunday is the last day of its week, not the first', () => {
    const settings = schedule({ reminderWeekday: 0 });

    expect(dueNow(settings, oct(17), ZONE)).toBeNull();
    expect(dueNow(settings, oct(18), ZONE)).toMatchObject({ scheduledDate: '2026-10-18', key: 'W2026-10-12' });
  });

  it('a week that straddles two months keeps one key', () => {
    // Mon 28 Sep – Sun 4 Oct 2026. Friday = 2 Oct.
    const settings = schedule({ reminderWeekday: 5 });
    const friday = dueNow(settings, new Date(Date.UTC(2026, 9, 2, 5)), ZONE);
    const saturday = dueNow(settings, new Date(Date.UTC(2026, 9, 3, 5)), ZONE);

    expect(friday).toMatchObject({ key: 'W2026-09-28', scheduledDate: '2026-10-02' });
    expect(saturday?.key).toBe('W2026-09-28');
  });

  it('a week that straddles two years keeps one key', () => {
    // Mon 28 Dec 2026 – Sun 3 Jan 2027. Thursday = 31 Dec.
    const settings = schedule({ reminderWeekday: 4, remindersSince: at('2026-12-01T00:00:00Z').toISOString() });
    const thursday = dueNow(settings, new Date(Date.UTC(2026, 11, 31, 5)), ZONE);
    const saturday = dueNow(settings, new Date(Date.UTC(2027, 0, 2, 5)), ZONE);

    expect(thursday).toMatchObject({ key: 'W2026-12-28', scheduledDate: '2026-12-31' });
    expect(saturday?.key).toBe('W2026-12-28');
  });
});

describe('monthly reminders', () => {
  const settings = schedule({ reminderFrequency: 'MONTHLY', reminderMonthDay: 5 });

  it('wait for the day, then are due under the month’s key', () => {
    expect(dueNow(settings, oct(4), ZONE)).toBeNull();
    expect(dueNow(settings, oct(5), ZONE)).toMatchObject({ key: 'M2026-10', scheduledDate: '2026-10-05' });
  });

  it('catch up for a few days, then let the month go', () => {
    expect(dueNow(settings, oct(12), ZONE)?.key).toBe('M2026-10');
    // Eight days after the 5th, the window has closed.
    expect(dueNow(settings, oct(13), ZONE)).toBeNull();
    expect(dueNow(settings, oct(30), ZONE)).toBeNull();
  });

  it('the next month is its own period', () => {
    expect(dueNow(settings, new Date(Date.UTC(2026, 10, 5, 5)), ZONE)).toMatchObject({ key: 'M2026-11', scheduledDate: '2026-11-05' });
  });

  it('rolls over the year', () => {
    const december = dueNow(schedule({ reminderFrequency: 'MONTHLY', reminderMonthDay: 20 }), new Date(Date.UTC(2026, 11, 22, 5)), ZONE);
    const january = dueNow(schedule({ reminderFrequency: 'MONTHLY', reminderMonthDay: 3 }), new Date(Date.UTC(2027, 0, 4, 5)), ZONE);

    expect(december?.key).toBe('M2026-12');
    expect(january).toMatchObject({ key: 'M2027-01', scheduledDate: '2027-01-03' });
  });

  it('keeps a day that exists in every month: nothing past the 28th', () => {
    const clamped = dueNow(schedule({ reminderFrequency: 'MONTHLY', reminderMonthDay: 31 }), new Date(Date.UTC(2027, 1, 28, 5)), ZONE);

    expect(clamped).toMatchObject({ key: 'M2027-02', scheduledDate: '2027-02-28' });
  });

  it('never goes before the 1st', () => {
    expect(dueNow(schedule({ reminderFrequency: 'MONTHLY', reminderMonthDay: 0 }), oct(1), ZONE)).toMatchObject({
      scheduledDate: '2026-10-01',
    });
  });

  it('skips a month whose day passed before the schedule existed', () => {
    const lateStart = schedule({ reminderFrequency: 'MONTHLY', reminderMonthDay: 5, remindersSince: oct(8).toISOString() });

    expect(dueNow(lateStart, oct(9), ZONE)).toBeNull();
    expect(dueNow(lateStart, new Date(Date.UTC(2026, 10, 5, 5)), ZONE)?.key).toBe('M2026-11');
  });
});

describe('with no schedule', () => {
  it('nothing is due when it has never been switched on', () => {
    expect(dueNow(schedule({ remindersSince: null }), oct(17), ZONE)).toBeNull();
  });

  it('the shop’s own zone decides the day, not UTC’s', () => {
    // 22:00Z on the 16th is 03:00 on Saturday the 17th in Karachi.
    const settings = schedule({ reminderWeekday: 6 });
    const justAfterMidnightThere = at('2026-10-16T22:00:00Z');

    expect(dueNow(settings, justAfterMidnightThere, ZONE)?.scheduledDate).toBe('2026-10-17');
    expect(dueNow(settings, justAfterMidnightThere, 'UTC')).toBeNull();
  });
});

// --- The scheduler ------------------------------------------------------------

class FakeStore implements ReminderStore {
  current: WhatsAppSettingsView = {
    ...DEFAULT_SETTINGS,
    remindersEnabled: true,
    reminderFrequency: 'DAILY',
    remindersSince: at('2026-09-01T05:00:00Z').toISOString(),
  };
  zone = ZONE;
  rows: Debtor[] = [];
  asked: { key: string; limit: number }[] = [];
  queued: { debtor: Debtor; period: Period; withStatement: boolean; statementFrom: string | null }[] = [];
  skipped: { debtor: Debtor; reason: string }[] = [];
  failFor: string | null = null;

  async settings() {
    return this.current;
  }
  async timezone() {
    return this.zone;
  }
  async debtors(key: string, limit: number) {
    this.asked.push({ key, limit });
    return this.rows;
  }
  async queue(debtor: Debtor, period: Period, withStatement: boolean, statementFrom: string | null) {
    if (debtor.customerId === this.failFor) throw new Error('database hiccup');
    this.queued.push({ debtor, period, withStatement, statementFrom });
  }
  async skip(debtor: Debtor, reason: string) {
    this.skipped.push({ debtor, reason });
  }
}

const debtor = (id: string, phone = '0300-1234567'): Debtor => ({ customerId: id, name: `Customer ${id}`, phone });

describe('the scheduler', () => {
  let store: FakeStore;
  let connected: { value: boolean };
  let now: { value: Date };
  let scheduler: ReminderScheduler;

  beforeEach(() => {
    store = new FakeStore();
    connected = { value: true };
    now = { value: oct(14, 10) };
    scheduler = new ReminderScheduler({
      store,
      connection: { isConnected: () => connected.value },
      logger: pino({ level: 'silent' }) as never,
      now: () => now.value,
    });
  });

  it('does nothing while switched off, disconnected, outside the sending hours, or not yet due', async () => {
    store.rows = [debtor('a')];

    store.current = { ...store.current, remindersEnabled: false };
    expect(await scheduler.sweep()).toEqual({ queued: 0, skipped: 0 });

    store.current = { ...store.current, remindersEnabled: true };
    connected.value = false;
    expect(await scheduler.sweep()).toEqual({ queued: 0, skipped: 0 });

    connected.value = true;
    now.value = oct(14, 21); // 9pm
    expect(await scheduler.sweep()).toEqual({ queued: 0, skipped: 0 });

    now.value = oct(14, 10);
    store.current = { ...store.current, reminderFrequency: 'WEEKLY', reminderWeekday: 6 }; // Wednesday: not Saturday
    expect(await scheduler.sweep()).toEqual({ queued: 0, skipped: 0 });

    expect(store.asked).toHaveLength(0);
  });

  it('queues a daily reminder as text alone, under the day’s key', async () => {
    store.rows = [debtor('a'), debtor('b')];

    expect(await scheduler.sweep()).toEqual({ queued: 2, skipped: 0 });

    expect(store.asked).toEqual([{ key: 'D2026-10-14', limit: 100 }]);
    expect(store.queued.map((item) => item.withStatement)).toEqual([false, false]);
    expect(store.queued[0]?.statementFrom).toBeNull();
    expect(store.queued[0]?.period.key).toBe('D2026-10-14');
  });

  it('attaches a statement to a weekly reminder, covering the last 90 days', async () => {
    store.current = { ...store.current, reminderFrequency: 'WEEKLY', reminderWeekday: 3 }; // Wednesday
    store.rows = [debtor('a')];

    await scheduler.sweep();

    expect(store.queued[0]).toMatchObject({ withStatement: true });
    // 90 days before Wed 14 Oct 2026 is Thu 16 Jul 2026.
    expect(STATEMENT_DAYS).toBe(90);
    expect(store.queued[0]?.statementFrom).toBe('2026-07-16');
  });

  it('attaches a statement to a monthly reminder too', async () => {
    store.current = { ...store.current, reminderFrequency: 'MONTHLY', reminderMonthDay: 10 };
    store.rows = [debtor('a')];

    await scheduler.sweep();

    expect(store.queued[0]?.withStatement).toBe(true);
  });

  it('shows a number that cannot be messaged as skipped, with the reason', async () => {
    store.rows = [debtor('a', '042 35123456'), debtor('b')];

    expect(await scheduler.sweep()).toEqual({ queued: 1, skipped: 1 });

    expect(store.skipped[0]?.reason).toMatch(/landline/i);
    expect(store.queued.map((item) => item.debtor.customerId)).toEqual(['b']);
  });

  it('carries on past a customer that fails', async () => {
    store.failFor = 'b';
    store.rows = [debtor('a'), debtor('b'), debtor('c')];

    expect(await scheduler.sweep()).toEqual({ queued: 2, skipped: 0 });
    expect(store.queued.map((item) => item.debtor.customerId)).toEqual(['a', 'c']);
  });
});
