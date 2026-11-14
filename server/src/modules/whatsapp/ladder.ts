import { prisma } from '../../config/prisma.js';
import { logger as appLogger } from '../../config/logger.js';
import type { Logger } from '../../config/logger.js';
import { env } from '../../config/env.js';
import { localDateKey, startOfDayUtc } from '../../utils/date-range.js';
import { toDecimal } from '../../utils/numeric.js';
import { getBusinessTimezone } from '../business/business.service.js';
import { getRecoverySettings } from '../recovery/recovery-settings.js';
import { ladderDedupeKey } from '../recovery/recovery-view.js';
import { ladderStepDate } from '../recovery/status.js';
import type { LadderSettings, RecoveryStatus } from '../recovery/status.js';
import { getRecoveryStatuses } from '../recovery/status.store.js';
import { whatsapp } from './connection.js';
import { enqueue, recordSkipped } from './outbox.js';
import { toWhatsAppNumber } from './phone.js';
import { isInsideSendingWindow } from './policy.js';
import { getSettings } from './settings.js';
import type { WhatsAppSettingsView } from './settings.js';

export { ladderDedupeKey };

/**
 * The reminder ladder: every 30 seconds, queues the reminder each overdue customer
 * has reached.
 *
 * A customer gets the **latest** step whose day has come, once. Each step has the key
 * `ladder:<customer>:<clockDate>:<step>` (a resumed ladder adds `r<resumeDate>`), and
 * the outbox refuses a second row with the same key, so a restart or a second sweep
 * never sends a step twice, and a reset (a new clock date) starts a new ladder.
 * Catch-up after downtime sends only the latest step: the ones missed are not sent late.
 *
 * Who is left out: anyone not Late or Warning, inactive, with no phone, marked "Don't
 * message" or paused. A customer who had any reminder (ladder or manual) in the last
 * 24 hours waits for the next day; the step stays due and is not lost. A step whose
 * day was before reminders were switched on is never sent.
 *
 * Candidates are picked from the status cache, which can be minutes old, then each is
 * computed live from the ledger before anything is queued. The text is built at the
 * moment of sending (render.ts), when the status is read again.
 */

const SWEEP_EVERY_MS = 30_000;
const BATCH = 100;
const GAP_MS = 24 * 60 * 60_000;
/** Ladder reminders yield to anything a person, or a new invoice, is waiting on. */
export const REMINDER_PRIORITY = 10;
/** A queued step is dropped at the start of this many days after its date. */
const EXPIRES_AFTER_DAYS = 3;

export interface LadderCandidate {
  customerId: string;
  name: string;
  phone: string | null;
  active: boolean;
  optedOut: boolean;
  /** Computed live, a moment ago. */
  status: RecoveryStatus;
}

export interface LadderStep {
  step: number;
  /** The local date the step fell on, YYYY-MM-DD. */
  stepDate: string;
  dedupeKey: string;
  expiresAt: Date;
}

export interface LadderStore {
  settings(): Promise<Pick<WhatsAppSettingsView, 'remindersEnabled' | 'remindersSince'>>;
  recoverySettings(): Promise<LadderSettings>;
  timezone(): Promise<string>;
  /** Customers who may be due a step, with their live statuses, biggest overdue first. */
  candidates(now: Date): Promise<LadderCandidate[]>;
  /** Which of these keys are already in the outbox. */
  alreadyQueued(keys: string[]): Promise<string[]>;
  /** Which of these customers had a reminder (not skipped or cancelled) queued at or after `since`. */
  remindedSince(customerIds: string[], since: Date): Promise<string[]>;
  queue(candidate: LadderCandidate, step: LadderStep, now: Date): Promise<void>;
  skip(candidate: LadderCandidate, reason: string): Promise<void>;
}

interface Candidate {
  customerId: string;
  name: string;
  phone: string | null;
  active: boolean;
  optedOut: boolean;
}

export const prismaLadderStore: LadderStore = {
  settings: getSettings,
  recoverySettings: getRecoverySettings,
  timezone: getBusinessTimezone,

  async candidates(now) {
    // The cache narrows thousands of customers to the Late and Warning ones in one
    // indexed query. A number already known to be bad has its own once-ever key, so it
    // is not retried every sweep.
    const rows = await prisma.$queryRaw<Candidate[]>`
      SELECT c.id::text AS "customerId", c.name, c.phone, c.active, c."whatsappOptOut" AS "optedOut"
      FROM "CustomerRecoveryCache" r
      JOIN "Customer" c ON c.id = r."customerId"
      WHERE r.status IN ('LATE', 'WARNING')
        AND c.active
        AND NOT c."whatsappOptOut"
        AND NOT c."remindersPaused"
        AND c.phone IS NOT NULL AND btrim(c.phone) <> ''
        AND NOT EXISTS (
          SELECT 1 FROM "WhatsAppMessage" m
          WHERE m."dedupeKey" = 'reminder-number:' || c.id::text || ':' || c.phone
        )
      ORDER BY r."overdueAmount" DESC, c.name ASC
    `;
    const statuses = await getRecoveryStatuses({ customerIds: rows.map((row) => row.customerId), now });
    return rows.flatMap((row) => {
      const status = statuses.get(row.customerId);
      return status ? [{ ...row, status }] : [];
    });
  },

  async alreadyQueued(keys) {
    if (keys.length === 0) return [];
    const rows = await prisma.whatsAppMessage.findMany({ where: { dedupeKey: { in: keys } }, select: { dedupeKey: true } });
    return rows.flatMap((row) => (row.dedupeKey ? [row.dedupeKey] : []));
  },

  async remindedSince(customerIds, since) {
    if (customerIds.length === 0) return [];
    const rows = await prisma.whatsAppMessage.findMany({
      where: {
        kind: 'REMINDER',
        customerId: { in: customerIds },
        createdAt: { gte: since },
        status: { notIn: ['SKIPPED', 'CANCELLED'] },
      },
      select: { customerId: true },
      distinct: ['customerId'],
    });
    return rows.flatMap((row) => (row.customerId ? [row.customerId] : []));
  },

  async queue(candidate, step, now) {
    await enqueue({
      kind: 'REMINDER',
      toPhone: candidate.phone ?? '',
      recipientName: candidate.name,
      customerId: candidate.customerId,
      dedupeKey: step.dedupeKey,
      automatic: true,
      priority: REMINDER_PRIORITY,
      reminderStep: step.step,
      expiresAt: step.expiresAt,
      at: now,
    });
  },

  async skip(candidate, reason) {
    const phone = candidate.phone ?? '';
    await recordSkipped(
      {
        kind: 'REMINDER',
        toPhone: phone,
        recipientName: candidate.name,
        customerId: candidate.customerId,
        dedupeKey: `reminder-number:${candidate.customerId}:${phone}`,
        automatic: true,
      },
      reason,
    );
  },
};

