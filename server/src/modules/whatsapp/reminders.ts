import { prisma } from '../../config/prisma.js';
import { logger as appLogger } from '../../config/logger.js';
import type { Logger } from '../../config/logger.js';
import { env } from '../../config/env.js';
import { localDateKey, startOfDayUtc } from '../../utils/date-range.js';
import { whatsapp } from './connection.js';
import { enqueue, recordSkipped } from './outbox.js';
import { toWhatsAppNumber } from './phone.js';
import { isInsideSendingWindow } from './policy.js';

/**
 * Sends customers with a balance a reminder, on the schedule chosen in Settings.
 *
 * The schedule is expressed as *periods* — a day, a week, a month — and a customer is
 * reminded at most once per period. That is the whole idempotency story: each
 * reminder has the key `reminder:<customer>:<period>`, the outbox refuses a second
 * row with the same key, and so a restart, a second sweep or a catch-up after the
 * machine was off can never remind anyone twice for the same period.
 *
 * Catch-up falls out of the same shape. "Due" means "the period's scheduled day has
 * been reached and the period is not over" — so if the server was off on Saturday it
 * sends on Sunday, inside the same week, and never reaches into a week that has gone.
 *
 * Who is left out: customers who owe nothing (the reminder re-checks at the moment of
 * sending too), customers with no number, inactive customers, and anyone marked
 * "don't message".
 */

/** The statement that goes with a weekly or monthly reminder covers this many days. */
export const STATEMENT_DAYS = 90;
const SWEEP_EVERY_MS = 30_000;
const BATCH = 100;
/** Scheduled reminders yield to anything a person, or a new invoice, is waiting on. */
export const REMINDER_PRIORITY = 10;

export type ReminderFrequency = 'DAILY' | 'WEEKLY' | 'MONTHLY';

/**
 * The old schedule, read straight from the settings row. The settings page no longer offers it
 * (the recovery ladder replaces it), so it keeps its stored values until this file is removed.
 */
export interface ReminderSettings {
  remindersEnabled: boolean;
  remindersSince: string | null;
  reminderFrequency: ReminderFrequency;
  /** 0 = Sunday … 6 = Saturday. Used when the frequency is weekly. */
  reminderWeekday: number;
  /** 1–28. Used when the frequency is monthly. */
  reminderMonthDay: number;
}

const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  remindersEnabled: false,
  remindersSince: null,
  reminderFrequency: 'WEEKLY',
  reminderWeekday: 6,
  reminderMonthDay: 1,
};

export interface Period {
  /** Identifies the period in the dedupe key: D2026-10-14, W2026-10-12 (its Monday), M2026-10. */
  key: string;
  /** The local date the reminder is scheduled for, YYYY-MM-DD. */
  scheduledDate: string;
  /** When a reminder queued for this period stops being worth sending. */
  expiresAt: Date;
}

const MS_DAY = 24 * 60 * 60_000;

function parts(dateKey: string): { year: number; month: number; day: number } {
  const [year = 0, month = 0, day = 0] = dateKey.split('-').map(Number);
  return { year, month, day };
}

/** The local date `days` after (or before) a local date, as YYYY-MM-DD, calendar-correct. */
function addDays(dateKey: string, days: number, timeZone: string): string {
  const { year, month, day } = parts(dateKey);
  return localDateKey(startOfDayUtc(year, month, day + days, timeZone), timeZone);
}

/** 0 = Sunday … 6 = Saturday, for a local date. */
function weekdayOf(dateKey: string, timeZone: string): number {
  const { year, month, day } = parts(dateKey);
  const noon = new Date(startOfDayUtc(year, month, day, timeZone).getTime() + 12 * 60 * 60_000);
  const name = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone }).format(noon);
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(name);
}

/**
 * The period a reminder is due for right now, or null when none is.
 *
 * Pure: it takes the settings, the instant and the zone, and answers. That is what
 * lets every scheduling rule be tested by naming a date.
 */
