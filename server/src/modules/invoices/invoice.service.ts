import {
  InvoiceStatus,
  LedgerEntryType,
  PaymentPartyType,
  Prisma,
  StockDirection,
  StockMovementType,
} from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { conflict, notFound, unprocessable } from '../../utils/app-error.js';
import { decimalToString, optionalDecimalToString } from '../../utils/numeric.js';
import { lockProducts, postStockTransaction } from '../stock/stock.service.js';
import { calculateInvoiceTotals, formatInvoiceNumber } from './invoice-totals.js';
import type { CreateInvoiceInput, ListInvoicesQuery, UpdateInvoiceInput } from './invoice.schema.js';

/**
 * Sales invoices.
 *
 * Creating an invoice is the system's one genuinely multi-record operation. It
 * writes the invoice, its items, a stock movement per line, the product stock
 * cache, a customer ledger entry, and — when money changed hands — a payment and
 * a second ledger entry. All of it happens inside one database transaction, so
 * the set either lands complete or not at all.
 *
 * Lock ordering is fixed and must not be varied: products first (sorted, via the
 * stock service), then the business row for invoice numbering. Two concurrent
 * sales therefore queue in the same order and cannot deadlock against each
 * other.
 */

/**
 * Credit-limit policy.
 *
 * The approved plan records a credit limit per customer but does not say whether
 * exceeding it should block a sale. No policy is invented here: the limit is
 * evaluated and reported, and the decision is isolated to this one constant. A
 * business that wants hard enforcement changes 'advisory' to 'blocking'.
 */
const CREDIT_LIMIT_ENFORCEMENT: 'advisory' | 'blocking' = 'advisory';

export interface CreditEvaluation {
  creditLimit: string | null;
  /** Balance before this invoice, summed from the customer's ledger. */
  currentBalance: string;
  /** Balance the invoice would leave behind. */
  projectedBalance: string;
  exceedsLimit: boolean;
}

const invoiceListSelect = {
  id: true,
  invoiceNumber: true,
  date: true,
  customerId: true,
  subtotal: true,
  discount: true,
  total: true,
  paidAmount: true,
  creditAmount: true,
  status: true,
  createdAt: true,
  customer: { select: { id: true, name: true, phone: true } },
  createdBy: { select: { name: true } },
  _count: { select: { items: true } },
} satisfies Prisma.InvoiceSelect;

const invoiceDetailSelect = {
  ...invoiceListSelect,
  notes: true,
  updatedAt: true,
  customer: { select: { id: true, name: true, phone: true, address: true, type: { select: { name: true } } } },
  items: {
    select: {
      id: true,
      productId: true,
      productName: true,
      sku: true,
      quantity: true,
      unitPrice: true,
      lineTotal: true,
      product: { select: { unit: true, active: true } },
    },
    orderBy: { productName: 'asc' },
  },
} satisfies Prisma.InvoiceSelect;

type InvoiceListRow = Prisma.InvoiceGetPayload<{ select: typeof invoiceListSelect }>;
type InvoiceDetailRow = Prisma.InvoiceGetPayload<{ select: typeof invoiceDetailSelect }>;

export interface InvoiceSummaryView {
  id: string;
  invoiceNumber: string;
  date: Date;
  customerId: string;
  customerName: string;
  customerPhone: string | null;
  subtotal: string;
  discount: string;
  total: string;
  paidAmount: string;
  creditAmount: string;
  status: InvoiceStatus;
  itemCount: number;
  createdByName: string;
  createdAt: Date;
}

export interface InvoiceItemView {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  unit: string;
  quantity: string;
  unitPrice: string;
  lineTotal: string;
}

export interface InvoiceDetailView extends InvoiceSummaryView {
  notes: string | null;
  customerAddress: string | null;
  customerTypeName: string;
  items: InvoiceItemView[];
  updatedAt: Date;
}

