import { InvoiceStatus, Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { resolvePaymentMethod } from '../payment-methods/payment-method.service.js';
import { logger } from '../../config/logger.js';
import { conflict, notFound, unprocessable } from '../../utils/app-error.js';
import { decimalToString, normaliseDecimalString, toDecimal } from '../../utils/numeric.js';
import { startOfDayUtc } from '../../utils/date-range.js';
import { returnFigures } from '../sales-returns/return-figures.js';
import { utcInstant } from '../../utils/sql.js';
import type { CreateExpenseInput, ExpenseSummaryQuery, ListExpensesQuery, UpdateExpenseInput } from './expense.schema.js';

/**
 * Expenses, and the profit they are subtracted from.
 *
 * An expense is a standalone record: no ledger entry, no stock movement, no
 * customer balance. That is what makes it correctable in place — nothing
 * downstream refers to it, so an edit cannot leave two records disagreeing.
 *
 * The summary below is the one place net profit is derived. It is deliberately
 * *not* built on the per-product profit report: that report cannot apportion an
 * invoice-level discount across products, so it sums line totals and slightly
 * overstates revenue. Here revenue is the invoice's own `total`, the same figure
 * the dashboard and the sales reports use, which has every discount already
 * taken off. Cost of goods sold comes from `InvoiceItem.purchasePrice`,
 * snapshotted at the time of sale, so repricing a product never rewrites the
 * profit of a past month.
 */

const expenseSelect = {
  id: true,
  categoryId: true,
  amount: true,
  date: true,
  paymentMethod: true,
  paymentMethodId: true,
  reference: true,
  notes: true,
  createdAt: true,
  category: { select: { name: true } },
  createdBy: { select: { name: true } },
} satisfies Prisma.ExpenseSelect;

type ExpenseRow = Prisma.ExpenseGetPayload<{ select: typeof expenseSelect }>;

export interface ExpenseView {
  id: string;
  categoryId: string;
  categoryName: string;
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

function toView(row: ExpenseRow): ExpenseView {
  return {
    id: row.id,
    categoryId: row.categoryId,
    categoryName: row.category.name,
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

/** The business time zone — expense dates are local calendar days. */
async function businessTimezone(): Promise<string> {
  const business = await prisma.business.findFirst({ select: { timezone: true }, orderBy: { createdAt: 'asc' } });
  if (!business) {
    throw conflict('Business settings have not been initialised. Complete first-run setup.');
  }
  return business.timezone;
}

/**
 * Turns requested local dates into the UTC instants a query compares.
 *
 * The upper bound is the start of the day *after* `dateTo`, so the range is
 * half-open and an expense entered late on the closing day is still counted —
 * an inclusive `<= dateTo` silently drops the last day.
 */
function resolveRange(
  query: { dateFrom?: string; dateTo?: string },
  timezone: string,
): { start?: Date; end?: Date; label: string } {
  const parse = (value: string) => value.split('-').map(Number) as [number, number, number];

  const start = query.dateFrom ? startOfDayUtc(...parse(query.dateFrom), timezone) : undefined;

  let end: Date | undefined;
  if (query.dateTo) {
    const [year, month, day] = parse(query.dateTo);
    end = startOfDayUtc(year, month, day + 1, timezone);
  }

  const label =
    query.dateFrom && query.dateTo
      ? `${query.dateFrom} to ${query.dateTo}`
      : query.dateFrom
        ? `From ${query.dateFrom}`
        : query.dateTo
          ? `Up to ${query.dateTo}`
          : 'All time';

  return { start, end, label };
}

function dateFilter(range: { start?: Date; end?: Date }): Prisma.ExpenseWhereInput {
  if (!range.start && !range.end) return {};
  return { date: { ...(range.start ? { gte: range.start } : {}), ...(range.end ? { lt: range.end } : {}) } };
}

/** An active category is required to record against; an inactive one may stay on old records. */
async function assertAssignableCategory(categoryId: string, currentId?: string): Promise<void> {
  const category = await prisma.expenseCategory.findUnique({
    where: { id: categoryId },
    select: { id: true, active: true },
  });
  if (!category || (!category.active && category.id !== currentId)) {
    throw unprocessable('The selected expense category is not available.', {
      fieldErrors: { categoryId: ['Choose an active expense category.'] },
    });
  }
}

export async function listExpenses(query: ListExpensesQuery): Promise<{ rows: ExpenseView[]; total: number }> {
  const timezone = await businessTimezone();
  const range = resolveRange(query, timezone);

  const where: Prisma.ExpenseWhereInput = {
    ...(query.categoryId === 'all' ? {} : { categoryId: query.categoryId }),
    ...dateFilter(range),
    ...(query.search
      ? {
          OR: [
            { reference: { contains: query.search, mode: 'insensitive' } },
            { notes: { contains: query.search, mode: 'insensitive' } },
            { paymentMethod: { contains: query.search, mode: 'insensitive' } },
            { category: { name: { contains: query.search, mode: 'insensitive' } } },
          ],
        }
      : {}),
  };

  const [rows, total] = await prisma.$transaction([
    prisma.expense.findMany({
      where,
      select: expenseSelect,
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.expense.count({ where }),
  ]);

  return { rows: rows.map(toView), total };
}

export async function getExpense(id: string): Promise<ExpenseView> {
  const row = await prisma.expense.findUnique({ where: { id }, select: expenseSelect });
  if (!row) throw notFound('That expense was not found.');
  return toView(row);
}

export async function createExpense(input: CreateExpenseInput, actorId: string): Promise<ExpenseView> {
  await assertAssignableCategory(input.categoryId);

  const row = await prisma.expense.create({
    data: {
      categoryId: input.categoryId,
      amount: toDecimal(input.amount),
      date: input.date ?? new Date(),
      // Links the expense to the method table so cash out can be told apart
      // from a bank payment; see `resolvePaymentMethod`.
      ...(await resolvePaymentMethod(input)),
      reference: input.reference ?? null,
      notes: input.notes ?? null,
      createdById: actorId,
    },
    select: expenseSelect,
  });

  logger.info({ expenseId: row.id, amount: input.amount, by: actorId }, 'Expense recorded');
  return toView(row);
}

export async function updateExpense(id: string, input: UpdateExpenseInput): Promise<ExpenseView> {
  const existing = await prisma.expense.findUnique({ where: { id }, select: { id: true, categoryId: true } });
  if (!existing) throw notFound('That expense was not found.');

  if (input.categoryId && input.categoryId !== existing.categoryId) {
    await assertAssignableCategory(input.categoryId, existing.categoryId);
  }

  const row = await prisma.expense.update({
    where: { id },
    data: {
      ...(input.categoryId === undefined ? {} : { categoryId: input.categoryId }),
      ...(input.amount === undefined ? {} : { amount: toDecimal(input.amount) }),
      ...(input.date === undefined ? {} : { date: input.date }),
      // Both halves move together or neither does. Writing the name without
      // re-resolving the link would leave a row whose snapshot said "Cash" and
      // whose foreign key still pointed at Bank — and the cash figure reads the
      // key, so the expense would silently stay out of the drawer.
      ...(input.paymentMethod === undefined
        ? {}
        : await resolvePaymentMethod({ paymentMethod: input.paymentMethod, paymentMethodId: input.paymentMethodId })),
      ...(input.reference === undefined ? {} : { reference: input.reference }),
      ...(input.notes === undefined ? {} : { notes: input.notes }),
    },
    select: expenseSelect,
  });

  logger.info({ expenseId: row.id }, 'Expense updated');
  return toView(row);
}

/**
 * Removes an expense outright.
 *
 * Deletion rather than deactivation, which is the opposite of every other
 * record here — and correct for this one. The app deactivates what history
 * refers to: a product on an old invoice, a customer with a ledger. Nothing
 * refers to an expense, so a mistyped one is noise in the monthly total rather
 * than a fact worth keeping. Administrator-only, and it is logged.
 */
export async function deleteExpense(id: string, actorId: string): Promise<void> {
  const existing = await prisma.expense.findUnique({
    where: { id },
    select: { id: true, amount: true, date: true },
  });
  if (!existing) throw notFound('That expense was not found.');

  await prisma.expense.delete({ where: { id } });
  logger.info(
    { expenseId: id, amount: decimalToString(existing.amount), date: existing.date.toISOString(), by: actorId },
    'Expense deleted',
  );
}

export interface ExpenseSummary {
  currency: string;
  timezone: string;
  /** Human summary of the range applied, e.g. `2026-09-01 to 2026-09-30`. */
  rangeLabel: string;
  /** Posted invoice totals, every discount already off. */
  sales: string;
  /** What customers were given back for goods brought back in the period. */
  returns: string;
  /** `sales − returns`. */
  revenue: string;
  /** Cost of the goods sold, at the cost captured on each line, less those brought back. */
  costOfGoodsSold: string;
  /** `revenue − costOfGoodsSold`. */
  grossProfit: string;
  /** Cost of returned goods that could not go back to stock. */
  returnsLost: string;
  /** Total expenses in the period. */
  expenses: string;
  expenseCount: number;
  /** `grossProfit − returnsLost − expenses`. The figure the owner actually asked for. */
  netProfit: string;
  /** Largest first, so the biggest cost is the first thing read. */
  byCategory: { categoryId: string; categoryName: string; amount: string; count: number }[];
}

export async function getExpenseSummary(query: ExpenseSummaryQuery): Promise<ExpenseSummary> {
  const business = await prisma.business.findFirst({
    select: { currency: true, timezone: true },
    orderBy: { createdAt: 'asc' },
  });
  if (!business) {
    throw conflict('Business settings have not been initialised. Complete first-run setup.');
  }

  const range = resolveRange(query, business.timezone);
  const where = dateFilter(range);

  // Raw date bounds must go through `utcInstant`: Prisma binds a `Date` as
  // `timestamptz`, which a raw comparison would resolve against the database
  // session's own zone rather than UTC.
  const invoiceConditions: Prisma.Sql[] = [Prisma.sql`i.status = 'POSTED'::"InvoiceStatus"`];
  if (range.start) invoiceConditions.push(Prisma.sql`i.date >= ${utcInstant(range.start)}`);
  if (range.end) invoiceConditions.push(Prisma.sql`i.date < ${utcInstant(range.end)}`);
  const invoiceWhere = Prisma.join(invoiceConditions, ' AND ');

  const expenseConditions: Prisma.Sql[] = [];
  if (range.start) expenseConditions.push(Prisma.sql`e.date >= ${utcInstant(range.start)}`);
  if (range.end) expenseConditions.push(Prisma.sql`e.date < ${utcInstant(range.end)}`);
  const expenseWhere = expenseConditions.length > 0 ? Prisma.join(expenseConditions, ' AND ') : Prisma.sql`TRUE`;

  const [expenseTotals, salesTotals, cogs, returned, byCategory] = await Promise.all([
    prisma.expense.aggregate({ where, _sum: { amount: true }, _count: { _all: true } }),

    prisma.invoice.aggregate({
      where: {
        status: InvoiceStatus.POSTED,
        ...(range.start || range.end
          ? { date: { ...(range.start ? { gte: range.start } : {}), ...(range.end ? { lt: range.end } : {}) } }
          : {}),
      },
      _sum: { total: true },
    }),

    prisma.$queryRaw<[{ cost: string }]>`
      SELECT COALESCE(SUM(item.quantity * item."purchasePrice"), 0)::text AS "cost"
      FROM "InvoiceItem" item
      JOIN "Invoice" i ON i.id = item."invoiceId"
      WHERE ${invoiceWhere}
    `,

    returnFigures(range),

    prisma.$queryRaw<{ categoryId: string; categoryName: string; amount: string; count: number }[]>`
      SELECT
        c.id::text            AS "categoryId",
        c.name                AS "categoryName",
        SUM(e.amount)::text   AS "amount",
        COUNT(*)::int         AS "count"
      FROM "Expense" e
      JOIN "ExpenseCategory" c ON c.id = e."categoryId"
      WHERE ${expenseWhere}
      GROUP BY c.id, c.name
      ORDER BY SUM(e.amount) DESC, c.name ASC
    `,
  ]);

  const expenses = expenseTotals._sum.amount ?? new Prisma.Decimal(0);
  const sales = salesTotals._sum.total ?? new Prisma.Decimal(0);
  const revenue = sales.sub(returned.amount);
  const cost = toDecimal(cogs[0]?.cost ?? '0').sub(returned.cost);
  const grossProfit = revenue.sub(cost);

  return {
    currency: business.currency,
    timezone: business.timezone,
    rangeLabel: range.label,
    sales: decimalToString(sales),
    returns: decimalToString(returned.amount),
    revenue: decimalToString(revenue),
    costOfGoodsSold: decimalToString(cost),
    grossProfit: decimalToString(grossProfit),
    returnsLost: decimalToString(returned.lost),
    expenses: decimalToString(expenses),
    expenseCount: expenseTotals._count._all,
    netProfit: decimalToString(grossProfit.sub(returned.lost).sub(expenses)),
    byCategory: byCategory.map((row) => ({
      categoryId: row.categoryId,
      categoryName: row.categoryName,
      amount: normaliseDecimalString(row.amount),
      count: row.count,
    })),
  };
}