export function dueNow(
  settings: Pick<ReminderSettings, 'reminderFrequency' | 'reminderWeekday' | 'reminderMonthDay' | 'remindersSince'>,
  now: Date,
  timeZone: string,
): Period | null {
  if (!settings.remindersSince) return null;
  const today = localDateKey(now, timeZone);
  const enabledOn = localDateKey(new Date(settings.remindersSince), timeZone);

  const frequency: ReminderFrequency = settings.reminderFrequency;
  let key: string;
  let scheduledDate: string;
  let expiresOn: string;

  if (frequency === 'DAILY') {
    key = `D${today}`;
    scheduledDate = today;
    expiresOn = addDays(today, 1, timeZone);
  } else if (frequency === 'WEEKLY') {
    // Weeks run Monday to Sunday, the way a shop thinks of them.
    const sinceMonday = (weekdayOf(today, timeZone) + 6) % 7;
    const monday = addDays(today, -sinceMonday, timeZone);
    const offset = (settings.reminderWeekday + 6) % 7;
    key = `W${monday}`;
    scheduledDate = addDays(monday, offset, timeZone);
    // Three days of grace: a weekly reminder can queue behind a day's cap.
    expiresOn = addDays(scheduledDate, 4, timeZone);
  } else {
    const { year, month } = parts(today);
    const day = Math.min(Math.max(settings.reminderMonthDay, 1), 28);
    key = `M${year}-${String(month).padStart(2, '0')}`;
    scheduledDate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    expiresOn = addDays(scheduledDate, 8, timeZone);
  }

  // Not yet the day, or the period's day was before the schedule existed.
  if (today < scheduledDate) return null;
  if (scheduledDate < enabledOn) return null;
  // The period is over once its expiry is reached; nothing is sent for a past one.
  const { year, month, day } = parts(expiresOn);
  const expiresAt = startOfDayUtc(year, month, day, timeZone);
  if (now >= expiresAt) return null;

  return { key, scheduledDate, expiresAt };
}

export interface Debtor {
  customerId: string;
  name: string;
  phone: string;
}

export interface ReminderStore {
  settings(): Promise<ReminderSettings>;
  timezone(): Promise<string>;
  /** Customers who owe money and have not yet been reminded for this period, biggest balance first. */
  debtors(periodKey: string, limit: number): Promise<Debtor[]>;
  queue(debtor: Debtor, period: Period, withStatement: boolean, statementFrom: string | null): Promise<void>;
  skip(debtor: Debtor, reason: string): Promise<void>;
}

export const prismaReminderStore: ReminderStore = {
  async settings() {
    const row = await prisma.whatsAppSettings.findUnique({ where: { id: 1 } });
    if (!row) return { ...DEFAULT_REMINDER_SETTINGS };
    return {
      remindersEnabled: row.remindersEnabled,
      remindersSince: row.remindersSince?.toISOString() ?? null,
      reminderFrequency: row.reminderFrequency,
      reminderWeekday: row.reminderWeekday,
      reminderMonthDay: row.reminderMonthDay,
    };
  },

  async timezone() {
    const business = await prisma.business.findFirst({ select: { timezone: true } });
    return business?.timezone ?? 'Asia/Karachi';
  },

  async debtors(periodKey, limit) {
    // One query: balance per customer, kept only if positive, then the customer's
    // eligibility. Anything that already has this period's reminder — queued, sent,
    // skipped — is excluded, which is what makes each sweep pick up where the last
    // stopped. A number that is known to be bad has its own once-ever key, so it is
    // not retried every day.
    const rows = await prisma.$queryRaw<{ id: string; name: string; phone: string }[]>`
      SELECT c.id::text AS id, c.name AS name, c.phone AS phone
      FROM "Customer" c
      JOIN (
        SELECT "customerId", SUM(amount) AS balance
        FROM "CustomerTransaction"
        GROUP BY "customerId"
        HAVING SUM(amount) > 0
      ) b ON b."customerId" = c.id
      WHERE c.active
        AND NOT c."whatsappOptOut"
        AND c.phone IS NOT NULL AND btrim(c.phone) <> ''
        AND NOT EXISTS (
          SELECT 1 FROM "WhatsAppMessage" m
          WHERE m."dedupeKey" IN ('reminder:' || c.id::text || ':' || ${periodKey}, 'reminder-number:' || c.id::text || ':' || c.phone)
        )
      ORDER BY b.balance DESC, c.name ASC
      LIMIT ${limit}
    `;
    return rows.map((row) => ({ customerId: row.id, name: row.name, phone: row.phone }));
  },

  async queue(debtor, period, withStatement, statementFrom) {
    await enqueue({
      kind: 'REMINDER',
      toPhone: debtor.phone,
      recipientName: debtor.name,
      customerId: debtor.customerId,
      dedupeKey: `reminder:${debtor.customerId}:${period.key}`,
      automatic: true,
      priority: REMINDER_PRIORITY,
      withStatement,
      rangeFrom: withStatement ? statementFrom : null,
      expiresAt: period.expiresAt,
    });
  },

  async skip(debtor, reason) {
    await recordSkipped(
      {
        kind: 'REMINDER',
        toPhone: debtor.phone,
        recipientName: debtor.name,
        customerId: debtor.customerId,
        dedupeKey: `reminder-number:${debtor.customerId}:${debtor.phone}`,
        automatic: true,
      },
      reason,
    );
  },
};

