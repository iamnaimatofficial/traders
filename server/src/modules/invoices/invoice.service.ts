import {
  InvoiceStatus,
  LedgerEntryType,
  PaymentPartyType,
  Prisma,
  SalesReturnStatus,
  StockDirection,
  StockMovementType,
} from '@prisma/client';
import type { LineDiscountType } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { resolveBankAccount } from '../bank-accounts/bank-account.service.js';
import { resolvePaymentMethod } from '../payment-methods/payment-method.service.js';
import { logger } from '../../config/logger.js';
import { conflict, notFound, unprocessable } from '../../utils/app-error.js';
import { localDateBounds } from '../../utils/date-range.js';
import { decimalToString, optionalDecimalToString } from '../../utils/numeric.js';
import { getBusinessTimezone } from '../business/business.service.js';
import { ORDER_BOOKER } from '../roles/order-booker.js';
import { lockProducts, postStockMovements } from '../stock/stock.service.js';
import { offerPicture } from '../storage/r2-usage.js';
import { calculateInvoiceTotals, formatDraftNumber, formatInvoiceNumber } from './invoice-totals.js';
import type {
  CreateInvoiceInput,
  InvoiceStatsQuery,
  ListInvoicesQuery,
  ReplaceDraftInput,
  UpdateInvoiceInput,
} from './invoice.schema.js';
import { returnBookingToWaiting } from '../bookings/booking.lifecycle.js';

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
 * other. Cancellation locks the invoice row first and products second; it never
 * takes the business lock, so it cannot form a cycle with a sale.
 */

/**
 * Locks one invoice row for the rest of the transaction.
 *
 * Cancellation is a check-then-act on the invoice's status, and the check is
 * only binding if the row cannot change underneath it. Prisma has no `FOR
 * UPDATE`, so this is raw SQL, exactly as `lockProducts` is in the stock
 * service. A missing id locks nothing and the caller's own `findUnique`
 * reports it.
 */