/** Late or Warning, on a ladder step, and nothing about the customer says not to message them. */
function isDue(candidate: LadderCandidate): boolean {
  const { status } = candidate;
  return (
    candidate.active &&
    !candidate.optedOut &&
    Boolean(candidate.phone?.trim()) &&
    !status.paused &&
    (status.status === 'LATE' || status.status === 'WARNING') &&
    status.ladderStepDue !== null &&
    status.ladderStepDue > 0
  );
}

/** The start of the local day `days` after a date key. */
function startOfDayAfter(dateKey: string, days: number, timeZone: string): Date {
  const [year = 0, month = 1, day = 1] = dateKey.split('-').map(Number);
  return startOfDayUtc(year, month, day + days, timeZone);
}

export interface LadderSweeperDeps {
  store: LadderStore;
  connection: { isConnected(): boolean };
  logger: Logger;
  now?: () => Date;
}

export interface LadderSweepResult {
  queued: number;
  /** A number that cannot be messaged, recorded once. */
  skipped: number;
  /** Due, but reminded in the last 24 hours: tried again on a later sweep. */
  waiting: number;
}

export class LadderSweeper {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<unknown> | undefined;
  private readonly now: () => Date;

  constructor(private readonly deps: LadderSweeperDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = this.sweep()
        .catch((error: unknown) => this.deps.logger.error({ err: error }, 'Reminder ladder sweep failed'))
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

  /** One pass: queue the next batch of ladder steps that are due. A fixed handful of queries, whatever the batch. */
  async sweep(): Promise<LadderSweepResult> {
    const result: LadderSweepResult = { queued: 0, skipped: 0, waiting: 0 };
    const { store } = this.deps;

    if (!this.deps.connection.isConnected()) return result;
    const settings = await store.settings();
    if (!settings.remindersEnabled || !settings.remindersSince) return result;

    const now = this.now();
    const zone = await store.timezone();
    // Queued only inside the sending hours, so a reminder never waits overnight with a
    // stale figure, and "catch up inside the window" is the promise.
    if (!isInsideSendingWindow(now, zone)) return result;

    const [ladder, candidates] = await Promise.all([store.recoverySettings(), store.candidates(now)]);
    const switchedOn = localDateKey(new Date(settings.remindersSince), zone);

    const due = candidates
      .filter(isDue)
      .map((candidate) => {
        const step = candidate.status.ladderStepDue!;
        const stepDate = ladderStepDate(candidate.status, ladder, step);
        return {
          candidate,
          step: {
            step,
            stepDate,
            dedupeKey: ladderDedupeKey(candidate.customerId, candidate.status, step),
            expiresAt: startOfDayAfter(stepDate, EXPIRES_AFTER_DAYS, zone),
          },
        };
      })
      .filter(({ step }) => step.stepDate >= switchedOn)
      // The live figure decides the order; the cache's may be minutes old.
      .sort((a, b) => toDecimal(b.candidate.status.overdueAmount).comparedTo(toDecimal(a.candidate.status.overdueAmount)));
    if (due.length === 0) return result;

    const [queued, reminded] = await Promise.all([
      store.alreadyQueued(due.map(({ step }) => step.dedupeKey)),
      store.remindedSince(
        due.map(({ candidate }) => candidate.customerId),
        new Date(now.getTime() - GAP_MS),
      ),
    ]);
    const queuedKeys = new Set(queued);
    const remindedIds = new Set(reminded);

    const ready = due.filter(({ step }) => !queuedKeys.has(step.dedupeKey));
    const batch = ready.filter(({ candidate }) => !remindedIds.has(candidate.customerId));
    result.waiting = ready.length - batch.length;

    for (const { candidate, step } of batch.slice(0, BATCH)) {
      // One bad customer must not stop the ones behind them; they are tried again.
      try {
        const number = toWhatsAppNumber(candidate.phone);
        if (!number.ok) {
          await store.skip(candidate, number.reason);
          result.skipped += 1;
          continue;
        }
        await store.queue(candidate, step, now);
        result.queued += 1;
      } catch (error) {
        this.deps.logger.error({ err: error, customerId: candidate.customerId }, 'Could not queue a ladder reminder');
      }
    }
    if (result.queued + result.skipped > 0) this.deps.logger.info({ ...result }, 'Reminder ladder sweep');
    return result;
  }
}

/** The process's single ladder sweeper. Does nothing unless WhatsApp is enabled. */
export const ladderSweeper = new LadderSweeper({
  store: prismaLadderStore,
  connection: whatsapp,
  logger: appLogger,
});

export function startLadderSweeper(): void {
  if (env.WHATSAPP_ENABLED) ladderSweeper.start();
}
