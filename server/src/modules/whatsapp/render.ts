import { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { localDateKey, localTimeKey } from '../../utils/date-range.js';
import { decimalToString, toDecimal } from '../../utils/numeric.js';
import { buildInvoiceDocument } from '../documents/invoice-document.service.js';
import { renderInvoicePdf } from '../documents/invoice-pdf.js';
import { buildStatement } from '../documents/ledger-document.service.js';
import { renderStatementPdf } from '../documents/ledger-pdf.js';
import { formatMoney } from '../documents/format.js';
import { getRecoverySettings } from '../recovery/recovery-settings.js';
import { addDaysToKey } from '../recovery/status.js';
import { getRecoveryStatuses, type CustomerRecovery } from '../recovery/status.store.js';
import type { Message } from './outbox.js';
import { pictureLanguage } from './pictures/picture.js';
import type { PictureSpec, ReminderPicture } from './pictures/picture.js';
import { pictureBusiness, pictureOrNull } from './pictures/pictures.js';
import { getSettings } from './settings.js';
import { invoiceMessage, reminderMessage, thankYouMessage } from './templates.js';
import type { MessageLanguage, Rendered, TemplateGroup } from './templates.js';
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
 *
 * Thank-yous and reminders go as a picture (see pictures/), with their wording as its
 * caption, while pictures are switched on in Settings → WhatsApp; as the wording alone
 * when they are off, or whenever no picture can be drawn.
 */

export type Outgoing =
  | { type: 'text'; text: string; templateGroup?: TemplateGroup }
  | { type: 'image'; buffer: Buffer; caption: string; templateGroup?: TemplateGroup }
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
    case 'THANKS':
      return renderThanks(message);
    default:
      return { type: 'skip', reason: 'This kind of message cannot be sent.' };
  }
};

const addressOf = (customer: { name: string; addressAs: string | null }) => customer.addressAs?.trim() || customer.name;

/**
 * The message as a picture with its wording as the caption, or the wording alone when the
 * shop has pictures switched off or none can be drawn. `build` gathers what the picture
 * shows, and runs only when one is wanted. The switch is read at sending, like the wording.
 */
async function withPicture(rendered: Rendered, build: () => Promise<PictureSpec>): Promise<Outgoing> {
  const { sendPictures } = await getSettings();
  const picture = sendPictures ? await pictureOrNull(build) : null;
  return picture
    ? { type: 'image', buffer: picture, caption: rendered.text, templateGroup: rendered.group }
    : { type: 'text', text: rendered.text, templateGroup: rendered.group };
}

/** What the customer owes now, from the whole ledger. Zero or less means nothing is owed. */
async function ledgerBalance(customerId: string): Promise<string> {
  const total = await prisma.customerTransaction.aggregate({ where: { customerId }, _sum: { amount: true } });
  return decimalToString(total._sum.amount ?? new Prisma.Decimal(0));
}

/**
 * The invoice as a PDF, captioned in the new-invoice wording.
 *
 * `{total}`, `{paid}` and the number come from the invoice document; `{balance}` is the
 * customer's whole balance now, and the due date is the invoice's local date plus the agreed days.
 * Nothing is owed afterwards, and the paid-in-full wording leaves the due date out.
 */