async function lockInvoice(tx: Prisma.TransactionClient, invoiceId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${invoiceId}::uuid FOR UPDATE`;
}

/**
 * Credit-limit policy.
 *
 * The approved plan records a credit limit per customer but does not say whether
 * exceeding it should block a sale. No policy is invented here: the limit is
 * evaluated and reported, and the decision is isolated to this one constant. A
 * business that wants hard enforcement changes 'advisory' to 'blocking'.
 */
const CREDIT_LIMIT_ENFORCEMENT: 'advisory' | 'blocking' = 'advisory';

/**
 * Transaction limits for the two invoice operations that scale with line count.
 *
 * An invoice may hold 200 items (`invoice.schema.ts`). The stock for all of them
 * moves in a fixed handful of statements (`postStockMovements`), so the number
 * of round trips no longer grows with the lines, but the statements do: two
 * hundred lines are two hundred rows to lock, insert and update. Prisma's default
 * interactive-transaction timeout is 5 seconds, which a large wholesale order on
 * a busy or remote database can still exceed. The whole sale then rolls back and
 * the counter sees a failure with nothing obviously wrong.
 *
 * The ceiling is raised rather than removed: a transaction that has genuinely
 * hung still has to end, because it holds product row locks that every other
 * sale of those products is queued behind. Thirty seconds is far beyond what a
 * healthy database needs for 200 lines and far below a hang anyone would wait
 * out. `maxWait` is the time spent waiting for a free connection before giving
 * up, raised for the same reason: a burst of concurrent sales should queue
 * rather than fail.
 *
 * Retrying a timed-out sale is safe: `clientRequestId` is unique, so a replay
 * returns the invoice already posted instead of selling the stock twice.
 */
export const INVOICE_TRANSACTION_OPTIONS = { timeout: 30_000, maxWait: 10_000 } as const;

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
  itemDiscount: true,
  discount: true,
  total: true,
  paidAmount: true,
  creditAmount: true,
  status: true,
  createdAt: true,
  customer: { select: { id: true, code: true, name: true, phone: true } },
  createdBy: { select: { name: true } },
  // The booker credited with the sale, snapshotted at posting time. Read from
  // the invoice's own column, never re-derived from the customer's area — so a
  // route reassignment tomorrow leaves today's invoice saying what it said.
  orderBooker: { select: { id: true, name: true } },
  _count: { select: { items: true } },
} satisfies Prisma.InvoiceSelect;

const invoiceDetailSelect = {
  ...invoiceListSelect,
  notes: true,
  updatedAt: true,
  customer: { select: { id: true, code: true, name: true, phone: true, address: true, type: { select: { name: true } } } },
  items: {
    select: {
      id: true,
      productId: true,
      productName: true,
      sku: true,
      unitName: true,
      conversion: true,
      quantity: true,
      baseQuantity: true,
      unitPrice: true,
      lineSubtotal: true,
      discountType: true,
      discountValue: true,
      discount: true,
      lineTotal: true,
      // The product's picture as it is now: the line snapshots name and price, but a
      // photo is there to recognise the goods by, and the current one is the right one.
      product: { select: { imagePath: true } },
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
  /** Human-readable customer number, e.g. `C-000123`. */
  customerCode: string;
  customerName: string;
  customerPhone: string | null;
  /** Sum of the lines before any discount. */
  subtotal: string;
  /** Sum of the per-line discounts. */
  itemDiscount: string;
  /** The invoice-level discount. */
  discount: string;
  total: string;
  paidAmount: string;
  creditAmount: string;
  status: InvoiceStatus;
  itemCount: number;
  createdByName: string;
  /**
   * The order booker credited with this sale, or null when it was not booked on
   * a round — a counter sale, or an invoice raised before bookers existed.
   * Null means "hide the field", not "print N/A".
   */
  orderBookerId: string | null;
  orderBookerName: string | null;
  createdAt: Date;
}

export interface InvoiceItemView {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  /** The selling unit's name, as it was at the time of sale. */
  unit: string;
  /** Base units in one sold unit. */
  conversion: string;
  /** In the selling unit. */
  quantity: string;
  /** `quantity × conversion` — what left the shelf. */
  baseQuantity: string;
  unitPrice: string;
  lineSubtotal: string;
  discountType: LineDiscountType;
  discountValue: string;
  discount: string;
  lineTotal: string;
  /** The product's current picture, or null when it has none. */
  imagePath: string | null;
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
    customerCode: row.customer.code,
    customerName: row.customer.name,
    customerPhone: row.customer.phone,
    subtotal: decimalToString(row.subtotal),
    itemDiscount: decimalToString(row.itemDiscount),
    discount: decimalToString(row.discount),
    total: decimalToString(row.total),
    paidAmount: decimalToString(row.paidAmount),
    creditAmount: decimalToString(row.creditAmount),
    status: row.status,
    itemCount: row._count.items,
    createdByName: row.createdBy.name,
    orderBookerId: row.orderBooker?.id ?? null,
    orderBookerName: row.orderBooker?.name ?? null,
    createdAt: row.createdAt,
  };
}

function toDetail(row: InvoiceDetailRow): InvoiceDetailView {
  return {
    ...toSummary(row as unknown as InvoiceListRow),
    customerCode: row.customer.code,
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
      unit: item.unitName,
      conversion: decimalToString(item.conversion),
      quantity: decimalToString(item.quantity),
      baseQuantity: decimalToString(item.baseQuantity),
      unitPrice: decimalToString(item.unitPrice),
      lineSubtotal: decimalToString(item.lineSubtotal),
      discountType: item.discountType,
      discountValue: decimalToString(item.discountValue),
      discount: decimalToString(item.discount),
      lineTotal: decimalToString(item.lineTotal),
      imagePath: offerPicture(item.product.imagePath),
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

/**
 * Decides which order booker, if any, this sale is credited to.
 *
 * Two paths, and no third:
 *
 *  - the request named one. Used, once confirmed to be an active user who can
 *    actually book orders — the office raises the invoice for an order taken in
 *    the field, so the booker is often not the person typing. Naming somebody
 *    who cannot book is an error the operator sees, not a value quietly dropped.
 *
 *  - the request named nobody. Credited to the person posting it, but only if
 *    they actually work a round: they can book orders *and* hold at least one
 *    area route. Permission alone is not enough — the Administrator role holds
 *    every permission by construction, so testing it would put the owner's name
 *    on every counter sale they rang up. Holding a route is a fact about the
 *    person rather than about their role, which is what this needs to be.
 *
 * Deliberately *not* inferred from the customer's recovery area. That would
 * credit a sale to whoever happens to walk that round today, which is a guess,
 * and it would make the stored value drift in meaning as routes are reassigned.
 * The column is a snapshot; it has to be a fact.
 */
async function resolveOrderBooker(
  tx: Prisma.TransactionClient,
  requestedId: string | undefined,
  actorId: string,
): Promise<string | null> {
  const candidateId = requestedId ?? actorId;

  // Found only if they can book; their routes are counted in the same statement.
  const booker = await tx.user.findFirst({
    where: { id: candidateId, ...ORDER_BOOKER },
    select: { _count: { select: { routes: true } } },
  });

  if (requestedId) {
    if (booker) return requestedId;
    throw unprocessable('That user cannot be credited as the order booker.', {
      fieldErrors: { orderBookerId: ['Choose an active user whose role can book orders.'] },
    });
  }

  return booker && booker._count.routes > 0 ? candidateId : null;
}

/**
 * The product and unit behind each requested line.
 *
 * Shared by the two paths that write invoice lines — posting a sale outright and
 * saving or re-saving a draft — so a draft is built from exactly the same rules
 * the sale would have applied. Anything refused here is refused at the moment
 * the operator is still looking at the form, not later at the counter.
 *
 * Deliberately does no locking: the caller decides that, because only a path
 * that moves stock needs the row locks, and taking them for a draft would make
 * saving a scratch document contend with real sales.
 */
type ResolvedProduct = {
  id: string;
  name: string;
  sku: string;
  active: boolean;
  purchasePrice: Prisma.Decimal;
  baseUnitId: string;
  baseUnit: { name: string };
  units: { unitId: string; conversion: Prisma.Decimal; unit: { name: string } }[];
};

interface ResolvedLines {
  productById: Map<string, ResolvedProduct>;
  soldUnits: { unitName: string; conversion: Prisma.Decimal }[];
}

async function resolveLines(
  tx: Prisma.TransactionClient,
  items: { productId: string; unitId?: string }[],
): Promise<ResolvedLines> {
  const products = await tx.product.findMany({
    where: { id: { in: items.map((item) => item.productId) } },
    select: {
      id: true,
      name: true,
      sku: true,
      active: true,
      purchasePrice: true,
      baseUnitId: true,
      baseUnit: { select: { name: true } },
      units: { where: { active: true }, select: { unitId: true, conversion: true, unit: { select: { name: true } } } },
    },
  });
  const productById = new Map(products.map((product) => [product.id, product]));

  // The unit each line is sold in: the base unit unless the line names one of
  // the product's selling units. Its name and conversion are captured here so
  // the sale reads the same after the product is reconfigured.
  const soldUnits = items.map((item, index) => {
    const product = productById.get(item.productId);
    if (!product || !product.active) {
      throw unprocessable(`Line ${index + 1}: that product is unavailable.`, {
        fieldErrors: { [`items.${index}.productId`]: ['Choose an active product.'] },
      });
    }
    if (!item.unitId || item.unitId === product.baseUnitId) {
      return { unitName: product.baseUnit.name, conversion: new Prisma.Decimal(1) };
    }
    // A retired pack size is refused here as well as hidden in the picker. The
    // row survives so old invoices still read correctly, which means it is
    // still reachable by id from a stale form or a direct request.
    const unit = product.units.find((candidate) => candidate.unitId === item.unitId);
    if (!unit) {
      throw unprocessable(`Line ${index + 1}: ${product.name} is not sold in that unit.`, {
        fieldErrors: { [`items.${index}.unitId`]: ['Choose one of the product’s units.'] },
      });
    }
    return { unitName: unit.unit.name, conversion: unit.conversion };
  });

  return { productById, soldUnits };
}

/** Builds the `items.create` payload shared by a new sale and a re-saved draft. */
function invoiceItemRows(
  items: CreateInvoiceInput['items'],
  totals: ReturnType<typeof calculateInvoiceTotals>,
  resolved: ResolvedLines,
) {
  return items.map((item, index) => {
    const product = resolved.productById.get(item.productId)!;
    const line = totals.lines[index]!;
    const sold = resolved.soldUnits[index]!;
    return {
      productId: product.id,
      // Name, SKU, unit, conversion and cost are snapshotted: renaming,
      // repricing or repacking a product later must not rewrite what this sale
      // actually was.
      productName: product.name,
      sku: product.sku,
      unitName: sold.unitName,
      conversion: sold.conversion,
      // Cost per sold unit — a carton's cost is the piece cost times the
      // conversion — so the profit report's `quantity × cost` stays right
      // whatever unit was sold.
      purchasePrice: product.purchasePrice.mul(sold.conversion).toDecimalPlaces(2),
      quantity: line.quantity,
      baseQuantity: line.quantity.mul(sold.conversion).toDecimalPlaces(3),
      unitPrice: line.unitPrice,
      lineSubtotal: line.lineSubtotal,
      discountType: line.discountType,
      discountValue: line.discountValue,
      discount: line.discount,
      lineTotal: line.lineTotal,
    };
  });
}

export interface CreateInvoiceResult {
  invoice: InvoiceDetailView;
  credit: CreditEvaluation;
  /** True when an identical request had already been posted. */
  replayed: boolean;
}

/**
 * Writes one sale, or one draft, inside a transaction the caller holds.
 *
 * `createInvoice` is the counter's way in; approving a booked order is the other,
 * which must close the booking and write the sale together or do neither.
 * `noBooker` records a sale with no order booker rather than inferring one from
 * whoever is approving it.
 */
export async function writeInvoice(
  tx: Prisma.TransactionClient,
  input: CreateInvoiceInput,
  actorId: string,
  options: { noBooker?: boolean } = {},
): Promise<{ id: string; invoiceNumber: string }> {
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
  //
  // Skipped for a draft, which moves no stock: locking product rows to save
  // a scratch document would make it queue behind — and block — real sales.
  if (!input.draft) {
    await lockProducts(
      tx,
      input.items.map((item) => item.productId),
    );
  }

  const resolved = await resolveLines(tx, input.items);
  const { soldUnits } = resolved;

  const orderBookerId = options.noBooker ? null : await resolveOrderBooker(tx, input.orderBookerId, actorId);

  const totals = calculateInvoiceTotals(input.items, input.discount, input.paidAmount, {
    allowEmpty: input.draft,
  });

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

  // A draft draws from its own series instead. An abandoned draft is
  // deleted, so issuing it a real invoice number would leave a permanent
  // hole in the invoice book; it is handed one only when it is posted.
  const invoiceNumber = input.draft
    ? formatDraftNumber(
        (
          await tx.business.update({
            where: { id: business.id },
            data: { nextDraftNumber: { increment: 1 } },
            select: { nextDraftNumber: true },
          })
        ).nextDraftNumber - 1,
      )
    : formatInvoiceNumber(
        business.invoicePrefix,
        (
          await tx.business.update({
            where: { id: business.id },
            data: { nextInvoiceNumber: { increment: 1 } },
            select: { nextInvoiceNumber: true },
          })
        ).nextInvoiceNumber - 1,
      );

  const invoice = await tx.invoice.create({
    data: {
      invoiceNumber,
      date: input.date ?? new Date(),
      customerId: customer.id,
      subtotal: totals.subtotal,
      itemDiscount: totals.itemDiscount,
      discount: totals.discount,
      total: totals.total,
      paidAmount: totals.paidAmount,
      creditAmount: totals.creditAmount,
      notes: input.notes ?? null,
      clientRequestId: input.clientRequestId ?? null,
      createdById: actorId,
      orderBookerId,
      status: input.draft ? InvoiceStatus.DRAFT : InvoiceStatus.POSTED,
      items: { create: invoiceItemRows(input.items, totals, resolved) },
    },
    select: { id: true, invoiceNumber: true },
  });

  // Everything from here down is the commitment: stock leaves the shelf,
  // the ledger records a receivable and any counter payment is taken. A
  // draft stops at the document — that is the entire difference between the
  // two, and it is why nothing downstream needs to know drafts exist beyond
  // the `status = 'POSTED'` filters the reports already carry.
  if (input.draft) {
    logger.info(
      { invoiceId: invoice.id, invoiceNumber, customerId: customer.id, by: actorId },
      'Invoice draft saved',
    );
    return { id: invoice.id, invoiceNumber: invoice.invoiceNumber };
  }

  // Stock out, one movement per line, through the shared stock service.
  // A line that exceeds available stock throws here and takes the whole
  // invoice with it.
  await postStockMovements(
    tx,
    input.items.map((item, index) => ({
      productId: item.productId,
      // Stock is kept in the base unit: two cartons of 24 leave as 48.
      quantity: totals.lines[index]!.quantity.mul(soldUnits[index]!.conversion).toDecimalPlaces(3).toString(),
      // The same snapshot the invoice line carries, so the stock log shows
      // the sale as it was made — "2 ctn" — and not only its base figure.
      entered: {
        unitName: soldUnits[index]!.unitName,
        conversion: soldUnits[index]!.conversion,
        quantity: totals.lines[index]!.quantity,
      },
      direction: StockDirection.OUT,
      movementType: StockMovementType.SALE,
      referenceType: 'INVOICE',
      referenceId: invoice.id,
      notes: invoice.invoiceNumber,
      createdById: actorId,
    })),
  );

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
    // Resolved so cash taken at the counter lands in the cash figure.
    // Without the link this payment would be indistinguishable from a
    // bank transfer and the drawer would read short.
    const method = await resolvePaymentMethod(
      { paymentMethod: input.paymentMethod ?? business.defaultPaymentMethod },
      tx,
    );

    const payment = await tx.payment.create({
      data: {
        partyType: PaymentPartyType.CUSTOMER,
        customerId: customer.id,
        amount: totals.paidAmount,
        date: input.date ?? new Date(),
        ...method,
        // A bank sale goes to the account named, or the default. Resolved
        // inside the sale's transaction, so a refused account (cash with an
        // account, an inactive one) rolls the whole sale back.
        ...(await resolveBankAccount(
          { paymentMethodId: method.paymentMethodId, bankAccountId: input.bankAccountId },
          tx,
        )),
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
  return { id: invoice.id, invoiceNumber: invoice.invoiceNumber };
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
    const { id: invoiceId } = await prisma.$transaction(
      (tx) => writeInvoice(tx, input, actorId),
      INVOICE_TRANSACTION_OPTIONS,
    );

    return { ...(await readBack(invoiceId, input.customerId)), replayed: false };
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

/**
 * The invoice as saved and where its customer now stands, for the answer to a write.
 *
 * Two reads of committed data that do not depend on each other, so they go out
 * together on separate connections instead of one after the other.
 */
async function readBack(invoiceId: string, customerId: string): Promise<Omit<CreateInvoiceResult, 'replayed'>> {
  const [invoice, credit] = await Promise.all([getInvoice(invoiceId), evaluateCreditLimit(customerId)]);
  return { invoice, credit };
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

/**
 * The filters a sales screen applies, as one Prisma condition.
 *
 * The list and the totals band above it both build their `where` here, which is
 * what keeps the two honest: a figure on a card is a sum over the same rows the
 * table is paging through, and there is no second copy of "what does Iqbal Town
 * on Tuesday mean" to drift out of step with the first.
 *
 * Status is not part of it. The list adds its own `invoiceStatus` on top; the
 * band deliberately does not, because it reports posted, cancelled and draft
 * side by side.
 */
function invoiceScope(
  query: Pick<ListInvoicesQuery, 'search' | 'customerId' | 'areaId' | 'dateFrom' | 'dateTo'>,
  timezone: string,
): Prisma.InvoiceWhereInput {
  const { start, end } = localDateBounds(query.dateFrom, query.dateTo, timezone);

  return {
    ...(query.search
      ? {
          OR: [
            { invoiceNumber: { contains: query.search, mode: 'insensitive' } },
            { customer: { name: { contains: query.search, mode: 'insensitive' } } },
          ],
        }
      : {}),
    ...(query.customerId === 'all' ? {} : { customerId: query.customerId }),
    // `none` is its own case: a walk-in on no round is the customer a collector
    // is looking for when they ask what the rounds did not cover.
    ...(query.areaId === 'all' ? {} : { customer: { areaId: query.areaId === 'none' ? null : query.areaId } }),
    // Half-open on the instant, resolved in the shop's zone: the upper bound is
    // the start of the day *after* `dateTo`, so the last minute of the closing
    // day is inside and the next midnight is not.
    ...(start || end ? { date: { ...(start ? { gte: start } : {}), ...(end ? { lt: end } : {}) } } : {}),
  };
}

export async function listInvoices(query: ListInvoicesQuery): Promise<{ rows: InvoiceSummaryView[]; total: number }> {
  const where: Prisma.InvoiceWhereInput = {
    ...invoiceScope(query, await getBusinessTimezone()),
    ...(query.invoiceStatus === 'all' ? {} : { status: query.invoiceStatus }),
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

export interface InvoiceStats {
  /** Posted sales only: a cancelled sale did not happen, and a draft has not yet. */
  sales: string;
  invoices: number;
  /** Taken at the counter with the sale — what the posted invoices were paid in full or part. */
  paidAtSale: string;
  /** Goods let go on account: what the posted invoices left owing. */
  onCredit: string;
  /** `sales ÷ invoices`, to the paisa; null when there is nothing to average. */
  average: string | null;
  cancelled: { count: number; value: string };
  drafts: { count: number; value: string };
}

/**
 * The totals over a sales list.
 *
 * Summed by the database over the same `where` the list uses, split by status in
 * one grouped query. Only POSTED invoices count as sales: their stock has left
 * the shelf and their ledger entry exists. Cancelled and draft ones are reported
 * beside it as counts, because "how much did we sell" and "how much did we
 * void" are different questions and a shop wants both answers on one screen.
 */
export async function getInvoiceStats(query: InvoiceStatsQuery): Promise<InvoiceStats> {
  const groups = await prisma.invoice.groupBy({
    by: ['status'],
    where: invoiceScope(query, await getBusinessTimezone()),
    _sum: { total: true, paidAmount: true, creditAmount: true },
    _count: { _all: true },
  });

  const zero = new Prisma.Decimal(0);
  const byStatus = new Map(groups.map((group) => [group.status, group]));
  const posted = byStatus.get(InvoiceStatus.POSTED);
  const cancelled = byStatus.get(InvoiceStatus.CANCELLED);
  const draft = byStatus.get(InvoiceStatus.DRAFT);

  const sales = posted?._sum.total ?? zero;
  const invoices = posted?._count._all ?? 0;

  return {
    sales: decimalToString(sales),
    invoices,
    paidAtSale: decimalToString(posted?._sum.paidAmount ?? zero),
    onCredit: decimalToString(posted?._sum.creditAmount ?? zero),
    // toDecimalPlaces rather than Math.round: this is money, and a float has no
    // place in it. Half-up matches how the paisa is rounded everywhere else.
    average: invoices > 0 ? decimalToString(sales.div(invoices).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)) : null,
    cancelled: { count: cancelled?._count._all ?? 0, value: decimalToString(cancelled?._sum.total ?? zero) },
    drafts: { count: draft?._count._all ?? 0, value: decimalToString(draft?._sum.total ?? zero) },
  };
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
 * Loads a draft for modification, with its row locked.
 *
 * The lock is taken before the status is read, for exactly the reason
 * cancellation takes one: every draft operation is a check-then-act on
 * `status`, and the check only binds if the row cannot change underneath it.
 * Without it, posting and discarding the same draft concurrently could both
 * pass their guard — and the discard would delete a sale that had just moved
 * stock and written a ledger entry.
 */
async function lockDraft(tx: Prisma.TransactionClient, id: string, action: 'edited' | 'posted' | 'discarded') {
  await lockInvoice(tx, id);

  const invoice = await tx.invoice.findUnique({
    where: { id },
    select: { id: true, invoiceNumber: true, customerId: true, status: true, date: true, notes: true },
  });
  if (!invoice) throw notFound('That invoice was not found.');

  if (invoice.status !== InvoiceStatus.DRAFT) {
    // Worth distinguishing: "already posted" is a different mistake from
    // "already cancelled", and the operator's next move differs.
    throw conflict(
      invoice.status === InvoiceStatus.POSTED
        ? `${invoice.invoiceNumber} has already been posted and can no longer be ${action}. Cancel it and raise a new sale.`
        : `${invoice.invoiceNumber} has been cancelled and can no longer be ${action}.`,
    );
  }

  return invoice;
}

/**
 * Replaces a draft's contents.
 *
 * A draft is freely editable because nothing depends on it yet — no stock
 * movement, no ledger entry, no payment. The lines are replaced wholesale rather
 * than merged: they are a set, and there is no stable client-side identity to
 * match a partial update against.
 */
export async function replaceDraft(
  id: string,
  input: ReplaceDraftInput,
  actorId: string,
): Promise<CreateInvoiceResult> {
  await prisma.$transaction(async (tx) => {
    const draft = await lockDraft(tx, id, 'edited');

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

    const resolved = await resolveLines(tx, input.items);
    // A draft may be emptied back out while it is being reworked.
    const totals = calculateInvoiceTotals(input.items, input.discount, input.paidAmount, { allowEmpty: true });
    const orderBookerId = await resolveOrderBooker(tx, input.orderBookerId, actorId);

    // Delete then recreate, inside the same transaction. `InvoiceItem` is
    // `onDelete: Restrict` from the invoice side, so the rows must go
    // explicitly; nothing references them because the draft posted nothing.
    await tx.invoiceItem.deleteMany({ where: { invoiceId: draft.id } });

    await tx.invoice.update({
      where: { id: draft.id },
      data: {
        date: input.date ?? draft.date,
        customerId: customer.id,
        subtotal: totals.subtotal,
        itemDiscount: totals.itemDiscount,
        discount: totals.discount,
        total: totals.total,
        paidAmount: totals.paidAmount,
        creditAmount: totals.creditAmount,
        notes: input.notes ?? null,
        orderBookerId,
        items: { create: invoiceItemRows(input.items, totals, resolved) },
      },
    });

    logger.info({ invoiceId: draft.id, invoiceNumber: draft.invoiceNumber, by: actorId }, 'Invoice draft updated');
  }, INVOICE_TRANSACTION_OPTIONS);

  return { ...(await readBack(id, input.customerId)), replayed: false };
}

/**
 * Commits a draft: issues a real invoice number and posts the sale.
 *
 * This is the moment everything a draft deferred actually happens, and it runs
 * the same checks a direct sale runs — stock availability, product and unit
 * validity, the credit limit — because all of them may have changed since the
 * draft was saved. A draft reserves nothing; the stock it names can be sold out
 * from under it, and posting then fails rather than driving stock negative.
 */
export async function postDraft(id: string, actorId: string): Promise<CreateInvoiceResult> {
  const customerId = await prisma.$transaction(async (tx) => {
    const draft = await lockDraft(tx, id, 'posted');

    const items = await tx.invoiceItem.findMany({
      where: { invoiceId: draft.id },
      select: {
        id: true,
        productId: true,
        productName: true,
        quantity: true,
        baseQuantity: true,
        unitName: true,
        conversion: true,
      },
      orderBy: { productName: 'asc' },
    });
    if (items.length === 0) {
      throw unprocessable('Add at least one item before posting this draft.', {
        fieldErrors: { items: ['Add at least one item to the invoice.'] },
      });
    }

    const customer = await tx.customer.findUnique({
      where: { id: draft.customerId },
      select: { id: true, name: true, active: true },
    });
    if (!customer) throw notFound('That customer was not found.');
    if (!customer.active) {
      throw unprocessable('That customer is inactive and cannot be invoiced.', {
        fieldErrors: { customerId: ['Choose an active customer.'] },
      });
    }

    // Locked before anything is read, so the stock check below binds.
    await lockProducts(
      tx,
      items.map((item) => item.productId),
    );

    const products = await tx.product.findMany({
      where: { id: { in: items.map((item) => item.productId) } },
      select: { id: true, name: true, active: true, purchasePrice: true },
    });
    const productById = new Map(products.map((product) => [product.id, product]));

    for (const item of items) {
      const product = productById.get(item.productId);
      if (!product || !product.active) {
        throw unprocessable(`${item.productName} is no longer available and cannot be sold.`, {
          fieldErrors: { items: [`Remove ${item.productName} from this draft, or reactivate the product.`] },
        });
      }
    }

    const invoice = await tx.invoice.findUniqueOrThrow({
      where: { id: draft.id },
      select: { total: true, paidAmount: true, creditAmount: true },
    });

    const credit = await evaluateCreditLimit(customer.id, invoice.creditAmount, tx);
    if (CREDIT_LIMIT_ENFORCEMENT === 'blocking' && credit.exceedsLimit) {
      throw conflict(
        `This sale would take ${customer.name} past their credit limit of ${credit.creditLimit}.`,
        'CONFLICT',
        { fieldErrors: { paidAmount: ['Take a larger payment, or raise the credit limit.'] } },
      );
    }

    const business = await tx.business.findFirst({
      select: { id: true, invoicePrefix: true, defaultPaymentMethod: true },
    });
    if (!business) {
      throw conflict('Business settings have not been initialised. Complete first-run setup.');
    }

    // The real number is issued here and nowhere else, which is what keeps the
    // invoice book gapless however many drafts were abandoned along the way.
    const counter = await tx.business.update({
      where: { id: business.id },
      data: { nextInvoiceNumber: { increment: 1 } },
      select: { nextInvoiceNumber: true },
    });
    const invoiceNumber = formatInvoiceNumber(business.invoicePrefix, counter.nextInvoiceNumber - 1);

    // The sale's date is the moment it posts, not the moment it was drafted.
    // Stock and the ledger move now, so dating it earlier would put the invoice
    // in one reporting period and its own stock and money in another.
    const postedAt = new Date();

    await tx.invoice.update({
      where: { id: draft.id },
      data: { invoiceNumber, status: InvoiceStatus.POSTED, date: postedAt },
    });

    // Cost is refreshed to today's purchase price, because the profit report
    // reads it as the cost of goods sold on this sale and the sale is happening
    // now. The pack the line was billed in is NOT re-derived: `conversion` stays
    // as snapshotted, so a product repacked since the draft was saved still
    // bills the cartons the operator quoted. One statement for every line, as
    // the stock below is: a long draft must not cost a round trip per line.
    const refreshedCosts = items.map((item) => {
      const cost = productById.get(item.productId)!.purchasePrice.mul(item.conversion).toDecimalPlaces(2);
      return Prisma.sql`(${item.id}::uuid, ${cost.toString()}::numeric)`;
    });
    await tx.$executeRaw`
      UPDATE "InvoiceItem" AS i
      SET "purchasePrice" = v.cost
      FROM (VALUES ${Prisma.join(refreshedCosts)}) AS v(id, cost)
      WHERE i.id = v.id
    `;

    await postStockMovements(
      tx,
      items.map((item) => ({
        productId: item.productId,
        quantity: item.baseQuantity.toString(),
        entered: { unitName: item.unitName, conversion: item.conversion, quantity: item.quantity },
        direction: StockDirection.OUT,
        movementType: StockMovementType.SALE,
        referenceType: 'INVOICE',
        referenceId: draft.id,
        notes: invoiceNumber,
        createdById: actorId,
      })),
    );

    await tx.customerTransaction.create({
      data: {
        customerId: customer.id,
        type: LedgerEntryType.INVOICE,
        amount: invoice.total,
        referenceType: 'INVOICE',
        referenceId: draft.id,
        invoiceId: draft.id,
        notes: invoiceNumber,
        createdById: actorId,
      },
    });

    if (invoice.paidAmount.gt(0)) {
      const method = await resolvePaymentMethod({ paymentMethod: business.defaultPaymentMethod }, tx);

      const payment = await tx.payment.create({
        data: {
          partyType: PaymentPartyType.CUSTOMER,
          customerId: customer.id,
          amount: invoice.paidAmount,
          date: postedAt,
          ...method,
          // A draft carries no account, so a bank payment always takes the default.
          ...(await resolveBankAccount({ paymentMethodId: method.paymentMethodId }, tx)),
          reference: invoiceNumber,
          notes: 'Received with invoice',
          createdById: actorId,
        },
        select: { id: true },
      });

      await tx.customerTransaction.create({
        data: {
          customerId: customer.id,
          type: LedgerEntryType.PAYMENT,
          amount: invoice.paidAmount.negated(),
          referenceType: 'PAYMENT',
          referenceId: payment.id,
          invoiceId: draft.id,
          notes: `Paid with ${invoiceNumber}`,
          createdById: actorId,
        },
      });
    }

    logger.info(
      { invoiceId: draft.id, draftNumber: draft.invoiceNumber, invoiceNumber, by: actorId },
      'Invoice draft posted',
    );
    return customer.id;
  }, INVOICE_TRANSACTION_OPTIONS);

  return { ...(await readBack(id, customerId)), replayed: false };
}

/**
 * Discards a draft, removing it and its lines.
 *
 * A hard delete, and deliberately so. Cancellation exists to leave a reversal
 * trail for money and stock that really moved; a draft moved neither, so there
 * is nothing to reverse and a CANCELLED husk would only clutter the invoice
 * list with sales that never happened. The draft number it held is not reused —
 * the counter only ever moves forward — so a gap in the DRAFT series is
 * expected and means nothing.
 */
export async function discardDraft(id: string, actorId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const draft = await lockDraft(tx, id, 'discarded');

    // An order that became this draft goes back to waiting, so it is not lost.
    await returnBookingToWaiting(tx, draft.id);
    await tx.invoiceItem.deleteMany({ where: { invoiceId: draft.id } });
    await tx.invoice.delete({ where: { id: draft.id } });

    logger.info({ invoiceId: draft.id, invoiceNumber: draft.invoiceNumber, by: actorId }, 'Invoice draft discarded');
  }, INVOICE_TRANSACTION_OPTIONS);
}

/**
 * Cancels an invoice by posting explicit reversals, and hands back the money
 * taken with it.
 *
 * The invoice, its items, its stock movements and its sale ledger entry all
 * remain; the cancellation adds opposing records so the history shows both what
 * happened and that it was undone. The one thing removed is the payment taken
 * at the counter with the sale, and its ledger credit: that money goes back to
 * the customer with the sale, and the payment log and cash book must not go on
 * counting it.
 */
export async function cancelInvoice(id: string, reason: string | null, actorId: string): Promise<InvoiceDetailView> {
  await prisma.$transaction(async (tx) => {
    // The invoice row is locked before its status is read, and that ordering is
    // the whole guard. Read first and two concurrent cancellations both see
    // POSTED, both pass the check below, and both post a full set of reversals —
    // stock restored twice and the customer's ledger credited twice. Locking
    // first serialises them, so the second transaction reads CANCELLED and stops.
    //
    // Lock order is invoice → products, and nothing takes those in the opposite
    // order: `createInvoice` locks products then Business and only ever inserts
    // an invoice row, so the two paths cannot deadlock against each other.
    await lockInvoice(tx, id);

    const invoice = await tx.invoice.findUnique({
      where: { id },
      select: {
        id: true,
        invoiceNumber: true,
        customerId: true,
        total: true,
        paidAmount: true,
        status: true,
        items: { select: { productId: true, baseQuantity: true, unitName: true, conversion: true, quantity: true } },
      },
    });
    if (!invoice) throw notFound('That invoice was not found.');
    if (invoice.status === InvoiceStatus.CANCELLED) {
      throw conflict('That invoice has already been cancelled.');
    }
    // A draft has moved no stock and written no ledger entry, so there is
    // nothing to reverse. Cancelling one would post a pair of zero-effect
    // reversals and leave a permanent record of a sale that never happened;
    // discarding is the operation that fits.
    if (invoice.status === InvoiceStatus.DRAFT) {
      throw conflict('That invoice is still a draft. Discard it instead of cancelling it.');
    }

    await lockProducts(
      tx,
      invoice.items.map((item) => item.productId),
    );

    // Goods already brought back have been counted once. Undoing the whole sale as well
    // would put them on the shelf, and off the balance, a second time. Asked once the
    // products are held: a return being saved holds them too.
    const returns = await tx.salesReturn.findMany({
      where: { status: SalesReturnStatus.POSTED, items: { some: { sources: { some: { invoiceItem: { invoiceId: id } } } } } },
      select: { returnNumber: true },
      orderBy: { returnNumber: 'asc' },
    });
    if (returns.length > 0) {
      throw conflict(
        `This invoice has returns (${returns.map((row) => row.returnNumber).join(', ')}). Cancel them first, then cancel the invoice.`,
      );
    }

    const note = reason ? `Cancelled ${invoice.invoiceNumber}: ${reason}` : `Cancelled ${invoice.invoiceNumber}`;

    // Stock returns to the shelf. `allowInactiveProduct` is set because a
    // product may have been deactivated after the sale, and that must not
    // block undoing it.
    await postStockMovements(
      tx,
      invoice.items.map((item) => ({
        productId: item.productId,
        // The base-unit quantity the sale removed, so a carton comes back as
        // the pieces it left as.
        quantity: item.baseQuantity.toString(),
        // Replayed from the line's own snapshot, not re-derived from the
        // product: the reversal has to describe the sale it undoes, even if the
        // pack has been repacked or retired since.
        entered: { unitName: item.unitName, conversion: item.conversion, quantity: item.quantity },
        direction: StockDirection.IN,
        movementType: StockMovementType.REVERSAL,
        referenceType: 'INVOICE',
        referenceId: invoice.id,
        notes: note,
        createdById: actorId,
        allowInactiveProduct: true,
      })),
    );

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

    // Money taken at the counter goes back with the sale, so the payment is
    // removed, together with the ledger credit it earned. Deleted rather than
    // reversed: the payment log, the cash book, the bank-account totals and the
    // dashboards all read Payment rows, and a kept row would go on counting money
    // the shop handed back. The customer's ledger is left with the sale and its
    // reversal, which sum to nothing.
    //
    // Found through its ledger entry, the only place a counter payment is tied to
    // its invoice. Payments recorded later are on account, not against a sale, so
    // they stay. The invoice keeps `paidAmount` as the record of what was taken.
    const counterPayments = await tx.customerTransaction.findMany({
      where: { invoiceId: invoice.id, type: LedgerEntryType.PAYMENT, referenceType: 'PAYMENT' },
      select: { id: true, referenceId: true },
    });
    if (counterPayments.length > 0) {
      await tx.customerTransaction.deleteMany({ where: { id: { in: counterPayments.map((entry) => entry.id) } } });
      await tx.payment.deleteMany({
        where: { id: { in: counterPayments.flatMap((entry) => (entry.referenceId ? [entry.referenceId] : [])) } },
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
  }, INVOICE_TRANSACTION_OPTIONS);

  return getInvoice(id);
}

/** Reference figures for the invoice form: what the customer owes and may owe. */
export async function getCustomerCreditStatus(customerId: string): Promise<CreditEvaluation> {
  return evaluateCreditLimit(customerId, new Prisma.Decimal(0));
}