function toSummary(row: InvoiceListRow): InvoiceSummaryView {
  return {
    id: row.id,
    invoiceNumber: row.invoiceNumber,
    date: row.date,
    customerId: row.customerId,
    customerName: row.customer.name,
    customerPhone: row.customer.phone,
    subtotal: decimalToString(row.subtotal),
    discount: decimalToString(row.discount),
    total: decimalToString(row.total),
    paidAmount: decimalToString(row.paidAmount),
    creditAmount: decimalToString(row.creditAmount),
    status: row.status,
    itemCount: row._count.items,
    createdByName: row.createdBy.name,
    createdAt: row.createdAt,
  };
}

function toDetail(row: InvoiceDetailRow): InvoiceDetailView {
  return {
    ...toSummary(row as unknown as InvoiceListRow),
    customerName: row.customer.name,
    customerPhone: row.customer.phone,
    customerAddress: row.customer.address,
    customerTypeName: row.customer.type.name,
    notes: row.notes,
    updatedAt: row.updatedAt,
    items: row.items.map((item) => ({
      id: item.id,
      productId: item.productId,
      productName: item.productName,
      sku: item.sku,
      unit: item.product.unit,
      quantity: decimalToString(item.quantity),
      unitPrice: decimalToString(item.unitPrice),
      lineTotal: decimalToString(item.lineTotal),
    })),
  };
}

/**
 * Sums a customer's ledger. Positive means the customer owes the business.
 *
 * This is the single derivation of an outstanding balance; Phase 5's ledger
 * screens read the same transactions rather than a cached column.
 */
export async function getCustomerBalance(
  customerId: string,
  client: Prisma.TransactionClient | typeof prisma = prisma,
): Promise<Prisma.Decimal> {
  const result = await client.customerTransaction.aggregate({
    where: { customerId },
    _sum: { amount: true },
  });
  return result._sum.amount ?? new Prisma.Decimal(0);
}

/**
 * Reports where a customer stands against their credit limit.
 *
 * Reporting only — whether an over-limit sale is refused is decided by
 * `CREDIT_LIMIT_ENFORCEMENT` at the single call site in `createInvoice`.
 */
export async function evaluateCreditLimit(
  customerId: string,
  additionalCredit: Prisma.Decimal = new Prisma.Decimal(0),
  client: Prisma.TransactionClient | typeof prisma = prisma,
): Promise<CreditEvaluation> {
  const customer = await client.customer.findUnique({ where: { id: customerId }, select: { creditLimit: true } });
  if (!customer) throw notFound('That customer was not found.');

  const currentBalance = await getCustomerBalance(customerId, client);
  const projectedBalance = currentBalance.add(additionalCredit);

  return {
    creditLimit: optionalDecimalToString(customer.creditLimit),
    currentBalance: decimalToString(currentBalance),
    projectedBalance: decimalToString(projectedBalance),
    exceedsLimit: customer.creditLimit !== null && projectedBalance.gt(customer.creditLimit),
  };
}

export interface CreateInvoiceResult {
  invoice: InvoiceDetailView;
  credit: CreditEvaluation;
  /** True when an identical request had already been posted. */
  replayed: boolean;
}

