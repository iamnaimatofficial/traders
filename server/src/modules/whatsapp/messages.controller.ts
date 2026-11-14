import type { Request, Response } from 'express';
import { prisma } from '../../config/prisma.js';
import { validated } from '../../middleware/validate.js';
import { conflict, notFound, unauthenticated } from '../../utils/app-error.js';
import { created, ok, paginationMeta } from '../../utils/http.js';
import type { idParamSchema } from '../../utils/query.js';
import { whatsapp } from './connection.js';
import type {
  bulkReminderSchema,
  listMessagesQuerySchema,
  sendDocumentSchema,
  sendMessageSchema,
  sendStatementSchema,
} from './messages.schema.js';
import { cancelMessage, enqueue, listMessages, prismaOutbox, retryMessage, summarise } from './outbox.js';
import type { Message } from './outbox.js';
import { formatWhatsAppNumber, toWhatsAppNumber } from './phone.js';
import { POLICY, isInsideSendingWindow, nextWindowOpen, shopDay } from './policy.js';
import { getRecoverySettings } from '../recovery/recovery-settings.js';
import { sendBulkReminders } from './bulk-reminders.js';
import { queueInvoice, queueReminder, queueStatement } from './send.service.js';

/** What the delivery log shows for one message. */
export interface MessageView {
  id: string;
  kind: Message['kind'];
  /** One line saying what the message is — the text, or the document being sent. */
  summary: string;
  status: Message['status'];
  recipientName: string | null;
  customerId: string | null;
  /** Spelled the way WhatsApp will see it when the number is valid, as typed when it is not. */
  phone: string;
  body: string | null;
  attempts: number;
  /** Queued by a rule rather than a person. */
  automatic: boolean;
  /** Why it failed or was skipped, in a sentence. */
  reason: string | null;
  createdByName: string | null;
  createdAt: string;
  sentAt: string | null;
  /** When a waiting message is next due — not before. */
  nextAttemptAt: string | null;
  /** For a recovery-ladder reminder, which step it is; null otherwise. */
  reminderStep: number | null;
}

/** `maxReminders` names a ladder step as "Reminder 2 of 6"; it is read once per request. */
function describe(message: Message, maxReminders: number): string {
  switch (message.kind) {
    case 'INVOICE':
      return message.invoice ? `Invoice ${message.invoice.invoiceNumber}` : 'Invoice';
    case 'STATEMENT':
      return message.rangeFrom || message.rangeTo
        ? `Account statement, ${message.rangeFrom ?? 'start'} to ${message.rangeTo ?? 'today'}`
        : 'Account statement';
    case 'REMINDER':
      if (message.reminderStep !== null) return `Reminder ${message.reminderStep} of ${maxReminders}`;
      return message.withStatement ? 'Balance reminder with statement' : 'Balance reminder';
    case 'THANKS':
      return 'Thank-you for a payment';
    default:
      return message.body ?? '';
  }
}

export function view(message: Message, maxReminders: number): MessageView {
  const number = toWhatsAppNumber(message.toPhone);
  return {
    id: message.id,
    kind: message.kind,
    summary: describe(message, maxReminders),
    status: message.status,
    recipientName: message.recipientName,
    customerId: message.customerId,
    phone: number.ok ? formatWhatsAppNumber(number.digits) : message.toPhone,
    body: message.body,
    attempts: message.attempts,
    automatic: message.automatic,
    reason: message.reason,
    createdByName: message.createdByName,
    createdAt: message.createdAt.toISOString(),
    sentAt: message.sentAt?.toISOString() ?? null,
    nextAttemptAt: message.status === 'QUEUED' ? message.nextAttemptAt.toISOString() : null,
    reminderStep: message.reminderStep,
  };
}

/** One message's view; the recovery settings are read only when it is a ladder step. */
async function viewOne(message: Message): Promise<MessageView> {
  const maxReminders = message.reminderStep === null ? 0 : (await getRecoverySettings()).maxReminders;
  return view(message, maxReminders);
}

