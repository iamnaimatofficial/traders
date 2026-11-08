import { prisma } from '../../config/prisma.js';
import { toDecimal } from '../../utils/numeric.js';
import { buildInvoiceDocument } from '../documents/invoice-document.service.js';
import { renderInvoicePdf } from '../documents/invoice-pdf.js';
import { buildStatement } from '../documents/ledger-document.service.js';
import { renderStatementPdf } from '../documents/ledger-pdf.js';
import { formatMoney } from '../documents/format.js';
import { getRecoveryStatuses, type CustomerRecovery } from '../recovery/status.store.js';
import type { Message } from './outbox.js';
import { reminderMessage } from './templates.js';
import type { TemplateGroup } from './templates.js';
import { sentBefore, voiceFor } from './voice.js';

/**
 * Turns a queued row into the thing that is actually sent — at the moment of
 * sending, not before.
 *
 * A row holds a reference, not a document. An invoice PDF is built from the
 * invoice as it stands now, a reminder's figure is the balance now, and nothing is
 * written to disk: the bytes go from here to WhatsApp and are forgotten. That is
 * why a message that waited overnight for the sending hours still says something
 * true, and why there is no folder of customers' invoices to look after.
 *
 * Customer-facing wording comes from templates.ts. `templateGroup` names the wording
 * used, so the next message of the same group to the customer uses another version.
 */

export type Outgoing =
  | { type: 'text'; text: string; templateGroup?: TemplateGroup }
  | { type: 'document'; buffer: Buffer; fileName: string; caption: string; templateGroup?: TemplateGroup }
  /** Nothing to send, for a reason worth showing in the log. */
  | { type: 'skip'; reason: string };

/** `now` is the moment of sending; figures that depend on the day are read as of then. */
export type Renderer = (message: Message, now?: Date) => Promise<Outgoing>;

const money = (currency: string, value: string) => `${currency} ${formatMoney(value)}`;

export const renderOutgoing: Renderer = async (message, now = new Date()) => {
  switch (message.kind) {
    case 'TEXT':
      return message.body?.trim() ? { type: 'text', text: message.body } : { type: 'skip', reason: 'The message has no text to send.' };
    case 'INVOICE':
      return renderInvoice(message);
    case 'STATEMENT':
      return renderStatement(message);
    case 'REMINDER':
      return renderReminder(message, now);
    default:
      return { type: 'skip', reason: 'This kind of message cannot be sent.' };
  }
};

async function renderInvoice(message: Message): Promise<Outgoing> {
  if (!message.invoiceId) return { type: 'skip', reason: 'The invoice for this message is missing.' };
  const exists = await prisma.invoice.findUnique({ where: { id: message.invoiceId }, select: { status: true } });
  if (!exists) return { type: 'skip', reason: 'The invoice no longer exists.' };
  // Only a real sale goes to a customer. A cancelled invoice sent after the fact
  // would confirm a sale that has been undone; a draft is not yet a sale at all.
  if (exists.status !== 'POSTED') return { type: 'skip', reason: 'The invoice is not a posted sale, so it was not sent.' };

  const document = await buildInvoiceDocument(message.invoiceId);
  const { currency, name } = document.business;
  const lines = [
    `${name} ki taraf se Invoice ${document.invoiceNumber}`,
    `Kul raqam: ${money(currency, document.total)}`,
    `Baqaya raqam: ${money(currency, document.balanceDue)}`,
    'Hamare sath karobar karne ka bohat shukriya.',
  ];

  return {
    type: 'document',
    buffer: await renderInvoicePdf(document),
    fileName: document.filename,
    caption: lines.join('\n'),
  };
}

async function renderStatement(message: Message): Promise<Outgoing> {
  if (!message.customerId) return { type: 'skip', reason: 'The customer for this message is missing.' };
  const exists = await prisma.customer.findUnique({ where: { id: message.customerId }, select: { id: true } });
  if (!exists) return { type: 'skip', reason: 'The customer no longer exists.' };

  const statement = await buildStatement('customer', message.customerId, {
    dateFrom: message.rangeFrom ?? undefined,
    dateTo: message.rangeTo ?? undefined,
  });
  const { currency, name } = statement.business;
  const lines = [
    `${name} ka account statement`,
    `Muddat: ${statement.periodLabel}`,
    `Baqaya raqam: ${money(currency, statement.currentBalance)}`,
  ];

  return {
    type: 'document',
    buffer: await renderStatementPdf(statement),
    fileName: `${statement.filename}.pdf`,
    caption: lines.join('\n'),
  };
}

/** Why a queued reminder was not sent, word for word as the log shows it. */
export const REMINDER_SKIP_REASONS = {
  paid: 'The customer has paid since this reminder was queued.',
  paused: 'Reminders are paused for this customer.',
  optedOut: 'The customer is marked “Don’t message”.',
  inactive: 'The customer is inactive.',
  noBalance: 'The customer has no balance to remind about.',
} as const;