export async function createInvoice(input: CreateInvoiceInput, actorId: string): Promise<CreateInvoiceResult> {
  // Idempotency check outside the transaction keeps the common replay cheap.
  // The unique index is what actually guarantees it; see the catch below.
  if (input.clientRequestId) {
    const existing = await prisma.invoice.findUnique({
      where: { clientRequestId: input.clientRequestId },
      select: { id: true },
    });
    if (existing) return replayed(existing.id);
  }

  try {
    const invoiceId = await prisma.$transaction(async (tx) => {
      const customer = await tx.customer.findUnique({
        where: { id: input.customerId },
        select: { id: true, name: true, active: true },
      });
      if (!customer) throw notFound('That customer was not found.');
      if (!customer.active) {
        throw unprocessable('That customer is inactive and cannot be invoiced.', {
          fieldErrors: { customerId: ['Choose an active customer.'] },
        });
      }

      // Every product is locked up front, in sorted order, before anything is
      // read or written. This is what makes the stock check below binding
      // rather than advisory.
      await lockProducts(
        tx,
        input.items.map((item) => item.productId),
      );

      const products = await tx.product.findMany({
        where: { id: { in: input.items.map((item) => item.productId) } },
        select: { id: true, name: true, sku: true, unit: true, active: true, purchasePrice: true },
      });
      const productById = new Map(products.map((product) => [product.id, product]));

      for (const [index, item] of input.items.entries()) {
        const product = productById.get(item.productId);
        if (!product || !product.active) {
          throw unprocessable(`Line ${index + 1}: that product is unavailable.`, {
            fieldErrors: { [`items.${index}.productId`]: ['Choose an active product.'] },
          });
        }
      }

      const totals = calculateInvoiceTotals(input.items, input.discount, input.paidAmount);

      const credit = await evaluateCreditLimit(customer.id, totals.creditAmount, tx);
      if (CREDIT_LIMIT_ENFORCEMENT === 'blocking' && credit.exceedsLimit) {
        throw conflict(
          `This sale would take ${customer.name} past their credit limit of ${credit.creditLimit}.`,
          'CONFLICT',
          { fieldErrors: { paidAmount: ['Take a larger payment, or raise the credit limit.'] } },
        );
      }

      // Invoice numbering. `update … increment` returns the value after the
      // increment and holds a row lock for the rest of the transaction, so two
      // concurrent sales cannot be handed the same number. Reading the counter
      // and writing it back separately would allow exactly that.
      const business = await tx.business.findFirst({ select: { id: true, invoicePrefix: true, defaultPaymentMethod: true } });
      if (!business) {
        throw conflict('Business settings have not been initialised. Complete first-run setup.');
      }

      const counter = await tx.business.update({
        where: { id: business.id },
        data: { nextInvoiceNumber: { increment: 1 } },
        select: { nextInvoiceNumber: true },
      });
      const invoiceNumber = formatInvoiceNumber(business.invoicePrefix, counter.nextInvoiceNumber - 1);

      const invoice = await tx.invoice.create({
        data: {
          invoiceNumber,
          date: input.date ?? new Date(),
          customerId: customer.id,
          subtotal: totals.subtotal,
          discount: totals.discount,
          total: totals.total,
          paidAmount: totals.paidAmount,
          creditAmount: totals.creditAmount,
          notes: input.notes ?? null,
          clientRequestId: input.clientRequestId ?? null,
          createdById: actorId,
          items: {
            create: input.items.map((item, index) => {
              const product = productById.get(item.productId)!;
              const line = totals.lines[index]!;
              return {
                productId: product.id,
                // Name, SKU and cost are snapshotted: renaming or repricing a
                // product later must not rewrite what this sale actually was.
                productName: product.name,
                sku: product.sku,
                purchasePrice: product.purchasePrice,
                quantity: line.quantity,
                unitPrice: line.unitPrice,
                lineTotal: line.lineTotal,
              };
            }),
          },
        },
        select: { id: true, invoiceNumber: true },
      });

      // Stock out, one movement per line, through the shared stock service.
      // A line that exceeds available stock throws here and takes the whole
      // invoice with it.
      for (const [index, item] of input.items.entries()) {
        await postStockTransaction(tx, {
          productId: item.productId,
          quantity: totals.lines[index]!.quantity.toString(),
          direction: StockDirection.OUT,
          movementType: StockMovementType.SALE,
          referenceType: 'INVOICE',
          referenceId: invoice.id,
          notes: invoice.invoiceNumber,
          createdById: actorId,
        });
      }

      // Customer ledger: the sale is a receivable of the full total.
      await tx.customerTransaction.create({
        data: {
          customerId: customer.id,
          type: LedgerEntryType.INVOICE,
          amount: totals.total,
          referenceType: 'INVOICE',
          referenceId: invoice.id,
          invoiceId: invoice.id,
          notes: invoice.invoiceNumber,
          createdById: actorId,
        },
      });

      // Money taken at the counter is recorded now, not deferred. Posting the
      // receivable without the payment would leave the ledger claiming the
      // customer owes the gross amount the moment the invoice is saved.
      if (totals.paidAmount.gt(0)) {
        const payment = await tx.payment.create({
          data: {
            partyType: PaymentPartyType.CUSTOMER,
            customerId: customer.id,
            amount: totals.paidAmount,
            date: input.date ?? new Date(),
            paymentMethod: input.paymentMethod ?? business.defaultPaymentMethod,
            reference: invoice.invoiceNumber,
            notes: 'Received with invoice',
            createdById: actorId,
          },
          select: { id: true },
        });

        await tx.customerTransaction.create({
          data: {
            customerId: customer.id,
            type: LedgerEntryType.PAYMENT,
            amount: totals.paidAmount.negated(),
            referenceType: 'PAYMENT',
            referenceId: payment.id,
            invoiceId: invoice.id,
            notes: `Paid with ${invoice.invoiceNumber}`,
            createdById: actorId,
          },
        });
      }

      logger.info(
        { invoiceId: invoice.id, invoiceNumber, customerId: customer.id, total: totals.total.toString(), by: actorId },
        'Invoice created',
      );
      return invoice.id;
    });

    const invoice = await getInvoice(invoiceId);
    return { invoice, credit: await evaluateCreditLimit(input.customerId), replayed: false };
  } catch (error) {
    // Two identical requests racing past the pre-check both reach the insert;
    // the unique index rejects the loser, which then returns the winner's
    // invoice rather than an error the operator cannot act on.
    if (
      input.clientRequestId &&
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      const existing = await prisma.invoice.findUnique({
        where: { clientRequestId: input.clientRequestId },
        select: { id: true },
      });
      if (existing) return replayed(existing.id);
    }
    throw error;
  }
}

