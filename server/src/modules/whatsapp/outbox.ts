import { Prisma } from '@prisma/client';
import type { WhatsAppMessage, WhatsAppMessageKind, WhatsAppMessageStatus } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { notFound, unprocessable } from '../../utils/app-error.js';
import { skipFor } from '../../utils/query.js';
import { toWhatsAppNumber } from './phone.js';
import { POLICY } from './policy.js';

/**
 * The outbox: what is waiting to be sent, and the record of what was.
 *
 * Everything that wants a WhatsApp message sent — a person pressing a button now,
 * a rule in a later step — goes through `enqueue`, and nothing sends from a
 * request. The worker takes rows from here one at a time, at its own pace, which
 * is what makes the rate limits enforceable: there is exactly one place a message
 * leaves from.
 */

/** A row, with the number of the invoice it refers to when it has one — what the log names it by. */
export type Message = WhatsAppMessage & { invoice?: { invoiceNumber: string } | null };

const withInvoice = { invoice: { select: { invoiceNumber: true } } } as const;

export interface EnqueueInput {
  kind?: WhatsAppMessageKind;
  /** The number as given. Checked here, so a bad one is refused while the person is still looking. */
  toPhone: string;
  /** The text, for kind TEXT. Documents and reminders are built at sending time and have none. */
  body?: string | null;
  recipientName?: string | null;
  customerId?: string | null;
  invoiceId?: string | null;
  /** Local dates (YYYY-MM-DD) bounding a statement; both absent means all activity. */
  rangeFrom?: string | null;
  rangeTo?: string | null;
  /** Set for work queued by a rule, so doing it twice queues it once. */
  dedupeKey?: string | null;
  /** Queued by a rule, not a person. */
  automatic?: boolean;
  /** Lower goes first; the default 0 is for anything a person is waiting on. */
  priority?: number;
  /** For a reminder: attach the account statement as a PDF. */
  withStatement?: boolean;
  /** After this it is skipped rather than sent. Leave out for a message that should wait as long as it takes. */
  expiresAt?: Date | null;
  /** For a recovery-ladder reminder: which step it is. Null for a manual reminder. */
  reminderStep?: number | null;
  /** For a thank-you: the payment it thanks for. */
  paymentId?: string | null;
  /**
   * When it is queued, from the caller's clock: its `createdAt`, and the earliest it may
   * go. Leave out to use the database's clock. A sweeper passes its own, so a rule that
   * reads "the last 24 hours" back reads the same clock it wrote with.
   */
  at?: Date;
  createdBy?: { id: string; name: string } | null;
}

export interface EnqueueResult {
  message: Message;
  /** False when `dedupeKey` matched an existing row, which is returned instead. */
  created: boolean;
}

export async function enqueue(input: EnqueueInput): Promise<EnqueueResult> {
  const number = toWhatsAppNumber(input.toPhone);
  if (!number.ok) throw unprocessable(number.reason, { fieldErrors: { phone: [number.reason] } });

  try {
    const message = await prisma.whatsAppMessage.create({
      data: {
        kind: input.kind ?? 'TEXT',
        toPhone: input.toPhone.trim(),
        recipientName: input.recipientName?.trim() || null,
        customerId: input.customerId ?? null,
        body: input.body ?? null,
        invoiceId: input.invoiceId ?? null,
        rangeFrom: input.rangeFrom ?? null,
        rangeTo: input.rangeTo ?? null,
        dedupeKey: input.dedupeKey ?? null,
        createdById: input.createdBy?.id ?? null,
        createdByName: input.createdBy?.name ?? (input.automatic ? 'Automatic' : null),
        automatic: input.automatic ?? false,
        priority: input.priority ?? 0,
        withStatement: input.withStatement ?? false,
        expiresAt: input.expiresAt ?? null,
        reminderStep: input.reminderStep ?? null,
        paymentId: input.paymentId ?? null,
        ...(input.at ? { createdAt: input.at, nextAttemptAt: input.at } : {}),
      },
    });
    return { message: await prisma.whatsAppMessage.findUniqueOrThrow({ where: { id: message.id }, include: withInvoice }), created: true };
  } catch (error) {
    if (input.dedupeKey && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const existing = await prisma.whatsAppMessage.findUnique({ where: { dedupeKey: input.dedupeKey }, include: withInvoice });
      if (existing) return { message: existing, created: false };
    }
    throw error;
  }
}

/**
 * Records, in the log, a message that was never going to be sent — an automatic
 * invoice for a number that cannot be messaged. It is the one case where nothing is
 * queued but something is worth showing: the shop can see which customer needs a
 * better number. Idempotent on `dedupeKey`.
 */