async function renderInvoice(message: Message): Promise<Outgoing> {
  if (!message.invoiceId) return { type: 'skip', reason: 'The invoice for this message is missing.' };
  const invoice = await prisma.invoice.findUnique({
    where: { id: message.invoiceId },
    select: { status: true, customer: { select: { id: true, name: true, addressAs: true } } },
  });
  if (!invoice) return { type: 'skip', reason: 'The invoice no longer exists.' };
  // Only a real sale goes to a customer. A cancelled invoice sent after the fact
  // would confirm a sale that has been undone; a draft is not yet a sale at all.
  if (invoice.status !== 'POSTED') return { type: 'skip', reason: 'The invoice is not a posted sale, so it was not sent.' };

  const [document, balance, recovery, voice] = await Promise.all([
    buildInvoiceDocument(message.invoiceId),
    ledgerBalance(invoice.customer.id),
    getRecoverySettings(),
    voiceFor(),
  ]);
  const group = invoiceGroup(balance);
  const rendered = invoiceMessage(
    {
      addressAs: addressOf(invoice.customer),
      invoiceNumber: document.invoiceNumber,
      total: document.total,
      paid: document.paidAmount,
      balance,
      dueDate: addDaysToKey(localDateKey(document.date, document.business.timezone), recovery.agreedDays),
    },
    voice,
    await sentBefore(invoice.customer.id, group),
  );

  return {
    type: 'document',
    buffer: await renderInvoicePdf(document),
    fileName: document.filename,
    caption: rendered.text,
    templateGroup: rendered.group,
  };
}

/** The wording group the caption will use, worked out the way `invoiceMessage` does, so rotation counts the right group. */
const invoiceGroup = (balance: string): TemplateGroup => (toDecimal(balance).gt(0) ? 'invoice' : 'invoicePaid');

/** Why a queued thank-you was not sent, word for word as the log shows it. */
export const THANKS_SKIP_REASONS = {
  paymentGone: 'The payment is no longer on the customer’s account.',
} as const;

/**
 * A thank-you for a payment, worded with the figures as they are now: the amount paid, and what
 * the customer still owes (or the account-clear wording when nothing is left). Sent as the
 * receipt picture, with that wording as its caption.
 *
 * Skipped when the payment's ledger entry has gone since it was queued, or the customer has been
 * marked "Don't message" while it waited.
 */
async function renderThanks(message: Message): Promise<Outgoing> {
  if (!message.paymentId) return { type: 'skip', reason: 'The payment for this message is missing.' };
  if (!message.customerId) return { type: 'skip', reason: 'The customer for this message is missing.' };

  const [customer, entry, payment] = await Promise.all([
    prisma.customer.findUnique({
      where: { id: message.customerId },
      select: { id: true, name: true, addressAs: true, whatsappOptOut: true },
    }),
    prisma.customerTransaction.findFirst({
      where: { customerId: message.customerId, type: 'PAYMENT', referenceType: 'PAYMENT', referenceId: message.paymentId },
      select: { id: true, amount: true, createdAt: true },
    }),
    prisma.payment.findUnique({
      where: { id: message.paymentId },
      select: {
        amount: true,
        date: true,
        paymentMethod: true,
        method: { select: { isCash: true } },
        receivedBy: { select: { name: true } },
      },
    }),
  ]);
  if (!customer) return { type: 'skip', reason: 'The customer no longer exists.' };
  if (!entry || !payment) return { type: 'skip', reason: THANKS_SKIP_REASONS.paymentGone };
  if (customer.whatsappOptOut) return { type: 'skip', reason: REMINDER_SKIP_REASONS.optedOut };

  const balance = await ledgerBalance(customer.id);
  const group: TemplateGroup = toDecimal(balance).gt(0) ? 'thanks' : 'thanksClear';
  const [voice, count] = await Promise.all([voiceFor(), sentBefore(customer.id, group)]);

  const amount = decimalToString(payment.amount);
  const rendered = thankYouMessage({ addressAs: addressOf(customer), amount, balance }, voice, count);
  return withPicture(rendered, async () => {
    const [business, before] = await Promise.all([pictureBusiness(), balanceBefore(customer.id, entry, balance)]);
    return {
      kind: 'thanks',
      language: pictureLanguage(voice.language),
      business,
      customer: addressOf(customer),
      paidOn: localDateKey(payment.date, business.timezone),
      paidAt: localTimeKey(payment.date, business.timezone),
      method: payment.paymentMethod,
      cash: payment.method?.isCash ?? false,
      amount,
      balance,
      before,
      receivedBy: payment.receivedBy?.name ?? null,
    };
  });
}