async function replayed(invoiceId: string): Promise<CreateInvoiceResult> {
  const invoice = await getInvoice(invoiceId);
  logger.info({ invoiceId, invoiceNumber: invoice.invoiceNumber }, 'Invoice request replayed; returning existing invoice');
  return { invoice, credit: await evaluateCreditLimit(invoice.customerId), replayed: true };
}

export async function getInvoice(id: string): Promise<InvoiceDetailView> {
  const row = await prisma.invoice.findUnique({ where: { id }, select: invoiceDetailSelect });
  if (!row) throw notFound('That invoice was not found.');
  return toDetail(row);
}

export async function listInvoices(query: ListInvoicesQuery): Promise<{ rows: InvoiceSummaryView[]; total: number }> {
  const where: Prisma.InvoiceWhereInput = {
    ...(query.search
      ? {
          OR: [
            { invoiceNumber: { contains: query.search, mode: 'insensitive' } },
            { customer: { name: { contains: query.search, mode: 'insensitive' } } },
          ],
        }
      : {}),
    ...(query.customerId === 'all' ? {} : { customerId: query.customerId }),
    ...(query.invoiceStatus === 'all' ? {} : { status: query.invoiceStatus }),
    ...(query.dateFrom || query.dateTo
      ? {
          date: {
            ...(query.dateFrom ? { gte: query.dateFrom } : {}),
            // The range is inclusive of the end date, so it is widened to the
            // end of that day rather than midnight at its start.
            ...(query.dateTo ? { lte: endOfDay(query.dateTo) } : {}),
          },
        }
      : {}),
  };

  const [rows, total] = await prisma.$transaction([
    prisma.invoice.findMany({
      where,
      select: invoiceListSelect,
      orderBy: [{ date: 'desc' }, { invoiceNumber: 'desc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.invoice.count({ where }),
  ]);

  return { rows: rows.map(toSummary), total };
}

function endOfDay(date: Date): Date {
  const end = new Date(date);
  end.setHours(23, 59, 59, 999);
  return end;
}

/** Notes only. Anything with a financial or stock effect requires a cancellation. */
export async function updateInvoice(id: string, input: UpdateInvoiceInput): Promise<InvoiceDetailView> {
  const existing = await prisma.invoice.findUnique({ where: { id }, select: { id: true, status: true } });
  if (!existing) throw notFound('That invoice was not found.');
  if (existing.status === InvoiceStatus.CANCELLED) {
    throw conflict('A cancelled invoice cannot be edited.');
  }

  await prisma.invoice.update({ where: { id }, data: { notes: input.notes ?? null } });
  return getInvoice(id);
}

/**
 * Cancels an invoice by posting explicit reversals.
 *
 * Nothing is deleted. The invoice, its items, its stock movements and its ledger
 * entries all remain; the cancellation adds opposing records so the history
 * shows both what happened and that it was undone.
 */
export async function cancelInvoice(id: string, reason: string | null, actorId: string): Promise<InvoiceDetailView> {
  await prisma.$transaction(async (tx) => {
    const invoice = await tx.invoice.findUnique({
      where: { id },
      select: {
        id: true,
        invoiceNumber: true,
        customerId: true,
        total: true,
        paidAmount: true,
        status: true,
        items: { select: { productId: true, quantity: true } },
      },
    });
    if (!invoice) throw notFound('That invoice was not found.');
    if (invoice.status === InvoiceStatus.CANCELLED) {
      throw conflict('That invoice has already been cancelled.');
    }

    await lockProducts(
      tx,
      invoice.items.map((item) => item.productId),
    );

    const note = reason ? `Cancelled ${invoice.invoiceNumber}: ${reason}` : `Cancelled ${invoice.invoiceNumber}`;

    // Stock returns to the shelf. `allowInactiveProduct` is set because a
    // product may have been deactivated after the sale, and that must not
    // block undoing it.
    for (const item of invoice.items) {
      await postStockTransaction(tx, {
        productId: item.productId,
        quantity: item.quantity.toString(),
        direction: StockDirection.IN,
        movementType: StockMovementType.REVERSAL,
        referenceType: 'INVOICE',
        referenceId: invoice.id,
        notes: note,
        createdById: actorId,
        allowInactiveProduct: true,
      });
    }

    // Reverse the receivable.
    await tx.customerTransaction.create({
      data: {
        customerId: invoice.customerId,
        type: LedgerEntryType.REVERSAL,
        amount: invoice.total.negated(),
        referenceType: 'INVOICE',
        referenceId: invoice.id,
        invoiceId: invoice.id,
        notes: note,
        createdById: actorId,
      },
    });

    // Reverse the credit given for money taken at the counter. The Payment row
    // itself is left alone: cash really was received, and if it was refunded
    // that is a separate outgoing payment.
    if (invoice.paidAmount.gt(0)) {
      await tx.customerTransaction.create({
        data: {
          customerId: invoice.customerId,
          type: LedgerEntryType.REVERSAL,
          amount: invoice.paidAmount,
          referenceType: 'INVOICE',
          referenceId: invoice.id,
          invoiceId: invoice.id,
          notes: `Reversed payment taken with ${invoice.invoiceNumber}`,
          createdById: actorId,
        },
      });
    }

    await tx.invoice.update({
      where: { id: invoice.id },
      data: {
        status: InvoiceStatus.CANCELLED,
        notes: reason ? `${note}` : undefined,
      },
    });

    logger.info({ invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber, by: actorId }, 'Invoice cancelled');
  });

  return getInvoice(id);
}

/** Reference figures for the invoice form: what the customer owes and may owe. */
export async function getCustomerCreditStatus(customerId: string): Promise<CreditEvaluation> {
  return evaluateCreditLimit(customerId, new Prisma.Decimal(0));
}