export async function recordSkipped(input: EnqueueInput, reason: string): Promise<void> {
  try {
    await prisma.whatsAppMessage.create({
      data: {
        kind: input.kind ?? 'TEXT',
        status: 'SKIPPED',
        reason,
        toPhone: input.toPhone.trim(),
        recipientName: input.recipientName?.trim() || null,
        customerId: input.customerId ?? null,
        invoiceId: input.invoiceId ?? null,
        dedupeKey: input.dedupeKey ?? null,
        automatic: input.automatic ?? false,
        createdByName: input.automatic ? 'Automatic' : (input.createdBy?.name ?? null),
      },
    });
  } catch (error) {
    if (input.dedupeKey && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return;
    throw error;
  }
}

/**
 * Queues a document, unless the same one is already on its way to the same number.
 *
 * For a person pressing a button: a double-click, or two staff both sending the
 * same invoice, should produce one message, not two. Once it has been sent a
 * second press is a deliberate resend and is allowed.
 */
export async function enqueueUnlessPending(input: EnqueueInput): Promise<EnqueueResult> {
  const existing = await prisma.whatsAppMessage.findFirst({
    where: {
      status: { in: ['QUEUED', 'SENDING'] },
      kind: input.kind ?? 'TEXT',
      toPhone: input.toPhone.trim(),
      customerId: input.customerId ?? null,
      invoiceId: input.invoiceId ?? null,
      rangeFrom: input.rangeFrom ?? null,
      rangeTo: input.rangeTo ?? null,
    },
    include: withInvoice,
  });
  if (existing) return { message: existing, created: false };
  return enqueue(input);
}

export interface ListQuery {
  status: 'all' | WhatsAppMessageStatus;
  search: string;
  page: number;
  pageSize: number;
}

export async function listMessages(query: ListQuery): Promise<{ rows: Message[]; total: number }> {
  const where: Prisma.WhatsAppMessageWhereInput = {
    ...(query.status === 'all' ? {} : { status: query.status }),
    ...(query.search
      ? {
          OR: [
            { recipientName: { contains: query.search, mode: 'insensitive' } },
            { toPhone: { contains: query.search } },
            { body: { contains: query.search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
  const [rows, total] = await prisma.$transaction([
    prisma.whatsAppMessage.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: withInvoice,
      skip: skipFor(query),
      take: query.pageSize,
    }),
    prisma.whatsAppMessage.count({ where }),
  ]);
  return { rows, total };
}

/** A message that failed, or was skipped, goes back in the queue for a fresh run of tries. */
export async function retryMessage(id: string, now = new Date()): Promise<Message> {
  const message = await prisma.whatsAppMessage.findUnique({ where: { id } });
  if (!message) throw notFound('That message was not found.');
  if (message.status !== 'FAILED' && message.status !== 'SKIPPED') {
    throw unprocessable('Only a message that failed or was skipped can be tried again.');
  }
  // The number may have been skipped on a stale "not on WhatsApp" answer; ask again.
  const number = toWhatsAppNumber(message.toPhone);
  if (number.ok) await prisma.whatsAppNumber.deleteMany({ where: { phone: number.digits } });

  const updated = await prisma.whatsAppMessage.updateMany({
    where: { id, status: message.status },
    data: { status: 'QUEUED', attempts: 0, nextAttemptAt: now, reason: null, lockedAt: null },
  });
  if (updated.count === 0) throw unprocessable('That message has just changed. Refresh and try again.');
  return prisma.whatsAppMessage.findUniqueOrThrow({ where: { id }, include: withInvoice });
}

/** Withdraws a message that has not gone yet. Once the worker has it, it is too late. */
export async function cancelMessage(id: string): Promise<Message> {
  const message = await prisma.whatsAppMessage.findUnique({ where: { id } });
  if (!message) throw notFound('That message was not found.');
  const updated = await prisma.whatsAppMessage.updateMany({
    where: { id, status: 'QUEUED' },
    data: { status: 'CANCELLED', reason: 'Cancelled before it was sent.' },
  });
  if (updated.count === 0) throw unprocessable('Only a message that is still waiting can be cancelled.');
  return prisma.whatsAppMessage.findUniqueOrThrow({ where: { id }, include: withInvoice });
}

export interface Summary {
  sentToday: number;
  queued: number;
  /** Failed and not yet dealt with — the number a person should look at. */
  failed: number;
}

export async function summarise(dayStart: Date, dayEnd: Date): Promise<Summary> {
  const [sentToday, queued, failed] = await prisma.$transaction([
    prisma.whatsAppMessage.count({ where: { status: 'SENT', sentAt: { gte: dayStart, lt: dayEnd } } }),
    prisma.whatsAppMessage.count({ where: { status: { in: ['QUEUED', 'SENDING'] } } }),
    prisma.whatsAppMessage.count({ where: { status: 'FAILED' } }),
  ]);
  return { sentToday, queued, failed };
}

// --- What the worker does with the table -------------------------------------

/**
 * The worker's view of the queue. An interface so the worker's decisions can be
 * tested against a plain object, and the SQL against a database, separately.
 */
export interface OutboxStore {
  /** Takes the next message that is due, or none. Counts the attempt. */
  claim(now: Date): Promise<Message | null>;
  /** `templateGroup` is the wording used, kept so the next message of that group uses another version. */
  markSent(id: string, waMessageId: string | null, now: Date, templateGroup?: string | null): Promise<void>;
  markSkipped(id: string, reason: string): Promise<void>;
  /** Puts it back to wait for another try. */
  markRetry(id: string, reason: string, nextAttemptAt: Date): Promise<void>;
  markFailed(id: string, reason: string): Promise<void>;
  /** Gives up on rows a dead process left mid-send. Returns how many. */
  failStale(now: Date): Promise<number>;
  /** Drops waiting messages whose time has run out. Returns how many. */
  expireDue(now: Date): Promise<number>;
  sentBetween(start: Date, end: Date): Promise<number>;
  getNumber(phone: string): Promise<{ registered: boolean; jid: string | null; checkedAt: Date } | null>;
  saveNumber(phone: string, registered: boolean, jid: string | null, now: Date): Promise<void>;
  /** The shop's time zone. */
  timezone(): Promise<string>;
}

export const prismaOutbox: OutboxStore = {
  async claim(now) {
    const next = await prisma.whatsAppMessage.findFirst({
      where: {
        status: 'QUEUED',
        nextAttemptAt: { lte: now },
        // Never hand out a message whose time has run out, even in the moment before
        // the sweep that marks it so.
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      // Priority first, so a flood of scheduled reminders never holds up an invoice.
      orderBy: [{ priority: 'asc' }, { nextAttemptAt: 'asc' }, { createdAt: 'asc' }],
    });
    if (!next) return null;
    // Compare-and-set. There is only ever one worker, but a person cancelling the
    // same row is a second writer, and losing that race must not send a message
    // they just withdrew.
    const taken = await prisma.whatsAppMessage.updateMany({
      where: { id: next.id, status: 'QUEUED' },
      data: { status: 'SENDING', lockedAt: now, attempts: { increment: 1 } },
    });
    if (taken.count === 0) return null;
    return prisma.whatsAppMessage.findUnique({ where: { id: next.id } });
  },

  async markSent(id, waMessageId, now, templateGroup = null) {
    await prisma.whatsAppMessage.update({
      where: { id },
      data: { status: 'SENT', sentAt: now, waMessageId, reason: null, lockedAt: null, templateGroup },
    });
  },

  async markSkipped(id, reason) {
    await prisma.whatsAppMessage.update({ where: { id }, data: { status: 'SKIPPED', reason, lockedAt: null } });
  },

  async markRetry(id, reason, nextAttemptAt) {
    await prisma.whatsAppMessage.update({
      where: { id },
      data: { status: 'QUEUED', reason, nextAttemptAt, lockedAt: null },
    });
  },

  async markFailed(id, reason) {
    await prisma.whatsAppMessage.update({ where: { id }, data: { status: 'FAILED', reason, lockedAt: null } });
  },

  async failStale(now) {
    const cutoff = new Date(now.getTime() - POLICY.staleSendingMs);
    // Failed, not re-queued. The process died somewhere between handing the message
    // to WhatsApp and writing down that it had; sending it again could mean the
    // customer gets it twice, and that is worse than a person pressing Retry.
    const result = await prisma.whatsAppMessage.updateMany({
      where: { status: 'SENDING', lockedAt: { lt: cutoff } },
      data: {
        status: 'FAILED',
        lockedAt: null,
        reason: 'Interrupted while sending. It may or may not have reached the customer — check before sending again.',
      },
    });
    return result.count;
  },

  async expireDue(now) {
    const result = await prisma.whatsAppMessage.updateMany({
      where: { status: 'QUEUED', expiresAt: { lte: now } },
      data: { status: 'SKIPPED', reason: 'It waited too long to be sent, so it was dropped rather than arrive late.' },
    });
    return result.count;
  },

  sentBetween: (start, end) =>
    prisma.whatsAppMessage.count({ where: { status: 'SENT', sentAt: { gte: start, lt: end } } }),

  async getNumber(phone) {
    return prisma.whatsAppNumber.findUnique({ where: { phone }, select: { registered: true, jid: true, checkedAt: true } });
  },

  async saveNumber(phone, registered, jid, now) {
    await prisma.whatsAppNumber.upsert({
      where: { phone },
      create: { phone, registered, jid, checkedAt: now },
      update: { registered, jid, checkedAt: now },
    });
  },

  async timezone() {
    const business = await prisma.business.findFirst({ select: { timezone: true } });
    return business?.timezone ?? 'Asia/Karachi';
  },
};
