import { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { buildInvoiceDocument, loadBusiness } from '../documents/invoice-document.service.js';
import { renderInvoicePdf } from '../documents/invoice-pdf.js';
import { buildStatement } from '../documents/ledger-document.service.js';
import { renderStatementPdf } from '../documents/ledger-pdf.js';
import { formatDate, formatMoney } from '../documents/format.js';
import type { Message } from './outbox.js';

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
 * Wording is plain English for now. It is deliberately short and fixed: a message
 * that reads like a form letter is one a customer is less likely to report.
 */

export type Outgoing =
  | { type: 'text'; text: string }
  | { type: 'document'; buffer: Buffer; fileName: string; caption: string }
  /** Nothing to send, for a reason worth showing in the log. */
  | { type: 'skip'; reason: string };

export type Renderer = (message: Message) => Promise<Outgoing>;

const money = (currency: string, value: string) => `${currency} ${formatMoney(value)}`;

export const renderOutgoing: Renderer = async (message) => {
  switch (message.kind) {
    case 'TEXT':
      return message.body?.trim() ? { type: 'text', text: message.body } : { type: 'skip', reason: 'The message has no text to send.' };
    case 'INVOICE':
      return renderInvoice(message);
    case 'STATEMENT':
      return renderStatement(message);
    case 'REMINDER':
      return renderReminder(message);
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

async function renderReminder(message: Message): Promise<Outgoing> {
  if (!message.customerId) return { type: 'skip', reason: 'The customer for this message is missing.' };
  const customer = await prisma.customer.findUnique({ where: { id: message.customerId }, select: { name: true } });
  if (!customer) return { type: 'skip', reason: 'The customer no longer exists.' };

  const sum = await prisma.customerTransaction.aggregate({
    where: { customerId: message.customerId },
    _sum: { amount: true },
  });
  const balance = sum._sum.amount ?? new Prisma.Decimal(0);
  // Never remind somebody who owes nothing — the balance is read now, not when the
  // reminder was queued, so a payment made in between cancels it.
  if (!balance.gt(0)) return { type: 'skip', reason: 'The customer has no balance to remind about.' };

  const business = await loadBusiness();
  const lines = [
    `Assalam o Alaikum ${customer.name},`,
    '',
    `${business.name} ki taraf se yaad dehani: ${formatDate(new Date(), business.timezone)} tak aap ka baqaya balance ${money(business.currency, balance.toFixed(2))} hai.`,
  ];

  if (!message.withStatement) {
    lines.push(
      'Meherbani farma kar jald az jald adaigi kar dein. Agar aap pehle hi adaigi kar chuke hain to is message ko nazar andaz kar dein.',
      '',
      'Aap ke taawun ka bohat shukriya.',
    );
    return { type: 'text', text: lines.join('\n') };
  }

  // One message, not two: the statement goes as a document and the reminder is its
  // caption, so the customer is not messaged twice for the same thing.
  lines.push(
    'Aap ka account statement saath mansalik hai. Agar aap pehle hi adaigi kar chuke hain to is message ko nazar andaz kar dein.',
    '',
    'Aap ke taawun ka bohat shukriya.',
  );
  const statement = await buildStatement('customer', message.customerId, {
    dateFrom: message.rangeFrom ?? undefined,
    dateTo: message.rangeTo ?? undefined,
  });
  return {
    type: 'document',
    buffer: await renderStatementPdf(statement),
    fileName: `${statement.filename}.pdf`,
    caption: lines.join('\n'),
  };
}
