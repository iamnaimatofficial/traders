import { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { notFound, unprocessable } from '../../utils/app-error.js';
import { enqueueUnlessPending } from './outbox.js';
import type { EnqueueResult } from './outbox.js';

/**
 * Queuing the things a person sends from a screen: an invoice, a statement, a
 * balance reminder.
 *
 * These only decide *whether* and *to whom*. What is actually sent is built later,
 * by the worker, from the records as they are at that moment. The checks here are
 * the ones worth making while the person is still looking at the screen — the
 * customer has a number, there is something to remind them of — so a refusal is
 * an immediate sentence and not a Skipped row they find in the log the next day.
 */

interface Actor {
  id: string;
  name: string;
}

interface Target {
  /** The number to send to: the one typed in the dialog, or else the customer's own. */
  phone: string;
  customerId: string;
  customerName: string;
}

function chooseNumber(override: string | undefined, onFile: string | null): string {
  const phone = (override ?? '').trim() || onFile?.trim() || '';
  if (!phone) {
    const reason = 'This customer has no phone number on file. Enter one to send to.';
    throw unprocessable(reason, { fieldErrors: { phone: [reason] } });
  }
  return phone;
}

async function loadCustomer(customerId: string, override: string | undefined): Promise<Target> {
  const customer = await prisma.customer.findUnique({
    where: { id: customerId },
    select: { id: true, name: true, phone: true },
  });
  if (!customer) throw notFound('That customer was not found.');
  return { phone: chooseNumber(override, customer.phone), customerId: customer.id, customerName: customer.name };
}

export async function queueInvoice(invoiceId: string, phone: string | undefined, actor: Actor): Promise<EnqueueResult> {
  const invoice = await prisma.invoice.findUnique({
    where: { id: invoiceId },
    select: { id: true, status: true, customer: { select: { id: true, name: true, phone: true } } },
  });
  if (!invoice) throw notFound('That invoice was not found.');
  if (invoice.status !== 'POSTED') {
    throw unprocessable('Only a posted invoice can be sent to a customer.');
  }

  return enqueueUnlessPending({
    kind: 'INVOICE',
    toPhone: chooseNumber(phone, invoice.customer.phone),
    recipientName: invoice.customer.name,
    customerId: invoice.customer.id,
    invoiceId: invoice.id,
    createdBy: actor,
  });
}

export async function queueStatement(
  customerId: string,
  range: { dateFrom?: string; dateTo?: string },
  phone: string | undefined,
  actor: Actor,
): Promise<EnqueueResult> {
  const target = await loadCustomer(customerId, phone);
  return enqueueUnlessPending({
    kind: 'STATEMENT',
    toPhone: target.phone,
    recipientName: target.customerName,
    customerId: target.customerId,
    rangeFrom: range.dateFrom ?? null,
    rangeTo: range.dateTo ?? null,
    createdBy: actor,
  });
}

export async function queueReminder(customerId: string, phone: string | undefined, actor: Actor): Promise<EnqueueResult> {
  const target = await loadCustomer(customerId, phone);

  const sum = await prisma.customerTransaction.aggregate({ where: { customerId }, _sum: { amount: true } });
  const balance = sum._sum.amount ?? new Prisma.Decimal(0);
  // Checked again when it is sent; checking here is so the person is told now.
  if (!balance.gt(0)) throw unprocessable(`${target.customerName} has no outstanding balance, so there is nothing to remind them of.`);

  return enqueueUnlessPending({
    kind: 'REMINDER',
    toPhone: target.phone,
    recipientName: target.customerName,
    customerId: target.customerId,
    createdBy: actor,
  });
}