export async function list(req: Request, res: Response): Promise<void> {
  const { query } = validated<{ query: typeof listMessagesQuerySchema }>(req);
  const [{ rows, total }, recovery] = await Promise.all([listMessages(query), getRecoverySettings()]);
  ok(
    res,
    rows.map((row) => view(row, recovery.maxReminders)),
    paginationMeta(total, query.page, query.pageSize),
  );
}

/**
 * The numbers a person wants above the log: what went today against the cap, what
 * is waiting, what failed — and whether the sending window is open, because the
 * commonest reason a message is "stuck" is that it is evening.
 */
export async function summary(_req: Request, res: Response): Promise<void> {
  const now = new Date();
  const zone = await prismaOutbox.timezone();
  const day = shopDay(now, zone);
  const counts = await summarise(day.start, day.end);
  const open = isInsideSendingWindow(now, zone);

  ok(res, {
    ...counts,
    dailyCap: POLICY.dailyCap,
    windowOpen: open,
    windowStartHour: POLICY.windowStartHour,
    windowEndHour: POLICY.windowEndHour,
    timezone: zone,
    nextWindowOpensAt: open ? null : nextWindowOpen(now, zone).toISOString(),
  });
}

export async function send(req: Request, res: Response): Promise<void> {
  const { body } = validated<{ body: typeof sendMessageSchema }>(req);
  const user = signedIn(req);

  let recipientName = body.recipientName ?? null;
  if (body.customerId) {
    const customer = await prisma.customer.findUnique({ where: { id: body.customerId }, select: { name: true } });
    if (!customer) throw notFound('That customer was not found.');
    recipientName = customer.name;
  }

  const { message } = await enqueue({
    toPhone: body.phone,
    body: body.body,
    recipientName,
    customerId: body.customerId ?? null,
    createdBy: user,
  });
  created(res, await viewOne(message));
}

/**
 * The signed-in user, once WhatsApp is known to be on.
 *
 * Queuing for a service that is switched off would pile up messages that can never
 * go. Queuing while it is merely not connected is fine: that is what a queue is for.
 */
function signedIn(req: Request): { id: string; name: string } {
  if (!req.user) throw unauthenticated();
  if (!whatsapp.getStatus().enabled) throw conflict('WhatsApp is switched off on this server.');
  return { id: req.user.id, name: req.user.name };
}

/** 201 when something new was queued; 200 with `alreadyQueued` when the same one was already waiting. */
async function queued(res: Response, result: { message: Message; created: boolean }): Promise<void> {
  const body = { ...(await viewOne(result.message)), alreadyQueued: !result.created };
  if (result.created) created(res, body);
  else ok(res, body);
}

export async function sendInvoice(req: Request, res: Response): Promise<void> {
  const { params, body } = validated<{ params: typeof idParamSchema; body: typeof sendDocumentSchema }>(req);
  await queued(res, await queueInvoice(params.id, body.phone, signedIn(req)));
}

export async function sendStatement(req: Request, res: Response): Promise<void> {
  const { params, body } = validated<{ params: typeof idParamSchema; body: typeof sendStatementSchema }>(req);
  await queued(res, await queueStatement(params.id, body, body.phone, signedIn(req)));
}

export async function sendReminder(req: Request, res: Response): Promise<void> {
  const { params, body } = validated<{ params: typeof idParamSchema; body: typeof sendDocumentSchema }>(req);
  await queued(res, await queueReminder(params.id, body.phone, signedIn(req)));
}

export async function retry(req: Request, res: Response): Promise<void> {
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  ok(res, await viewOne(await retryMessage(params.id)));
}

export async function cancel(req: Request, res: Response): Promise<void> {
  const { params } = validated<{ params: typeof idParamSchema }>(req);
  ok(res, await viewOne(await cancelMessage(params.id)));
}

/** Reminds everyone on the Customer credits list that matches the filters — or says who would be. */
export async function sendBulk(req: Request, res: Response): Promise<void> {
  const { body } = validated<{ body: typeof bulkReminderSchema }>(req);
  const actor = signedIn(req);
  ok(res, await sendBulkReminders(body.filter, { withStatement: body.withStatement, dryRun: body.dryRun }, actor));
}
