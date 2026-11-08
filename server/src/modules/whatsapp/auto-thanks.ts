import { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { logger as appLogger } from '../../config/logger.js';
import type { Logger } from '../../config/logger.js';
import { env } from '../../config/env.js';
import { utcInstant } from '../../utils/sql.js';
import { EXPIRY_MS, GRACE_MS } from './auto-invoices.js';
import { whatsapp } from './connection.js';
import { enqueue, recordSkipped } from './outbox.js';
import { toWhatsAppNumber } from './phone.js';
import { getSettings } from './settings.js';

/**
 * Thanks a customer for a payment, by itself.
 *
 * The same shape as the invoice sweeper (auto-invoices.ts), and it reads the same way: it
 * watches the ledger, not the payment code. A payment is "new" when its ledger entry was
 * written, so every half minute it asks "which payments since the switch was turned on
 * have not been thanked?".
 *
 *  - **Only payments on their own.** A payment taken on the sale itself carries the invoice
 *    on its ledger entry, and the invoice message already shows it, so it is left alone.
 *  - **Only after the switch, after two minutes, within 48 hours** — as for invoices.
 *  - **Never twice.** One row per payment (the key `thanks:<paymentId>`).
 *  - **No number, no message.** A customer with no phone or marked "Don't message" is left
 *    alone; a number that cannot be messaged shows in the log as skipped.
 *
 * A thank-you confirms something the customer just did, so it does not count towards the
 * 24-hour gap between reminders (the ladder only looks at reminders).
 */

const SWEEP_EVERY_MS = 30_000;
const BATCH = 50;

export interface ThanksCandidate {
  paymentId: string;
  customerId: string;
  customerName: string;
  /** Never blank: customers without a number are not candidates. */
  phone: string;
  /** When the payment's ledger entry was written. */
  postedAt: Date;
}

export interface ThanksStore {
  settings(): Promise<{ autoSendThankYou: boolean; autoSendThankYouSince: string | null }>;
  /** Payments on their own in the window that nobody has queued, oldest first. */
  candidates(from: Date, to: Date, limit: number): Promise<ThanksCandidate[]>;
  queue(candidate: ThanksCandidate, expiresAt: Date): Promise<void>;
  skip(candidate: ThanksCandidate, reason: string): Promise<void>;
}

const dedupeKeyOf = (candidate: ThanksCandidate) => `thanks:${candidate.paymentId}`;

export const prismaThanksStore: ThanksStore = {
  settings: getSettings,

  async candidates(from, to, limit) {
    // Raw, because "nobody has queued it" is a key built from the ledger entry, which no
    // relation expresses; filtering it in the query keeps a full batch of already-thanked
    // payments from starving the ones behind them.
    return prisma.$queryRaw<ThanksCandidate[]>(Prisma.sql`
      SELECT t."referenceId"::text AS "paymentId",
             c.id::text AS "customerId",
             c.name AS "customerName",
             c.phone AS "phone",
             t."createdAt" AS "postedAt"
      FROM "CustomerTransaction" t
      JOIN "Customer" c ON c.id = t."customerId"
      WHERE t.type = 'PAYMENT'
        AND t."invoiceId" IS NULL
        AND t."referenceType" = 'PAYMENT'
        AND t."referenceId" IS NOT NULL
        AND t."createdAt" >= ${utcInstant(from)}
        AND t."createdAt" <= ${utcInstant(to)}
        AND c.phone IS NOT NULL AND btrim(c.phone) <> ''
        AND NOT c."whatsappOptOut"
        AND NOT EXISTS (
          SELECT 1 FROM "WhatsAppMessage" m WHERE m."dedupeKey" = 'thanks:' || t."referenceId"::text
        )
      ORDER BY t."createdAt" ASC, t.id ASC
      LIMIT ${limit}
    `);
  },

  async queue(candidate, expiresAt) {
    await enqueue({
      kind: 'THANKS',
      toPhone: candidate.phone,
      recipientName: candidate.customerName,
      customerId: candidate.customerId,
      paymentId: candidate.paymentId,
      dedupeKey: dedupeKeyOf(candidate),
      automatic: true,
      priority: 0,
      expiresAt,
    });
  },

  async skip(candidate, reason) {
    await recordSkipped(
      {
        kind: 'THANKS',
        toPhone: candidate.phone,
        recipientName: candidate.customerName,
        customerId: candidate.customerId,
        paymentId: candidate.paymentId,
        dedupeKey: dedupeKeyOf(candidate),
        automatic: true,
      },
      reason,
    );
  },
};

export interface ThankYouSweeperDeps {
  store: ThanksStore;
  connection: { isConnected(): boolean };
  logger: Logger;
  now?: () => Date;
}

export interface ThankYouSweepResult {
  queued: number;
  skipped: number;
}

export class ThankYouSweeper {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<unknown> | undefined;
  private readonly now: () => Date;

  constructor(private readonly deps: ThankYouSweeperDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = this.sweep()
        .catch((error: unknown) => this.deps.logger.error({ err: error }, 'Thank-you sweep failed'))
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

  /** One pass. Exposed so the rules can be tested without waiting half a minute. */
  async sweep(): Promise<ThankYouSweepResult> {
    const result: ThankYouSweepResult = { queued: 0, skipped: 0 };
    const { store } = this.deps;

    // Only while connected: a payment made during an outage is still picked up when it
    // ends, provided it is inside the 48 hours, and nothing piles up meanwhile.
    if (!this.deps.connection.isConnected()) return result;

    const settings = await store.settings();
    if (!settings.autoSendThankYou || !settings.autoSendThankYouSince) return result;

    const now = this.now();
    const since = new Date(settings.autoSendThankYouSince);
    const from = new Date(Math.max(since.getTime(), now.getTime() - EXPIRY_MS));
    const to = new Date(now.getTime() - GRACE_MS);
    if (from > to) return result;

    for (const candidate of await store.candidates(from, to, BATCH)) {
      // One bad payment must not stop the ones behind it: a failure is logged and the
      // sweep carries on, and the payment is tried again on the next pass.
      try {
        const number = toWhatsAppNumber(candidate.phone);
        if (!number.ok) {
          await store.skip(candidate, number.reason);
          result.skipped += 1;
          continue;
        }
        await store.queue(candidate, new Date(candidate.postedAt.getTime() + EXPIRY_MS));
        result.queued += 1;
      } catch (error) {
        this.deps.logger.error({ err: error, paymentId: candidate.paymentId }, 'Could not queue a thank-you for WhatsApp');
      }
    }
    if (result.queued + result.skipped > 0) this.deps.logger.info({ ...result }, 'Thank-you sweep');
    return result;
  }
}

/** The process's single thank-you sweeper. Does nothing unless WhatsApp is enabled. */
export const thankYouSweeper = new ThankYouSweeper({
  store: prismaThanksStore,
  connection: whatsapp,
  logger: appLogger,
});

export function startThankYouSweeper(): void {
  if (env.WHATSAPP_ENABLED) thankYouSweeper.start();
}