export interface SchedulerDeps {
  store: ReminderStore;
  connection: { isConnected(): boolean };
  logger: Logger;
  now?: () => Date;
}

export interface ReminderSweepResult {
  queued: number;
  skipped: number;
}

export class ReminderScheduler {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<unknown> | undefined;
  private readonly now: () => Date;

  constructor(private readonly deps: SchedulerDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = this.sweep()
        .catch((error: unknown) => this.deps.logger.error({ err: error }, 'Reminder sweep failed'))
        .finally(() => {
          this.running = undefined;
        });
    }, SWEEP_EVERY_MS);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.running;
  }

  /** One pass: queue the next batch of reminders that are due, if any. */
  async sweep(): Promise<ReminderSweepResult> {
    const result: ReminderSweepResult = { queued: 0, skipped: 0 };
    const { store } = this.deps;

    if (!this.deps.connection.isConnected()) return result;
    const settings = await store.settings();
    if (!settings.remindersEnabled) return result;

    const now = this.now();
    const zone = await store.timezone();
    // Queued only inside the sending hours. The sender holds messages outside them
    // anyway, but a reminder queued at 3am would be waiting with a stale clock, and
    // "catch up inside the window" is the promise.
    if (!isInsideSendingWindow(now, zone)) return result;

    const period = dueNow(settings, now, zone);
    if (!period) return result;

    // Daily is a short text. Weekly and monthly carry the statement, as one message.
    const withStatement = settings.reminderFrequency !== 'DAILY';
    const statementFrom = withStatement ? localDateKey(new Date(now.getTime() - STATEMENT_DAYS * MS_DAY), zone) : null;

    for (const debtor of await store.debtors(period.key, BATCH)) {
      // One bad customer must not stop the ones behind them; they are tried again.
      try {
        const number = toWhatsAppNumber(debtor.phone);
        if (!number.ok) {
          await store.skip(debtor, number.reason);
          result.skipped += 1;
          continue;
        }
        await store.queue(debtor, period, withStatement, statementFrom);
        result.queued += 1;
      } catch (error) {
        this.deps.logger.error({ err: error, customerId: debtor.customerId }, 'Could not queue a reminder');
      }
    }
    if (result.queued + result.skipped > 0) this.deps.logger.info({ ...result, period: period.key }, 'Reminder sweep');
    return result;
  }
}

/** The process's single reminder scheduler. Does nothing unless WhatsApp is enabled. */
export const reminderScheduler = new ReminderScheduler({
  store: prismaReminderStore,
  connection: whatsapp,
  logger: appLogger,
});

export function startReminderScheduler(): void {
  if (env.WHATSAPP_ENABLED) reminderScheduler.start();
}