/**
 * What was owed just before a payment, while nothing else has touched the account since: the
 * balance now less the payment's own entry. Null once anything has, because "before", less what
 * was received, would no longer come to what remains, and a receipt whose sums do not add up is
 * worse than one without the line.
 */
async function balanceBefore(
  customerId: string,
  entry: { id: string; amount: Prisma.Decimal; createdAt: Date },
  balance: string,
): Promise<string | null> {
  const since = await prisma.customerTransaction.count({
    where: { customerId, id: { not: entry.id }, createdAt: { gte: entry.createdAt } },
  });
  return since > 0 ? null : decimalToString(toDecimal(balance).minus(entry.amount));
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
 *
 * Both go as the reminder picture with the wording as its caption, except a manual one
 * with the statement, where the statement is the attachment and the wording its caption.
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
    ? renderManualReminder(message, subject, now)
    : renderLadderReminder(message.reminderStep, subject, now);
}

/** The reminder picture for a customer, dated today in the shop's own time zone. */
async function reminderPicture(
  customer: ReminderCustomer,
  language: MessageLanguage,
  now: Date,
  figures: Pick<ReminderPicture, 'amount' | 'due' | 'booker'>,
): Promise<ReminderPicture> {
  const business = await pictureBusiness();
  return {
    kind: 'reminder',
    language: pictureLanguage(language),
    business,
    customer: addressOf(customer),
    today: localDateKey(now, business.timezone),
    ...figures,
  };
}

/** The wording group a step will use, worked out the way `reminderMessage` does, so rotation counts the right group. */
function reminderGroup(step: number, dueDate: string | null): TemplateGroup {
  if (dueDate !== null && step === 1) return 'reminder1';
  if (dueDate !== null && step === 2) return 'reminder2';
  return 'reminderShort';
}

async function renderLadderReminder(step: number, customer: ReminderCustomer, now: Date): Promise<Outgoing> {
  const { status } = customer;
  if (!status || !toDecimal(status.overdueAmount).gt(0)) return { type: 'skip', reason: REMINDER_SKIP_REASONS.paid };
  if (!customer.active) return { type: 'skip', reason: REMINDER_SKIP_REASONS.inactive };
  if (customer.whatsappOptOut) return { type: 'skip', reason: REMINDER_SKIP_REASONS.optedOut };
  if (customer.remindersPaused) return { type: 'skip', reason: REMINDER_SKIP_REASONS.paused };

  // A resumed round follows a visit, so it never restarts the friendly and firm
  // wording: every step uses the short reminder, and the due date stays the real one.
  const resumed = status.ladder?.kind === 'RESUMED';
  const wordingStep = resumed ? null : step;
  const dueDate = status.dueDate;
  const group = resumed ? 'reminderShort' : reminderGroup(step, dueDate);
  const [voice, count, booker] = await Promise.all([
    voiceFor(),
    sentBefore(customer.id, group),
    group === 'reminder2' ? bookerFor(customer.id) : null,
  ]);

  const rendered = reminderMessage(
    wordingStep,
    { addressAs: addressOf(customer), amount: status.overdueAmount, dueDate, daysLate: status.daysLate, booker },
    voice,
    count,
  );
  // The picture names who will call at every step, not only in the wording that mentions them.
  return withPicture(rendered, async () =>
    reminderPicture(customer, voice.language, now, {
      amount: status.overdueAmount,
      due: dueDate !== null && status.daysLate > 0 ? { date: dueDate, daysLate: status.daysLate } : null,
      booker: booker ?? (await bookerFor(customer.id)),
    }),
  );
}

async function renderManualReminder(message: Message, customer: ReminderCustomer, now: Date): Promise<Outgoing> {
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
  if (!message.withStatement) {
    // The whole balance, which need not all be late: so no "open since" date on this one.
    return withPicture(rendered, async () =>
      reminderPicture(customer, voice.language, now, { amount: status.balance, due: null, booker: await bookerFor(customer.id) }),
    );
  }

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
