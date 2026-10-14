import { prisma } from '../../config/prisma.js';
import { logger as appLogger } from '../../config/logger.js';
import type { Logger } from '../../config/logger.js';
import { env } from '../../config/env.js';
import { whatsapp } from './connection.js';
import { enqueue, recordSkipped } from './outbox.js';
import { toWhatsAppNumber } from './phone.js';
import { getSettings } from './settings.js';

/**
 * Sends each new invoice to its customer, by itself.
 *
 * It reads; it never touches the invoice code. A sale is "new" when its ledger entry
 * was written — the same transaction that posts it — so this watches the ledger and
 * asks, every half minute, "which sales since the switch was turned on have not been
 * sent?". Nothing in the sale path knows WhatsApp exists, so it cannot be slowed down
 * or broken by it.
 *
 * Deliberately careful:
 *  - **Only after the switch.** Sales posted before automatic sending was turned on
 *    are never touched, however recent.
 *  - **A short wait.** A sale must be two minutes old, so a mistake can be cancelled
 *    before a customer is told about it.
 *  - **48 hours, no longer.** An invoice that has not gone within two days is dropped;
 *    one that arrives late is confusing, not helpful.
 *  - **Never twice.** One row per invoice (a unique key), and nothing if a person has
 *    already queued or sent that invoice by hand.
 *  - **No number, no message.** A customer with no phone is left alone — most walk-in
 *    sales — and one with a number that cannot be messaged shows in the log as
 *    skipped, so the shop can fix it.
 */

export const GRACE_MS = 2 * 60_000;
export const EXPIRY_MS = 48 * 60 * 60_000;
const SWEEP_EVERY_MS = 30_000;
const BATCH = 50;

export interface Candidate {
  invoiceId: string;
  customerId: string;
  customerName: string;
  /** Never null: customers without a number are not candidates. */
  phone: string;
  /** When the sale was posted. */
  postedAt: Date;
}

export interface SweepStore {
  settings(): Promise<{ autoSendInvoices: boolean; autoSendInvoicesSince: string | null }>;
  /** Posted sales in the window that nobody has queued, oldest first. */
  candidates(from: Date, to: Date, limit: number): Promise<Candidate[]>;
  queue(candidate: Candidate, expiresAt: Date): Promise<void>;
  skip(candidate: Candidate, reason: string): Promise<void>;
}

export const prismaSweepStore: SweepStore = {
  settings: getSettings,

  async candidates(from, to, limit) {
    const rows = await prisma.customerTransaction.findMany({
      where: {
        type: 'INVOICE',
        invoiceId: { not: null },
        createdAt: { gte: from, lte: to },
        invoice: {
          status: 'POSTED',
          // "Don't message" is honoured by everything automatic.
          customer: { phone: { not: null }, whatsappOptOut: false },
          // Anything already queued, sent or skipped for this invoice — by a person
          // or by an earlier sweep — takes it out of the running for good.
          whatsappMessages: { none: { kind: 'INVOICE' } },
        },
      },
      orderBy: { createdAt: 'asc' },
      take: limit,
      select: {
        createdAt: true,
        invoice: { select: { id: true, customer: { select: { id: true, name: true, phone: true } } } },
      },
    });

    const candidates: Candidate[] = [];
    for (const row of rows) {
      const invoice = row.invoice;
      if (!invoice?.customer.phone) continue;
      candidates.push({
        invoiceId: invoice.id,
        customerId: invoice.customer.id,
        customerName: invoice.customer.name,
        phone: invoice.customer.phone,
        postedAt: row.createdAt,
      });
    }
    return candidates;
  },

  async queue(candidate, expiresAt) {
    await enqueue({
      kind: 'INVOICE',
      toPhone: candidate.phone,
      recipientName: candidate.customerName,
      customerId: candidate.customerId,
      invoiceId: candidate.invoiceId,
      dedupeKey: `invoice:${candidate.invoiceId}`,
      automatic: true,
      expiresAt,
    });
  },

  async skip(candidate, reason) {
    await recordSkipped(
      {
        kind: 'INVOICE',
        toPhone: candidate.phone,
        recipientName: candidate.customerName,
        customerId: candidate.customerId,
        invoiceId: candidate.invoiceId,
        dedupeKey: `invoice:${candidate.invoiceId}`,
        automatic: true,
      },
      reason,
    );
  },
};

export interface SweeperDeps {
  store: SweepStore;
  connection: { isConnected(): boolean };
  logger: Logger;
  now?: () => Date;
}

export interface SweepResult {
  queued: number;
  skipped: number;
}

export class InvoiceSweeper {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<unknown> | undefined;
  private readonly now: () => Date;

  constructor(private readonly deps: SweeperDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = this.sweep()
        .catch((error: unknown) => this.deps.logger.error({ err: error }, 'Automatic invoice sweep failed'))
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
  async sweep(): Promise<SweepResult> {
    const result: SweepResult = { queued: 0, skipped: 0 };
    const { store } = this.deps;

    // Only while connected: a sale made during an outage is still picked up when it
    // ends, provided it is inside the 48 hours, and nothing piles up meanwhile.
    if (!this.deps.connection.isConnected()) return result;

    const settings = await store.settings();
    if (!settings.autoSendInvoices || !settings.autoSendInvoicesSince) return result;

    const now = this.now();
    const since = new Date(settings.autoSendInvoicesSince);
    const from = new Date(Math.max(since.getTime(), now.getTime() - EXPIRY_MS));
    const to = new Date(now.getTime() - GRACE_MS);
    if (from > to) return result;

    for (const candidate of await store.candidates(from, to, BATCH)) {
      // One bad invoice must not stop the ones behind it: a failure is logged and the
      // sweep carries on, and the invoice is tried again on the next pass.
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
        this.deps.logger.error({ err: error, invoiceId: candidate.invoiceId }, 'Could not queue an invoice for WhatsApp');
      }
    }
    if (result.queued + result.skipped > 0) this.deps.logger.info(result, 'Automatic invoice sweep');
    return result;
  }
}

/** The process's single invoice sweeper. Does nothing unless WhatsApp is enabled. */
export const invoiceSweeper = new InvoiceSweeper({
  store: prismaSweepStore,
  connection: whatsapp,
  logger: appLogger,
});

export function startInvoiceSweeper(): void {
  if (env.WHATSAPP_ENABLED) invoiceSweeper.start();
}