interface ReminderCustomer {
  id: string;
  name: string;
  addressAs: string | null;
  active: boolean;
  whatsappOptOut: boolean;
  remindersPaused: boolean;
  status: CustomerRecovery | undefined;
}

/**
 * A reminder, worded with the figures as they are now.
 *
 * A ladder reminder (one with a step) is checked again first: a customer who has paid,
 * been paused, been marked "Don't message" or been deactivated since it was queued is
 * skipped, with the reason in the log. Its amount is the overdue amount now.
 *
 * A manual reminder (no step) reminds of the whole balance, in the short wording, and
 * can carry the account statement.
 */
async function renderReminder(message: Message, now: Date): Promise<Outgoing> {
  if (!message.customerId) return { type: 'skip', reason: 'The customer for this message is missing.' };
  const [customer, statuses] = await Promise.all([
    prisma.customer.findUnique({
      where: { id: message.customerId },
      select: { id: true, name: true, addressAs: true, active: true, whatsappOptOut: true, remindersPaused: true },
    }),
    getRecoveryStatuses({ customerIds: [message.customerId], now }),
  ]);
  if (!customer) return { type: 'skip', reason: 'The customer no longer exists.' };

  const subject = { ...customer, status: statuses.get(customer.id) };
  return message.reminderStep === null
    ? renderManualReminder(message, subject)
    : renderLadderReminder(message.reminderStep, subject);
}

const addressOf = (customer: ReminderCustomer) => customer.addressAs?.trim() || customer.name;

/** The wording group a step will use, worked out the way `reminderMessage` does, so rotation counts the right group. */
function reminderGroup(step: number, dueDate: string | null): TemplateGroup {
  if (dueDate !== null && step === 1) return 'reminder1';
  if (dueDate !== null && step === 2) return 'reminder2';
  return 'reminderShort';
}

async function renderLadderReminder(step: number, customer: ReminderCustomer): Promise<Outgoing> {
  const { status } = customer;
  if (!status || !toDecimal(status.overdueAmount).gt(0)) return { type: 'skip', reason: REMINDER_SKIP_REASONS.paid };
  if (!customer.active) return { type: 'skip', reason: REMINDER_SKIP_REASONS.inactive };
  if (customer.whatsappOptOut) return { type: 'skip', reason: REMINDER_SKIP_REASONS.optedOut };
  if (customer.remindersPaused) return { type: 'skip', reason: REMINDER_SKIP_REASONS.paused };

  // The step's own due date: the agreed day on the main ladder, the resume day on a resumed one.
  const dueDate = status.ladder?.kind === 'RESUMED' ? status.ladder.resumeDate : status.dueDate;
  const group = reminderGroup(step, dueDate);
  const [voice, count, booker] = await Promise.all([
    voiceFor(),
    sentBefore(customer.id, group),
    group === 'reminder2' ? bookerFor(customer.id) : null,
  ]);

  const rendered = reminderMessage(
    step,
    { addressAs: addressOf(customer), amount: status.overdueAmount, dueDate, daysLate: status.daysLate, booker },
    voice,
    count,
  );
  return { type: 'text', text: rendered.text, templateGroup: rendered.group };
}

async function renderManualReminder(message: Message, customer: ReminderCustomer): Promise<Outgoing> {
  // Never remind somebody who owes nothing. The balance is read now, not when the
  // reminder was queued, so a payment made in between cancels it.
  const { status } = customer;
  if (!status || !toDecimal(status.balance).gt(0)) return { type: 'skip', reason: REMINDER_SKIP_REASONS.noBalance };

  const [voice, count] = await Promise.all([voiceFor(), sentBefore(customer.id, 'reminderShort')]);
  const rendered = reminderMessage(
    null,
    { addressAs: addressOf(customer), amount: status.balance, dueDate: null, daysLate: status.daysLate, booker: null },
    voice,
    count,
  );
  if (!message.withStatement) return { type: 'text', text: rendered.text, templateGroup: rendered.group };

  // One message, not two: the statement goes as a document and the reminder is its
  // caption, so the customer is not messaged twice for the same thing.
  const statement = await buildStatement('customer', customer.id, {
    dateFrom: message.rangeFrom ?? undefined,
    dateTo: message.rangeTo ?? undefined,
  });
  return {
    type: 'document',
    buffer: await renderStatementPdf(statement),
    fileName: `${statement.filename}.pdf`,
    caption: rendered.text,
    templateGroup: rendered.group,
  };
}

/**
 * Who will call on the customer: the order booker of their latest booked invoice, or
 * failing that the first booker assigned to their area. Null when there is neither.
 */
export async function bookerFor(customerId: string): Promise<string | null> {
  const invoice = await prisma.invoice.findFirst({
    where: { customerId, orderBookerId: { not: null } },
    orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    select: { orderBooker: { select: { name: true } } },
  });
  if (invoice?.orderBooker) return invoice.orderBooker.name;

  const route = await prisma.userRoute.findFirst({
    where: { area: { customers: { some: { id: customerId } } } },
    orderBy: { assignedAt: 'asc' },
    select: { user: { select: { name: true } } },
  });
  return route?.user.name ?? null;
}
