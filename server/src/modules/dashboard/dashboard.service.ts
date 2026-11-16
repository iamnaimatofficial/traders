import { InvoiceStatus, PaymentPartyType, Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { cashPosition } from '../cash/cash.service.js';
import { conflict } from '../../utils/app-error.js';
import { decimalToString, normaliseDecimalString, percentChange, percentOf, toDecimal } from '../../utils/numeric.js';
import {
  dayRange,
  enumerateDateKeys,
  localDateKey,
  localDayOffset,
  monthRange,
  previousMonthToDate,
  trailingDaysRange,
} from '../../utils/date-range.js';
import type { DateRange } from '../../utils/date-range.js';
import { utcInstant } from '../../utils/sql.js';
import { getExpenseSummary } from '../expenses/expense.service.js';
import type { ExpenseSummary } from '../expenses/expense.service.js';
import type { ChartsQuery } from './dashboard.schema.js';

/**
 * Dashboard aggregates.
 *
 * Every figure here is computed by PostgreSQL from persisted rows. Nothing is
 * estimated, cached or reconstructed in the browser — the plan's rule is that a
 * displayed number must trace to actual transactional data, and the way to keep
 * that true is to never let a total exist anywhere but in a query.
 *
 * Two rules run through all of it:
 *
 *  1. **Cancelled invoices are not sales.** Every revenue figure filters on
 *     `status = 'POSTED'`. A cancelled sale has had its stock and ledger
 *     reversed; counting its total as turnover would overstate the business.
 *
 *  2. **Days are local days.** Timestamps are UTC instants, so "today" is
 *     resolved through the business timezone before it reaches a query.
 *     Otherwise a shop in Karachi would see its early-morning trade land on the
 *     previous day.
 */

export interface BusinessContext {
  currency: string;
  timezone: string;
  lowStockThreshold: string;
}

export async function businessContext(): Promise<BusinessContext> {
  const business = await prisma.business.findFirst({
    select: { currency: true, timezone: true, lowStockThreshold: true },
    orderBy: { createdAt: 'asc' },
  });
  if (!business) {
    throw conflict('Business settings have not been initialised. Complete first-run setup.');
  }
  return {
    currency: business.currency,
    timezone: business.timezone,
    lowStockThreshold: decimalToString(business.lowStockThreshold),
  };
}

/**
 * Posted invoices in a half-open instant range, and how they were settled.
 *
 * `paid` and `credit` sum to `total`: every sale is either money taken now or
 * money owed. Splitting them here is what lets the dashboard say how much of the
 * day's trade actually turned into cash, which for a shop selling on credit is a
 * different question from how much it sold.
 */
export async function salesBetween(
  start: Date,
  end: Date,
): Promise<{ total: string; paid: string; credit: string; count: number }> {
  const result = await prisma.invoice.aggregate({
    where: { status: InvoiceStatus.POSTED, date: { gte: start, lt: end } },
    _sum: { total: true, paidAmount: true, creditAmount: true },
    _count: { _all: true },
  });

  const zero = new Prisma.Decimal(0);
  return {
    // COALESCE by hand: an empty range aggregates to null, and the dashboard
    // must show zero rather than a blank.
    total: decimalToString(result._sum.total ?? zero),
    paid: decimalToString(result._sum.paidAmount ?? zero),
    credit: decimalToString(result._sum.creditAmount ?? zero),
    count: result._count._all,
  };
}

/**
 * Money actually received from customers in a range.
 *
 * Every receipt, whichever door it came in by: cash taken at the counter with a
 * sale writes a `Payment` row just as a collector's recovery does. So this is a
 * larger and more useful figure than the paid portion of today's invoices — it
 * includes yesterday's credit being settled today, which is the whole point of
 * sending anyone out on a round.
 *
 * Supplier payments are excluded. This is money in, not money moved.
 */
async function receiptsBetween(start: Date, end: Date): Promise<{ total: string; count: number }> {
  const result = await prisma.payment.aggregate({
    where: { partyType: PaymentPartyType.CUSTOMER, date: { gte: start, lt: end } },
    _sum: { amount: true },
    _count: { _all: true },
  });

  return {
    total: decimalToString(result._sum.amount ?? new Prisma.Decimal(0)),
    count: result._count._all,
  };
}

/**
 * Money paid out to suppliers in a range — the mirror of `receiptsBetween`.
 *
 * The dashboard showed only money coming in, which made a day look profitable
 * on the strength of its takings alone. Whatever went back out the same day
 * belongs beside it.
 */
async function supplierPaymentsBetween(start: Date, end: Date): Promise<{ total: string; count: number }> {
  const result = await prisma.payment.aggregate({
    where: { partyType: PaymentPartyType.SUPPLIER, date: { gte: start, lt: end } },
    _sum: { amount: true },
    _count: { _all: true },
  });

  return {
    total: decimalToString(result._sum.amount ?? new Prisma.Decimal(0)),
    count: result._count._all,
  };
}

/** Running costs recorded in a range, whatever they were settled with. */
async function expensesBetween(start: Date, end: Date): Promise<{ total: string; count: number }> {
  const result = await prisma.expense.aggregate({
    where: { date: { gte: start, lt: end } },
    _sum: { amount: true },
    _count: { _all: true },
  });

  return {
    total: decimalToString(result._sum.amount ?? new Prisma.Decimal(0)),
    count: result._count._all,
  };
}

/**
 * What customers owe the business and what it owes its suppliers.
 *
 * The sum of *positive* balances only. Netting an advance held for one customer
 * against what another owes would hide both, and neither figure would match its
 * own ledger. Shared by the summary and the Money tab, so the two always agree.
 */
export async function owedTotals(): Promise<{
  receivables: { total: string; parties: number };
  payables: { total: string; parties: number };
}> {
  const [receivables, payables] = await Promise.all([
    prisma.$queryRaw<[{ total: string; parties: number }]>`
      SELECT
        COALESCE(SUM(balance) FILTER (WHERE balance > 0), 0)::text AS "total",
        COUNT(*) FILTER (WHERE balance > 0)::int                   AS "parties"
      FROM (
        SELECT COALESCE(SUM(t.amount), 0) AS balance
        FROM "Customer" c
        LEFT JOIN "CustomerTransaction" t ON t."customerId" = c.id
        GROUP BY c.id
      ) AS balances
    `,
    prisma.$queryRaw<[{ total: string; parties: number }]>`
      SELECT
        COALESCE(SUM(balance) FILTER (WHERE balance > 0), 0)::text AS "total",
        COUNT(*) FILTER (WHERE balance > 0)::int                   AS "parties"
      FROM (
        SELECT COALESCE(SUM(t.amount), 0) AS balance
        FROM "Supplier" s
        LEFT JOIN "SupplierTransaction" t ON t."supplierId" = s.id
        GROUP BY s.id
      ) AS balances
    `,
  ]);
  return {
    receivables: { total: normaliseDecimalString(receivables[0].total), parties: receivables[0].parties },
    payables: { total: normaliseDecimalString(payables[0].total), parties: payables[0].parties },
  };
}

/** The level at or below which a product counts as low: its own minimum, or the shop-wide threshold. */
export function effectiveThresholdSql(threshold: string): Prisma.Sql {
  return Prisma.sql`CASE WHEN p."minimumStock" > 0 THEN p."minimumStock" ELSE ${threshold}::numeric END`;
}

/** Active products by stock status. Shared by the summary and the Stock tab. */
export async function stockCounts(threshold: string): Promise<{ inStock: number; lowStock: number; outOfStock: number }> {
  const effectiveThreshold = effectiveThresholdSql(threshold);
  const [counts] = await prisma.$queryRaw<[{ inStock: number; lowStock: number; outOfStock: number }]>`
      SELECT
        COUNT(*) FILTER (WHERE p."currentStock" > ${effectiveThreshold})::int AS "inStock",
        COUNT(*) FILTER (WHERE p."currentStock" > 0 AND p."currentStock" <= ${effectiveThreshold})::int AS "lowStock",
        COUNT(*) FILTER (WHERE p."currentStock" <= 0)::int AS "outOfStock"
      FROM "Product" p
      WHERE p.active = true
    `;
  return counts;
}

/**
 * The headline lines of a profit and loss statement, without the per-category
 * breakdown or the range metadata an `ExpenseSummary` also carries.
 */
export type ProfitFigures = Pick<
  ExpenseSummary,
  'revenue' | 'costOfGoodsSold' | 'grossProfit' | 'expenses' | 'expenseCount' | 'netProfit'
>;

/** Profit as shares of revenue, one decimal each; null on a day or month with no sales. */
export interface Margins {
  grossMargin: string | null;
  netMargin: string | null;
  /** Running costs as a share of sales. */
  expenseShare: string | null;
}

export type ProfitWithMargins = ProfitFigures & Margins;

function marginsOf({ revenue, grossProfit, netProfit, expenses }: ExpenseSummary): Margins {
  const sales = toDecimal(revenue);
  return {
    grossMargin: percentOf(toDecimal(grossProfit), sales),
    netMargin: percentOf(toDecimal(netProfit), sales),
    expenseShare: percentOf(toDecimal(expenses), sales),
  };
}

function profitFigures({
  revenue,
  costOfGoodsSold,
  grossProfit,
  expenses,
  expenseCount,
  netProfit,
}: ExpenseSummary): ProfitFigures {
  return { revenue, costOfGoodsSold, grossProfit, expenses, expenseCount, netProfit };
}

export interface DashboardSummary {
  currency: string;
  timezone: string;
  /** The local date the figures were computed for, as `YYYY-MM-DD`. */
  today: string;
  /**
   * Profit for today and for the month so far.
   *
   * Taken from `getExpenseSummary`, the one place net profit is derived, rather
   * than summed again here: the dashboard and the Profit and loss report must
   * agree to the paisa for the same days, and two derivations would drift.
   */
  profit: { today: ProfitWithMargins; month: ProfitWithMargins };
  /**
   * Today against the same weekday last week (a shop's trade runs on a weekly
   * rhythm), and the month so far against the same days of last month. Each
   * change is a one-decimal percentage, null when there is no earlier figure.
   */
  comparison: {
    today: {
      /** The local date compared with, as `YYYY-MM-DD`. */
      date: string;
      sales: string;
      received: string;
      grossProfit: string;
      salesChange: string | null;
      receivedChange: string | null;
      grossProfitChange: string | null;
    };
    month: { from: string; to: string; sales: string; salesChange: string | null };
  };
  /** Gross profit for each of the last 7 local days, oldest first, ending today. */
  profitTrend: { date: string; grossProfit: string }[];
  sales: {
    todayTotal: string;
    todayCount: number;
    monthTotal: string;
    monthCount: number;
  };
  /**
   * Today's money, by where it stands rather than what was sold.
   *
   * `paidOnInvoices` is the part of today's sales settled on the spot;
   * `creditGiven` is the rest, and the two add up to `sales.todayTotal`.
   * `received` counts every receipt banked today whatever it was against, so it
   * includes old credit coming back and is not a component of today's sales.
   */
  todayMoney: {
    paidOnInvoices: string;
    creditGiven: string;
    received: string;
    receiptCount: number;
    /** Paid to suppliers today, by any method. */
    supplierPaid: string;
    /** Running costs recorded today, by any method. */
    expensesPaid: string;
  };
  /**
   * Cash in the drawer, and what moved through it today.
   *
   * Related to `todayMoney` but answering a different question, and the two will
   * not tally — deliberately. `todayMoney` counts every movement whatever it was
   * settled with, so a bank transfer is in it; `cash` counts only methods flagged
   * `isCash`, because a bank transfer never reached the till. A shop banking
   * half its takings sees a large `received` and a smaller `todayIn`, and both
   * are correct.
   *
   * `inHand` is the whole position — opening balance plus every cash movement
   * ever recorded — not today's part of it.
   */
  cash: {
    inHand: string;
    /** Cash declared as already in the drawer when the system was adopted. */
    openingBalance: string;
    /** The day that opening figure was true; null when none was declared. */
    openingDate: Date | null;
    todayIn: string;
    todayOut: string;
  };
  /** `over90`: customers who have not paid anything in more than ninety days. */
  receivables: { total: string; parties: number; over90: number };
  payables: { total: string; parties: number };
  /** What customers owe less what is owed to suppliers. */
  netOwed: string;
  counts: { customers: number; products: number; suppliers: number };
  stock: { inStock: number; lowStock: number; outOfStock: number };
  lowStockProducts: {
    productId: string;
    name: string;
    sku: string;
    unit: string;
    currentStock: string;
    threshold: string;
    status: 'LOW_STOCK' | 'OUT_OF_STOCK';
  }[];
  recentInvoices: {
    id: string;
    invoiceNumber: string;
    date: Date;
    customerName: string;
    total: string;
    creditAmount: string;
    status: InvoiceStatus;
  }[];
}

export async function getSummary(now: Date = new Date()): Promise<DashboardSummary> {
  const business = await businessContext();
  const today = dayRange(now, business.timezone);
  const month = monthRange(now, business.timezone);
  // Local calendar dates, which is what the profit derivation takes: it resolves
  // them through the business timezone itself, exactly as the report does.
  const todayKey = localDateKey(now, business.timezone);
  const monthStartKey = localDateKey(month.start, business.timezone);
  const lastWeek = localDayOffset(now, -7, business.timezone);
  const lastWeekKey = localDateKey(lastWeek.start, business.timezone);
  const previousMonth = previousMonthToDate(now, business.timezone);

  const threshold = business.lowStockThreshold;
  const effectiveThreshold = effectiveThresholdSql(threshold);

  const [
    todaySales,
    monthSales,
    todayReceipts,
    todaySupplierPayments,
    todayExpenses,
    cash,
    owed,
    customers,
    products,
    suppliers,
    stock,
    lowStockProducts,
    recentInvoices,
    todayProfit,
    monthProfit,
    lastWeekSales,
    lastWeekReceipts,
    lastWeekProfit,
    previousMonthSales,
    trendDays,
    ageingBands,
  ] = await Promise.all([
    salesBetween(today.start, today.end),
    salesBetween(month.start, month.end),
    receiptsBetween(today.start, today.end),
    supplierPaymentsBetween(today.start, today.end),
    expensesBetween(today.start, today.end),
    // The window is today, so `in`/`out` are the day’s cash movements while
    // `inHand` stays the whole position. Derived by the cash service, which is
    // the only place that knows which methods touch the till.
    cashPosition(today),

    owedTotals(),

    prisma.customer.count({ where: { active: true } }),
    prisma.product.count({ where: { active: true } }),
    prisma.supplier.count({ where: { active: true } }),

    stockCounts(threshold),

    // The products actually needing attention, worst first, so the card is
    // actionable rather than just a number.
    prisma.$queryRaw<
      { productId: string; name: string; sku: string; unit: string; currentStock: string; threshold: string; status: 'LOW_STOCK' | 'OUT_OF_STOCK' }[]
    >`
      SELECT
        p.id::text             AS "productId",
        p.name                 AS "name",
        p.sku                  AS "sku",
        u.name                 AS "unit",
        p."currentStock"::text AS "currentStock",
        (${effectiveThreshold})::text AS "threshold",
        CASE WHEN p."currentStock" <= 0 THEN 'OUT_OF_STOCK' ELSE 'LOW_STOCK' END AS "status"
      FROM "Product" p
      JOIN "Unit" u ON u.id = p."baseUnitId"
      WHERE p.active = true AND p."currentStock" <= ${effectiveThreshold}
      ORDER BY p."currentStock" ASC, p.name ASC
      LIMIT 8
    `,

    prisma.invoice.findMany({
      select: {
        id: true,
        invoiceNumber: true,
        date: true,
        total: true,
        creditAmount: true,
        status: true,
        customer: { select: { name: true } },
      },
      orderBy: [{ date: 'desc' }, { invoiceNumber: 'desc' }],
      take: 6,
    }),

    getExpenseSummary({ dateFrom: todayKey, dateTo: todayKey }),
    getExpenseSummary({ dateFrom: monthStartKey, dateTo: todayKey }),

    salesBetween(lastWeek.start, lastWeek.end),
    receiptsBetween(lastWeek.start, lastWeek.end),
    getExpenseSummary({ dateFrom: lastWeekKey, dateTo: lastWeekKey }),
    salesBetween(previousMonth.start, previousMonth.end),
    dailySalesAndCost(trailingDaysRange(now, 7, business.timezone), business.timezone),
    receivablesAgeingAt(now),
  ]);

  return {
    currency: business.currency,
    timezone: business.timezone,
    today: todayKey,
    profit: {
      today: { ...profitFigures(todayProfit), ...marginsOf(todayProfit) },
      month: { ...profitFigures(monthProfit), ...marginsOf(monthProfit) },
    },
    comparison: {
      today: {
        date: lastWeekKey,
        sales: lastWeekSales.total,
        received: lastWeekReceipts.total,
        grossProfit: lastWeekProfit.grossProfit,
        salesChange: percentChange(toDecimal(todaySales.total), toDecimal(lastWeekSales.total)),
        receivedChange: percentChange(toDecimal(todayReceipts.total), toDecimal(lastWeekReceipts.total)),
        grossProfitChange: percentChange(toDecimal(todayProfit.grossProfit), toDecimal(lastWeekProfit.grossProfit)),
      },
      month: {
        from: localDateKey(previousMonth.start, business.timezone),
        // The range ends at the start of the next day; the last day it covers is one instant before.
        to: localDateKey(new Date(previousMonth.end.getTime() - 1), business.timezone),
        sales: previousMonthSales.total,
        salesChange: percentChange(toDecimal(monthSales.total), toDecimal(previousMonthSales.total)),
      },
    },
    profitTrend: trendDays.map(({ date, profit }) => ({ date, grossProfit: profit })),
    sales: {
      todayTotal: todaySales.total,
      todayCount: todaySales.count,
      monthTotal: monthSales.total,
      monthCount: monthSales.count,
    },
    todayMoney: {
      paidOnInvoices: todaySales.paid,
      creditGiven: todaySales.credit,
      received: todayReceipts.total,
      receiptCount: todayReceipts.count,
      supplierPaid: todaySupplierPayments.total,
      expensesPaid: todayExpenses.total,
    },
    cash: {
      inHand: cash.inHand,
      openingBalance: cash.openingBalance,
      openingDate: cash.openingDate,
      todayIn: cash.in,
      todayOut: cash.out,
    },
    receivables: {
      ...owed.receivables,
      over90: ageingBands.find((band) => band.bucket === 'DAYS_90_PLUS')?.customers ?? 0,
    },
    payables: owed.payables,
    netOwed: decimalToString(toDecimal(owed.receivables.total).sub(toDecimal(owed.payables.total))),
    counts: { customers, products, suppliers },
    stock,
    lowStockProducts: lowStockProducts.map((row) => ({
      ...row,
      currentStock: normaliseDecimalString(row.currentStock),
      threshold: normaliseDecimalString(row.threshold),
    })),
    recentInvoices: recentInvoices.map((invoice) => ({
      id: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      date: invoice.date,
      customerName: invoice.customer.name,
      total: decimalToString(invoice.total),
      creditAmount: decimalToString(invoice.creditAmount),
      status: invoice.status,
    })),
  };
}

/**
 * How stale a customer's debt is, by when they last paid anything.
 *
 * Ordered, and the order is the point: these are age bands, so they are read as
 * a sequence rather than as four unrelated categories.
 *
 * This ages the *customer*, not the individual invoice. Ageing an invoice
 * properly needs payments allocated against specific bills, and this system
 * deliberately keeps one running balance per customer instead — so the honest
 * question it can answer is "how long since this customer paid anything", which
 * is also the question a collector actually acts on.
 */
export const AGEING_BUCKETS = ['DAYS_0_30', 'DAYS_31_60', 'DAYS_61_90', 'DAYS_90_PLUS'] as const;
export type AgeingBucket = (typeof AGEING_BUCKETS)[number];

/** One local day of posted sales: revenue, the cost of the goods sold, and what is left. */
export interface SalesDay {
  date: string;
  total: string;
  cost: string;
  profit: string;
  invoices: number;
}

/**
 * Sales, cost of goods sold and gross profit for every local day of a window,
 * oldest first. Shared by the Revenue and profit chart and the dashboard's
 * 7-day profit trend, so the two can never disagree about a day.
 */
async function dailySalesAndCost(window: DateRange, timeZone: string): Promise<SalesDay[]> {
  const dateKeys = enumerateDateKeys(window, timeZone);
  const [rows, dailyCost] = await Promise.all([
    // Bucketing happens in PostgreSQL, converting each UTC instant into the
    // business's local date first. Doing this in Node would mean shipping every
    // invoice in the window to the server process to add them up.
    prisma.$queryRaw<{ date: string; total: string; invoices: number }[]>`
      SELECT
        to_char((i.date AT TIME ZONE 'UTC' AT TIME ZONE ${timeZone})::date, 'YYYY-MM-DD') AS "date",
        SUM(i.total)::text AS "total",
        COUNT(*)::int      AS "invoices"
      FROM "Invoice" i
      WHERE i.status = 'POSTED'::"InvoiceStatus"
        AND i.date >= ${utcInstant(window.start)}
        AND i.date <  ${utcInstant(window.end)}
      GROUP BY 1
      ORDER BY 1
    `,

    // Cost of goods sold, bucketed the same way but queried separately: joining
    // InvoiceItem into the query above would multiply each invoice row by its
    // item count, inflating `total` and `invoices` by however many lines the
    // sale had. Two queries cost one extra round trip; a silently wrong revenue
    // figure costs the whole chart's credibility.
    prisma.$queryRaw<{ date: string; cost: string }[]>`
      SELECT
        to_char((i.date AT TIME ZONE 'UTC' AT TIME ZONE ${timeZone})::date, 'YYYY-MM-DD') AS "date",
        SUM(item.quantity * item."purchasePrice")::text AS "cost"
      FROM "InvoiceItem" item
      JOIN "Invoice" i ON i.id = item."invoiceId"
      WHERE i.status = 'POSTED'::"InvoiceStatus"
        AND i.date >= ${utcInstant(window.start)}
        AND i.date <  ${utcInstant(window.end)}
      GROUP BY 1
    `,
  ]);

  // A day with no sales is a real zero, not a gap. Left unfilled, the chart
  // would join across the missing days and imply trade that did not happen.
  const totalsByDate = new Map(rows.map((row) => [row.date, row]));
  const costByDate = new Map(dailyCost.map((row) => [row.date, row.cost]));
  const salesOverview = dateKeys.map((date) => {
    const row = totalsByDate.get(date);
    const total = row ? toDecimal(row.total) : new Prisma.Decimal(0);
    const cost = toDecimal(costByDate.get(date) ?? '0');
    return {
      date,
      total: decimalToString(total),
      cost: decimalToString(cost),
      profit: decimalToString(total.sub(cost)),
      invoices: row?.invoices ?? 0,
    };
  });
  return salesOverview;
}

/**
 * What active customers owe, banded by how long since each last paid anything,
 * as a snapshot of `now`. Shared by the ageing chart and the dashboard's count
 * of customers more than ninety days behind.
 */
async function receivablesAgeingAt(now: Date): Promise<{ bucket: AgeingBucket; total: string; customers: number }[]> {
  // Ageing is a snapshot, so it takes `now` rather than the window: what is
  // owed today is owed today whichever period the charts above are showing.
  //
  // The balance is the same grouped sum every other screen uses. The last
  // payment is a scalar subquery rather than a second join, for the reason
  // the recovery challan documents at length: joining Payment alongside
  // CustomerTransaction multiplies each ledger row by each payment row and
  // reports a customer with three receipts as owing three times what they do.
  const ageing = await prisma.$queryRaw<{ bucket: AgeingBucket; total: string; customers: number }[]>`
    SELECT
      CASE
        WHEN "lastPaidAt" >= ${utcInstant(now)}::timestamptz - INTERVAL '30 days' THEN 'DAYS_0_30'
        WHEN "lastPaidAt" >= ${utcInstant(now)}::timestamptz - INTERVAL '60 days' THEN 'DAYS_31_60'
        WHEN "lastPaidAt" >= ${utcInstant(now)}::timestamptz - INTERVAL '90 days' THEN 'DAYS_61_90'
        -- Never paid falls here too. The age of that debt is unknown, but it
        -- is at least as stale as one last paid ninety days ago, so putting it
        -- in the worst band understates nothing.
        ELSE 'DAYS_90_PLUS'
      END           AS "bucket",
      SUM(balance)::text AS "total",
      COUNT(*)::int      AS "customers"
    FROM (
      SELECT
        COALESCE(SUM(t.amount), 0) AS balance,
        (SELECT MAX(p.date) FROM "Payment" p WHERE p."customerId" = c.id) AS "lastPaidAt"
      FROM "Customer" c
      LEFT JOIN "CustomerTransaction" t ON t."customerId" = c.id
      WHERE c.active = true
      GROUP BY c.id
    ) AS balances
    WHERE balance > 0
    GROUP BY 1
  `;

  // Every band, in order, whether or not the ledger put anything in it.
  const ageingByBucket = new Map(ageing.map((row) => [row.bucket, row]));
  const receivablesAgeing = AGEING_BUCKETS.map((bucket) => {
    const row = ageingByBucket.get(bucket);
    return {
      bucket,
      total: normaliseDecimalString(row?.total ?? '0'),
      customers: row?.customers ?? 0,
    };
  });
  return receivablesAgeing;
}

export interface DashboardCharts {
  currency: string;
  days: number;
  /** One point per local day, including days with no sales. */
  salesOverview: { date: string; total: string; cost: string; profit: string; invoices: number }[];
  /** One point per local day, including days when nothing was collected. */
  cashCollected: { date: string; amount: string; receipts: number }[];
  topProducts: { productId: string; name: string; sku: string; quantity: string; revenue: string }[];
  /** Who spent the most over the window, by posted invoice value. */
  topCustomers: { customerId: string; name: string; revenue: string; invoices: number }[];
  /**
   * How each order booker did over the window, best-selling first.
   *
   * Sales are credited to the booker named on the invoice — frozen at posting,
   * so reassigning a route never moves last month's figures. Recovery is
   * credited to whoever recorded the receipt, which is the only thing the data
   * knows about who collected it. Counter sales with no booker are left out
   * here: this chart ranks people, and "nobody" is not a person to rank.
   */
  orderBookers: {
    userId: string;
    name: string;
    invoices: number;
    sales: string;
    credit: string;
    recovered: string;
  }[];
  /**
   * How receipts arrived, biggest first. Not windowed to a percentage here — the
   * chart ranks the methods rather than claiming a share of a whole.
   */
  paymentMethods: { method: string; total: string; count: number }[];
  /**
   * Outstanding customer money by how long since that customer last paid.
   *
   * Every bucket is present even at zero, so the bars keep their positions as
   * the window changes and the reader is never shown a three-band scale that
   * silently became four. Unlike everything else here it is a snapshot of the
   * ledger as it stands, not a figure for the selected window: a debt does not
   * belong to the last 30 days just because that is what the chart above shows.
   */
  receivablesAgeing: { bucket: AgeingBucket; total: string; customers: number }[];
  /** Revenue, cost, expenses and what is left, over the same window as the charts above. */
  profitSummary: ExpenseSummary;
  /**
   * Money received in the window against the same number of local days just
   * before it, as a percentage change; null when nothing came in before.
   */
  receivedChange: string | null;
  /** Money received from customers in the window, and how many receipts it took. */
  receivedTotal: string;
  receiptCount: number;
}

export async function getCharts(query: ChartsQuery, now: Date = new Date()): Promise<DashboardCharts> {
  const business = await businessContext();
  const window = trailingDaysRange(now, query.days, business.timezone);
  const dateKeys = enumerateDateKeys(window, business.timezone);
  const firstDate = dateKeys[0];
  const lastDate = dateKeys[dateKeys.length - 1];

  const [
    salesOverview,
    receiptRows,
    topProducts,
    topCustomers,
    orderBookers,
    paymentMethods,
    receivablesAgeing,
    profitSummary,
    receivedNow,
    receivedBefore,
  ] = await Promise.all([
    dailySalesAndCost(window, business.timezone),

    // Receipts bucketed by local day, the same way sales are. Kept separate
    // from the invoice query on purpose: a receipt is not a sale. Yesterday's
    // credit settled this morning is cash arriving today and revenue that was
    // already booked, and adding the two together would count it twice.
    prisma.$queryRaw<{ date: string; amount: string; receipts: number }[]>`
      SELECT
        to_char((p.date AT TIME ZONE 'UTC' AT TIME ZONE ${business.timezone})::date, 'YYYY-MM-DD') AS "date",
        SUM(p.amount)::text AS "amount",
        COUNT(*)::int       AS "receipts"
      FROM "Payment" p
      WHERE p."partyType" = 'CUSTOMER'::"PaymentPartyType"
        AND p.date >= ${utcInstant(window.start)}
        AND p.date <  ${utcInstant(window.end)}
      GROUP BY 1
      ORDER BY 1
    `,

    prisma.$queryRaw<{ productId: string; name: string; sku: string; quantity: string; revenue: string }[]>`
      SELECT
        p.id::text            AS "productId",
        -- The product's current name, so a rename does not split one product
        -- into two bars; the quantities still come from the sale itself.
        p.name                AS "name",
        p.sku                 AS "sku",
        -- Base units, so a product sold in both cartons and pieces adds up to
        -- one comparable figure rather than cartons plus pieces.
        SUM(item."baseQuantity")::text AS "quantity",
        SUM(item."lineTotal")::text AS "revenue"
      FROM "InvoiceItem" item
      JOIN "Invoice" i ON i.id = item."invoiceId"
      JOIN "Product" p ON p.id = item."productId"
      WHERE i.status = 'POSTED'::"InvoiceStatus"
        AND i.date >= ${utcInstant(window.start)}
        AND i.date <  ${utcInstant(window.end)}
      GROUP BY p.id, p.name, p.sku
      ORDER BY SUM(item."lineTotal") DESC, p.name ASC
      LIMIT ${query.topProducts}
    `,

    prisma.$queryRaw<{ customerId: string; name: string; revenue: string; invoices: number }[]>`
      SELECT
        c.id::text          AS "customerId",
        c.name              AS "name",
        SUM(i.total)::text  AS "revenue",
        COUNT(*)::int       AS "invoices"
      FROM "Invoice" i
      JOIN "Customer" c ON c.id = i."customerId"
      WHERE i.status = 'POSTED'::"InvoiceStatus"
        AND i.date >= ${utcInstant(window.start)}
        AND i.date <  ${utcInstant(window.end)}
      GROUP BY c.id, c.name
      ORDER BY SUM(i.total) DESC, c.name ASC
      LIMIT ${query.topProducts}
    `,

    prisma.$queryRaw<
      { userId: string; name: string; invoices: number; sales: string; credit: string; recovered: string }[]
    >`
      WITH sales AS (
        SELECT
          i."orderBookerId"     AS "userId",
          COUNT(*)::int         AS "invoices",
          SUM(i.total)          AS "sales",
          SUM(i."creditAmount") AS "credit"
        FROM "Invoice" i
        WHERE i.status = 'POSTED'::"InvoiceStatus"
          AND i."orderBookerId" IS NOT NULL
          AND i.date >= ${utcInstant(window.start)}
          AND i.date <  ${utcInstant(window.end)}
        GROUP BY 1
      ),
      recovery AS (
        SELECT
          p."createdById" AS "userId",
          SUM(p.amount)   AS "recovered"
        FROM "Payment" p
        WHERE p."partyType" = 'CUSTOMER'::"PaymentPartyType"
          -- Receipts only: a till payment is already inside the invoice's own
          -- figures, and counting it here would credit the same money twice.
          AND EXISTS (
            SELECT 1 FROM "CustomerTransaction" t
            WHERE t."referenceType" = 'PAYMENT' AND t."referenceId" = p.id AND t."invoiceId" IS NULL
          )
          AND p.date >= ${utcInstant(window.start)}
          AND p.date <  ${utcInstant(window.end)}
        GROUP BY 1
      )
      SELECT
        s."userId"::text                 AS "userId",
        u.name                           AS "name",
        s."invoices"                     AS "invoices",
        s."sales"::text                  AS "sales",
        s."credit"::text                 AS "credit",
        COALESCE(r."recovered", 0)::text AS "recovered"
      FROM sales s
      JOIN "User" u ON u.id = s."userId"
      LEFT JOIN recovery r ON r."userId" = s."userId"
      ORDER BY s."sales" DESC, u.name ASC
      LIMIT ${query.topProducts}
    `,

    prisma.$queryRaw<{ method: string; total: string; count: number }[]>`
      SELECT
        p."paymentMethod"   AS "method",
        SUM(p.amount)::text AS "total",
        COUNT(*)::int       AS "count"
      FROM "Payment" p
      WHERE p."partyType" = 'CUSTOMER'::"PaymentPartyType"
        AND p.date >= ${utcInstant(window.start)}
        AND p.date <  ${utcInstant(window.end)}
      GROUP BY 1
      ORDER BY SUM(p.amount) DESC, 1 ASC
      LIMIT 6
    `,

    receivablesAgeingAt(now),

    // The same derivation the Expenses screen reads, over the identical window
    // the charts above use — net profit has exactly one definition, called from
    // both places rather than reworked here.
    getExpenseSummary({ dateFrom: firstDate, dateTo: lastDate }),

    receiptsBetween(window.start, window.end),
    receiptsBetween(localDayOffset(window.start, -query.days, business.timezone).start, window.start),
  ]);

  // A day nobody paid on is a real zero, the same as a day nobody bought on.
  const receiptsByDate = new Map(receiptRows.map((row) => [row.date, row]));
  const cashCollected = dateKeys.map((date) => {
    const row = receiptsByDate.get(date);
    return {
      date,
      amount: decimalToString(toDecimal(row?.amount ?? '0')),
      receipts: row?.receipts ?? 0,
    };
  });

  return {
    currency: business.currency,
    days: query.days,
    salesOverview,
    cashCollected,
    topProducts: topProducts.map((row) => ({
      ...row,
      quantity: normaliseDecimalString(row.quantity),
      revenue: normaliseDecimalString(row.revenue),
    })),
    topCustomers: topCustomers.map((row) => ({ ...row, revenue: normaliseDecimalString(row.revenue) })),
    orderBookers: orderBookers.map((row) => ({
      ...row,
      sales: normaliseDecimalString(row.sales),
      credit: normaliseDecimalString(row.credit),
      recovered: normaliseDecimalString(row.recovered),
    })),
    paymentMethods: paymentMethods.map((row) => ({ ...row, total: normaliseDecimalString(row.total) })),
    receivablesAgeing,
    profitSummary,
    receivedChange: percentChange(toDecimal(receivedNow.total), toDecimal(receivedBefore.total)),
    receivedTotal: receivedNow.total,
    receiptCount: receivedNow.count,
  };
}
