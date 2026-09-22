import { LedgerEntryType, PaymentPartyType, Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { resolvePaymentMethod } from '../payment-methods/payment-method.service.js';
import { logger } from '../../config/logger.js';
import { notFound, unprocessable } from '../../utils/app-error.js';
import { decimalToString, toDecimal } from '../../utils/numeric.js';
import type { CreatePaymentInput, ListPaymentsQuery } from './payment.schema.js';

/**
 * Payments.
 *
 * A payment always writes two records in one transaction: the `Payment` itself,
 * which is the cash event, and the matching ledger entry, which is what the
 * balance is derived from. Neither is meaningful without the other, so they
 * either both land or neither does.
 *
 * Sign convention, shared with invoices and opening balances:
 *   customer ledger — positive means the customer owes the business
 *   supplier ledger — positive means the business owes the supplier
 * A payment is therefore always negative on both sides.
 */

/**
 * Overpayment policy — stated explicitly, as the plan requires.
 *
 * A payment larger than the outstanding balance is ACCEPTED, and leaves the
 * party in credit (a negative balance). Refusing money a customer has already
 * handed over would be worse than recording it, and paying a supplier ahead of a
 * delivery is ordinary practice. The resulting advance is visible on the ledger
 * and reported back to the caller so the operator sees what they created.
 *
 * Note this differs from an invoice, where paying more than the document total
 * is refused: there the excess is a data-entry error against one specific
 * document, not a deliberate advance against an account.
 *
 * A business that wants payments capped at the balance changes this to 'block'.
 */
const OVERPAYMENT_POLICY: 'allow' | 'block' = 'allow';

const paymentSelect = {
  id: true,
  partyType: true,
  customerId: true,
  supplierId: true,
  amount: true,
  date: true,
  paymentMethod: true,
  paymentMethodId: true,
  reference: true,
  notes: true,
  createdAt: true,
  customer: { select: { id: true, name: true } },
  supplier: { select: { id: true, companyName: true } },
  createdBy: { select: { name: true } },
} satisfies Prisma.PaymentSelect;

type PaymentRow = Prisma.PaymentGetPayload<{ select: typeof paymentSelect }>;

export interface PaymentView {
  id: string;
  partyType: PaymentPartyType;
  partyId: string;
  /** Customer name or supplier company name, whichever applies. */
  partyName: string;
  amount: string;
  date: Date;
  paymentMethod: string;
  /** Null for a row whose method was free text matching no configured method. */
  paymentMethodId: string | null;
  reference: string | null;
  notes: string | null;
  createdByName: string;
  createdAt: Date;
}

function toView(row: PaymentRow): PaymentView {
  const isCustomer = row.partyType === PaymentPartyType.CUSTOMER;
  return {
    id: row.id,
    partyType: row.partyType,
    partyId: (isCustomer ? row.customerId : row.supplierId) ?? '',
    partyName: (isCustomer ? row.customer?.name : row.supplier?.companyName) ?? 'Unknown',
    amount: decimalToString(row.amount),
    date: row.date,
    paymentMethod: row.paymentMethod,
    paymentMethodId: row.paymentMethodId,
    reference: row.reference,
    notes: row.notes,
    createdByName: row.createdBy.name,
    createdAt: row.createdAt,
  };
}

export interface RecordPaymentResult {
  payment: PaymentView;
  /** Balance before this payment was applied. */
  balanceBefore: string;
  /** Balance after it. Negative means the party is now in credit. */
  balanceAfter: string;
  /** True when the payment exceeded what was owed, leaving an advance. */
  leavesAdvance: boolean;
  replayed: boolean;
}

/** Sums a party's ledger. Positive means money is owed to whoever is not paying. */
async function partyBalance(
  client: Prisma.TransactionClient | typeof prisma,
  partyType: PaymentPartyType,
  partyId: string,
): Promise<Prisma.Decimal> {
  if (partyType === PaymentPartyType.CUSTOMER) {
    const result = await client.customerTransaction.aggregate({
      where: { customerId: partyId },
      _sum: { amount: true },
    });
    return result._sum.amount ?? new Prisma.Decimal(0);
  }

  const result = await client.supplierTransaction.aggregate({
    where: { supplierId: partyId },
    _sum: { amount: true },
  });
  return result._sum.amount ?? new Prisma.Decimal(0);
}

async function findPaymentRow(id: string): Promise<PaymentRow> {
  const row = await prisma.payment.findUnique({ where: { id }, select: paymentSelect });
  if (!row) throw notFound('That payment was not found.');
  return row;
}

/**
 * Posts a payment and its ledger entry together.
 *
 * Split out so `recordPayment` can wrap it in the idempotency handling without
 * the transaction body disappearing into nested closures.
 */
async function postPayment(input: CreatePaymentInput, actorId: string): Promise<string> {
  const isCustomer = input.partyType === PaymentPartyType.CUSTOMER;
  const partyId = (isCustomer ? input.customerId : input.supplierId) as string;
  const amount = toDecimal(input.amount);

  return prisma.$transaction(async (tx) => {
    // The party is read inside the transaction so a concurrent deactivation
    // cannot slip a payment past the check.
    if (isCustomer) {
      const customer = await tx.customer.findUnique({ where: { id: partyId }, select: { id: true, active: true } });
      if (!customer) throw notFound('That customer was not found.');
      if (!customer.active) {
        throw unprocessable('That customer is inactive, so a payment cannot be recorded against them.', {
          fieldErrors: { customerId: ['Choose an active customer.'] },
        });
      }
    } else {
      const supplier = await tx.supplier.findUnique({ where: { id: partyId }, select: { id: true, active: true } });
      if (!supplier) throw notFound('That supplier was not found.');
      if (!supplier.active) {
        throw unprocessable('That supplier is inactive, so a payment cannot be recorded against them.', {
          fieldErrors: { supplierId: ['Choose an active supplier.'] },
        });
      }
    }

    if (OVERPAYMENT_POLICY === 'block') {
      const balanceBefore = await partyBalance(tx, input.partyType, partyId);
      if (amount.gt(balanceBefore)) {
        throw unprocessable(`That is more than the ${decimalToString(balanceBefore)} outstanding.`, {
          fieldErrors: { amount: ['The amount is greater than the outstanding balance.'] },
        });
      }
    }

    const date = input.date ?? new Date();

    const payment = await tx.payment.create({
      data: {
        partyType: input.partyType,
        customerId: isCustomer ? partyId : null,
        supplierId: isCustomer ? null : partyId,
        amount,
        date,
        // Resolved rather than stored raw: this links the row to the method
        // table, which is what lets cash figures tell a till receipt from a
        // bank transfer, and normalises the snapshot to the method's own
        // spelling.
        ...(await resolvePaymentMethod(input, tx)),
        reference: input.reference ?? null,
        clientRequestId: input.clientRequestId ?? null,
        notes: input.notes ?? null,
        createdById: actorId,
      },
      select: { id: true },
    });

    // The ledger entry is what balances are derived from; the payment row alone
    // would leave the outstanding figure unchanged.
    const ledgerData = {
      type: LedgerEntryType.PAYMENT,
      amount: amount.negated(),
      referenceType: 'PAYMENT',
      referenceId: payment.id,
      notes: input.reference ? `Payment · ${input.reference}` : 'Payment',
      createdById: actorId,
    };

    if (isCustomer) {
      await tx.customerTransaction.create({ data: { ...ledgerData, customerId: partyId } });
    } else {
      await tx.supplierTransaction.create({ data: { ...ledgerData, supplierId: partyId } });
    }

    logger.info(
      { paymentId: payment.id, partyType: input.partyType, partyId, amount: input.amount, by: actorId },
      'Payment recorded',
    );
    return payment.id;
  });
}

export async function recordPayment(input: CreatePaymentInput, actorId: string): Promise<RecordPaymentResult> {
  // Checked outside the transaction so the common replay stays cheap; the
  // unique index is what actually guarantees it, via the catch below.
  if (input.clientRequestId) {
    const existing = await prisma.payment.findUnique({
      where: { clientRequestId: input.clientRequestId },
      select: { id: true },
    });
    if (existing) return replayed(existing.id);
  }

  const partyId = (input.partyType === PaymentPartyType.CUSTOMER ? input.customerId : input.supplierId) as string;
  const amount = toDecimal(input.amount);

  let paymentId: string;
  try {
    paymentId = await postPayment(input, actorId);
  } catch (error) {
    // Two identical requests racing past the pre-check both reach the insert.
    // The unique index rejects the loser, which then returns the winner's
    // payment rather than an error the operator cannot act on.
    if (input.clientRequestId && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const existing = await prisma.payment.findUnique({
        where: { clientRequestId: input.clientRequestId },
        select: { id: true },
      });
      if (existing) return replayed(existing.id);
    }
    throw error;
  }

  const balanceAfter = await partyBalance(prisma, input.partyType, partyId);

  return {
    payment: toView(await findPaymentRow(paymentId)),
    balanceBefore: decimalToString(balanceAfter.add(amount)),
    balanceAfter: decimalToString(balanceAfter),
    leavesAdvance: balanceAfter.lt(0),
    replayed: false,
  };
}

async function replayed(paymentId: string): Promise<RecordPaymentResult> {
  const row = await findPaymentRow(paymentId);
  const view = toView(row);
  const balanceAfter = await partyBalance(prisma, view.partyType, view.partyId);

  logger.info({ paymentId }, 'Payment request replayed; returning existing payment');
  return {
    payment: view,
    balanceBefore: decimalToString(balanceAfter.add(toDecimal(view.amount))),
    balanceAfter: decimalToString(balanceAfter),
    leavesAdvance: balanceAfter.lt(0),
    replayed: true,
  };
}

export async function getPayment(id: string): Promise<PaymentView> {
  return toView(await findPaymentRow(id));
}

export async function listPayments(query: ListPaymentsQuery): Promise<{ rows: PaymentView[]; total: number }> {
  const where: Prisma.PaymentWhereInput = {
    ...(query.partyType === 'all' ? {} : { partyType: query.partyType }),
    ...(query.customerId === 'all' ? {} : { customerId: query.customerId }),
    ...(query.supplierId === 'all' ? {} : { supplierId: query.supplierId }),
    ...(query.search
      ? {
          OR: [
            { reference: { contains: query.search, mode: 'insensitive' } },
            { paymentMethod: { contains: query.search, mode: 'insensitive' } },
            { customer: { name: { contains: query.search, mode: 'insensitive' } } },
            { supplier: { companyName: { contains: query.search, mode: 'insensitive' } } },
          ],
        }
      : {}),
    ...(query.dateFrom || query.dateTo
      ? {
          date: {
            ...(query.dateFrom ? { gte: query.dateFrom } : {}),
            ...(query.dateTo ? { lte: endOfDay(query.dateTo) } : {}),
          },
        }
      : {}),
  };

  const [rows, total] = await prisma.$transaction([
    prisma.payment.findMany({
      where,
      select: paymentSelect,
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.payment.count({ where }),
  ]);

  return { rows: rows.map(toView), total };
}

function endOfDay(date: Date): Date {
  const end = new Date(date);
  end.setHours(23, 59, 59, 999);
  return end;
}
