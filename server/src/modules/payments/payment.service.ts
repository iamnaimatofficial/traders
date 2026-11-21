import { LedgerEntryType, PaymentPartyType, Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { resolveBankAccount } from '../bank-accounts/bank-account.service.js';
import { resolvePaymentMethod } from '../payment-methods/payment-method.service.js';
import { logger } from '../../config/logger.js';
import { notFound, unprocessable } from '../../utils/app-error.js';
import { localDateBounds } from '../../utils/date-range.js';
import { decimalToString, toDecimal } from '../../utils/numeric.js';
import { getBusinessTimezone } from '../business/business.service.js';
import { PERMISSIONS } from '../roles/permissions.js';
import type { ReportResult } from '../reports/report.service.js';
import type {
  CreatePaymentInput,
  ListPaymentsQuery,
  PaymentExportQuery,
  PaymentStatsQuery,
} from './payment.schema.js';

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

export const paymentSelect = {
  id: true,
  partyType: true,
  customerId: true,
  supplierId: true,
  amount: true,
  date: true,
  paymentMethod: true,
  paymentMethodId: true,
  bankAccountId: true,
  bankAccountLabel: true,
  reference: true,
  notes: true,
  createdAt: true,
  customer: { select: { id: true, name: true, area: { select: { name: true } } } },
  supplier: { select: { id: true, companyName: true } },
  createdBy: { select: { name: true } },
  receivedBy: { select: { id: true, name: true } },
} satisfies Prisma.PaymentSelect;

type PaymentRow = Prisma.PaymentGetPayload<{ select: typeof paymentSelect }>;

export interface PaymentView {
  id: string;
  partyType: PaymentPartyType;
  partyId: string;
  /** Customer name or supplier company name, whichever applies. */
  partyName: string;
  /**
   * The route the paying customer is on now. Null for a supplier — they have none —
   * and for a customer on no round. What makes a route-filtered log legible: without
   * it the rows would be somebody's payments with no sign why they are the ones shown.
   */
  areaName: string | null;
  amount: string;
  date: Date;
  paymentMethod: string;
  /** Null for a row whose method was free text matching no configured method. */
  paymentMethodId: string | null;
  /** Null for cash, for a payment taken before accounts existed, and when no account was set up. */
  bankAccountId: string | null;
  /** "Bank name · account number" as it was when the money moved; later renames do not change it. */
  bankAccountLabel: string | null;
  reference: string | null;
  notes: string | null;
  /** The order booker who collected a customer's money; null when nobody was named. */
  receivedById: string | null;
  receivedByName: string | null;
  createdByName: string;
  createdAt: Date;
}

export function toView(row: PaymentRow): PaymentView {
  const isCustomer = row.partyType === PaymentPartyType.CUSTOMER;
  return {
    id: row.id,
    partyType: row.partyType,
    partyId: (isCustomer ? row.customerId : row.supplierId) ?? '',
    partyName: (isCustomer ? row.customer?.name : row.supplier?.companyName) ?? 'Unknown',
    areaName: isCustomer ? (row.customer?.area?.name ?? null) : null,
    amount: decimalToString(row.amount),
    date: row.date,
    paymentMethod: row.paymentMethod,
    paymentMethodId: row.paymentMethodId,
    bankAccountId: row.bankAccountId,
    bankAccountLabel: row.bankAccountLabel,
    reference: row.reference,
    notes: row.notes,
    receivedById: row.receivedBy?.id ?? null,
    receivedByName: row.receivedBy?.name ?? null,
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

    // Resolved rather than stored raw: this links the row to the method
    // table, which is what lets cash figures tell a till receipt from a
    // bank transfer, and normalises the snapshot to the method's own
    // spelling.
    const method = await resolvePaymentMethod(input, tx);
    const receivedById = await resolveReceiver(tx, input.receivedById);

    const payment = await tx.payment.create({
      data: {
        partyType: input.partyType,
        customerId: isCustomer ? partyId : null,
        supplierId: isCustomer ? null : partyId,
        amount,
        date,
        ...method,
        // Which bank account a non-cash payment went through, snapshotted by
        // label. Resolved in this transaction so a refusal rolls the payment back.
        ...(await resolveBankAccount(
          { paymentMethodId: method.paymentMethodId, bankAccountId: input.bankAccountId },
          tx,
        )),
        reference: input.reference ?? null,
        clientRequestId: input.clientRequestId ?? null,
        notes: input.notes ?? null,
        receivedById,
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

/**
 * Who counts as an order booker: an active user whose active role can book orders. The
 * same people the sale screen offers as a booker, by the same rule.
 */
const BOOKER = {
  active: true,
  role: { active: true, permissions: { some: { permission: PERMISSIONS.ORDERS_BOOK } } },
} satisfies Prisma.UserWhereInput;

/**
 * The booker named as having collected the money, once confirmed to be one. Naming someone
 * who is not is an error the person recording it sees, never a name quietly dropped.
 */
async function resolveReceiver(tx: Prisma.TransactionClient, receivedById: string | undefined): Promise<string | null> {
  if (!receivedById) return null;
  const booker = await tx.user.findFirst({ where: { id: receivedById, ...BOOKER }, select: { id: true } });
  if (booker) return booker.id;
  throw unprocessable('That user cannot be named as having received this payment.', {
    fieldErrors: { receivedById: ['Choose an active order booker.'] },
  });
}

export interface PaymentReceiver {
  id: string;
  name: string;
  /** The rounds they work, by name, so two bookers of the same name can be told apart. */
  routes: string[];
}

export interface PaymentReceivers {
  bookers: PaymentReceiver[];
  /** Who the payment screen starts on: the booker of the customer's round; null when there is none. */
  suggestedId: string | null;
}

/**
 * Everyone a customer payment can be received by, in name order, and the one to start on.
 *
 * The suggestion is the booker who works the customer's round. A round shared by several
 * bookers needs a tie-break, taken in this order: the person recording the payment, when
 * they work it themselves; then whoever booked the customer's latest order; then the first
 * by name. It is only ever a suggestion: the payment records whoever the person confirms.
 */
export async function listPaymentReceivers(customerId: string | undefined, actorId: string): Promise<PaymentReceivers> {
  const [rows, customer] = await Promise.all([
    prisma.user.findMany({
      where: BOOKER,
      select: {
        id: true,
        name: true,
        routes: { select: { areaId: true, area: { select: { name: true } } }, orderBy: { area: { name: 'asc' } } },
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    }),
    customerId ? prisma.customer.findUnique({ where: { id: customerId }, select: { areaId: true } }) : null,
  ]);

  const areaId = customer?.areaId;
  const onRound = areaId ? rows.filter((row) => row.routes.some((route) => route.areaId === areaId)).map((row) => row.id) : [];

  return {
    bookers: rows.map((row) => ({ id: row.id, name: row.name, routes: row.routes.map((route) => route.area.name) })),
    suggestedId: customerId ? await suggestReceiver(customerId, onRound, actorId) : null,
  };
}

async function suggestReceiver(customerId: string, onRound: string[], actorId: string): Promise<string | null> {
  const [first] = onRound;
  if (first === undefined || onRound.length === 1) return first ?? null;
  if (onRound.includes(actorId)) return actorId;
  const latest = await prisma.invoice.findFirst({
    where: { customerId, orderBookerId: { in: onRound } },
    orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    select: { orderBookerId: true },
  });
  return latest?.orderBookerId ?? first;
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

/**
 * The filters the payment log applies, as one Prisma condition.
 *
 * Built once for the list and for the totals band above it, so a figure on a card
 * is a sum over the very rows the table is paging through. `partyType` is not in
 * here: the list adds it on top, while the band reports both directions together.
 */
function paymentScope(
  query: Pick<ListPaymentsQuery, 'search' | 'customerId' | 'supplierId' | 'areaId' | 'dateFrom' | 'dateTo'>,
  timezone: string,
): Prisma.PaymentWhereInput {
  const { start, end } = localDateBounds(query.dateFrom, query.dateTo, timezone);

  return {
    ...(query.customerId === 'all' ? {} : { customerId: query.customerId }),
    ...(query.supplierId === 'all' ? {} : { supplierId: query.supplierId }),
    // A relation filter on an optional relation never matches a row without
    // one, so choosing a route leaves out supplier payments by construction —
    // which is right, since a supplier is on no route.
    ...(query.areaId === 'all' ? {} : { customer: { areaId: query.areaId === 'none' ? null : query.areaId } }),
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
    // Half-open on the instant, resolved in the shop's zone. See localDateBounds.
    ...(start || end ? { date: { ...(start ? { gte: start } : {}), ...(end ? { lt: end } : {}) } } : {}),
  };
}

export async function listPayments(query: ListPaymentsQuery): Promise<{ rows: PaymentView[]; total: number }> {
  const where: Prisma.PaymentWhereInput = {
    ...paymentScope(query, await getBusinessTimezone()),
    ...(query.partyType === 'all' ? {} : { partyType: query.partyType }),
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

/** Past this a payment log is a data dump; the caller is asked to narrow it. */
const EXPORT_LIMIT = 5000;

/** The period in words, for the document header. */
function rangeWords(dateFrom?: string, dateTo?: string): string {
  if (!dateFrom && !dateTo) return 'All time';
  if (dateFrom && dateTo) return dateFrom === dateTo ? dateFrom : `${dateFrom} to ${dateTo}`;
  return dateFrom ? `From ${dateFrom}` : `Up to ${dateTo}`;
}

/**
 * The payment log as a report, for the PDF and spreadsheet renderers.
 *
 * Same scope as the screen — one `paymentScope` — so what is exported is what was
 * on the screen, with money in and money out in separate columns and a total for
 * each. Newest first, like the log.
 */
export async function getPaymentLogExport(query: PaymentExportQuery): Promise<ReportResult> {
  const business = await prisma.business.findFirst({
    select: { currency: true, timezone: true },
    orderBy: { createdAt: 'asc' },
  });
  if (!business) throw unprocessable('Business settings have not been initialised. Complete first-run setup.');

  const where: Prisma.PaymentWhereInput = {
    ...paymentScope(query, business.timezone),
    ...(query.partyType === 'all' ? {} : { partyType: query.partyType }),
  };

  const rows = await prisma.payment.findMany({
    where,
    select: paymentSelect,
    orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    take: EXPORT_LIMIT + 1,
  });
  const truncated = rows.length > EXPORT_LIMIT;
  const shown = rows.slice(0, EXPORT_LIMIT).map(toView);

  let received = new Prisma.Decimal(0);
  let paidOut = new Prisma.Decimal(0);
  const data = shown.map((payment) => {
    const isCustomer = payment.partyType === PaymentPartyType.CUSTOMER;
    if (isCustomer) received = received.add(payment.amount);
    else paidOut = paidOut.add(payment.amount);
    return {
      date: payment.date.toISOString(),
      party: payment.partyName,
      kind: isCustomer ? 'Received from customer' : 'Paid to supplier',
      route: payment.areaName,
      method: payment.paymentMethod,
      // The dash matches the log on screen, where a cash payment has no account.
      account: payment.bankAccountLabel ?? '—',
      reference: payment.reference,
      received: isCustomer ? payment.amount : null,
      paidOut: isCustomer ? null : payment.amount,
    };
  });

  const scope = [
    query.areaId === 'all' ? null : query.areaId === 'none' ? 'No route assigned' : 'One route',
    query.partyType === 'CUSTOMER' ? 'Customers only' : query.partyType === 'SUPPLIER' ? 'Suppliers only' : null,
    query.search ? `Search: "${query.search}"` : null,
  ].filter((part): part is string => part !== null);

  return {
    key: 'payment-log' as unknown as ReportResult['key'],
    title: 'Payment log',
    description: 'Every payment recorded, including money taken at the counter with an invoice.',
    filters: ['dateRange', 'search'],
    columns: [
      { key: 'date', header: 'Date', format: 'datetime' },
      { key: 'party', header: 'Party', format: 'text' },
      { key: 'kind', header: 'Type', format: 'text' },
      { key: 'route', header: 'Route', format: 'text' },
      { key: 'method', header: 'Method', format: 'text' },
      { key: 'account', header: 'Account', format: 'text' },
      { key: 'reference', header: 'Reference', format: 'text' },
      { key: 'received', header: 'Received', format: 'money', total: true, direction: 'in' },
      { key: 'paidOut', header: 'Paid out', format: 'money', total: true, direction: 'out' },
    ],
    rows: data,
    totals: { received: decimalToString(received), paidOut: decimalToString(paidOut) },
    ordered: true,
    rangeLabel: [rangeWords(query.dateFrom, query.dateTo), ...scope].join(' · '),
    currency: business.currency,
    timezone: business.timezone,
    generatedAt: new Date(),
    truncated,
  };
}

export interface PaymentStats {
  /** Money received from customers — cash that physically came in. */
  collected: string;
  receipts: number;
  /** `collected ÷ receipts`, to the paisa; null when nothing was received. */
  averageReceipt: string | null;
  largestReceipt: string | null;
  /** Money paid out to suppliers. */
  paidOut: string;
  payments: number;
  /** `collected − paidOut`: what the period added to, or took from, the till. */
  net: string;
  /** The method that carried the most of what was collected; null when nothing was. */
  topMethod: { method: string; total: string; count: number } | null;
}

/**
 * The totals over the payment log.
 *
 * Summed by the database over the same `where` the list uses, so this band always
 * agrees with the rows it sits above. A payment taken at the counter with an
 * invoice is a payment like any other until that invoice is cancelled, which
 * deletes it (`cancelInvoice`): the money went back with the sale.
 */
export async function getPaymentStats(query: PaymentStatsQuery): Promise<PaymentStats> {
  const where = paymentScope(query, await getBusinessTimezone());

  const [byDirection, byMethod] = await Promise.all([
    prisma.payment.groupBy({
      by: ['partyType'],
      where,
      _sum: { amount: true },
      _count: { _all: true },
      _max: { amount: true },
    }),
    prisma.payment.groupBy({
      by: ['paymentMethod'],
      where: { ...where, partyType: PaymentPartyType.CUSTOMER },
      _sum: { amount: true },
      _count: { _all: true },
      orderBy: { _sum: { amount: 'desc' } },
      take: 1,
    }),
  ]);

  const zero = new Prisma.Decimal(0);
  const customer = byDirection.find((group) => group.partyType === PaymentPartyType.CUSTOMER);
  const supplier = byDirection.find((group) => group.partyType === PaymentPartyType.SUPPLIER);

  const collected = customer?._sum.amount ?? zero;
  const paidOut = supplier?._sum.amount ?? zero;
  const receipts = customer?._count._all ?? 0;
  const top = byMethod[0];

  return {
    collected: decimalToString(collected),
    receipts,
    averageReceipt:
      receipts > 0
        ? decimalToString(collected.div(receipts).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP))
        : null,
    largestReceipt: customer?._max.amount ? decimalToString(customer._max.amount) : null,
    paidOut: decimalToString(paidOut),
    payments: supplier?._count._all ?? 0,
    net: decimalToString(collected.sub(paidOut)),
    topMethod: top
      ? { method: top.paymentMethod, total: decimalToString(top._sum.amount ?? zero), count: top._count._all }
      : null,
  };
}
