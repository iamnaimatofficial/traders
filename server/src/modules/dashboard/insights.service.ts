import { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { cashPosition } from '../cash/cash.service.js';
import { bankAccountLabel } from '../bank-accounts/bank-account.service.js';
import { getBankAccountSummary } from '../bank-accounts/bank-account-report.service.js';
import { decimalToString, normaliseDecimalString, percentChange, percentOf, toDecimal } from '../../utils/numeric.js';
import {
  dayRange,
  enumerateDateKeys,
  localDateKey,
  localDayOffset,
  monthRange,
  trailingDaysRange,
} from '../../utils/date-range.js';
import type { DateRange } from '../../utils/date-range.js';
import { utcInstant } from '../../utils/sql.js';
import { businessContext, owedTotals, salesBetween } from './dashboard.service.js';
import type { InsightQuery } from './dashboard.schema.js';

/**
 * The figures behind the dashboard's Sales, Money, Stock and Customers tabs.
 *
 * The summary's two rules hold here too: cancelled invoices are not sales, and
 * days, weeks, months and hours are the business's local ones. Shared figures
 * (what is owed both ways, stock counts, the business context) come from the
 * dashboard service rather than being worked out a second way.
 */

/** The `days` local days ending today, and the same number of days just before them. */
function windowAndBefore(now: Date, days: number, timeZone: string): { window: DateRange; before: DateRange } {
  const window = trailingDaysRange(now, days, timeZone);
  return { window, before: { start: localDayOffset(window.start, -days, timeZone).start, end: window.start } };
}

/** An aggregated amount as the API sends money: a decimal string, zero rather than null. */
const amount = (value: string | null | undefined): string => normaliseDecimalString(value ?? '0');

// ---------------------------------------------------------------- Sales

export interface SalesInsight {
  currency: string;
  days: number;
  kpis: {
    sales: string;
    invoices: number;
    /** Sales ÷ invoices to the paisa; null with no invoices. */
    averageInvoice: string | null;
    /** Against the average invoice of the same number of days before; null when there is nothing to compare. */
    averageChange: string | null;
    creditAmount: string;
    /** The share of the period's sales left on credit; null with no sales. */
    creditShare: string | null;
  };
  /** Twelve local months ending with the current one (to date), oldest first, `YYYY-MM`. */
  months: { month: string; sales: string; grossProfit: string }[];
  /** Product categories by line sales, biggest first, each with its gross margin. */
  categories: { categoryId: string; name: string; sales: string; grossProfit: string; margin: string | null }[];
  /** Sales by local weekday (0 is Monday) and hour of recording, for the hours `from` to `to`. */
  hours: { from: number; to: number; cells: { weekday: number; hour: number; sales: string; invoices: number }[] };
}

/** The hours the heat map always shows, widened to take in any hour with a sale. */
const DAY_OPENS = 8;
const DAY_CLOSES = 19;

export async function getSalesInsight(query: InsightQuery, now: Date = new Date()): Promise<SalesInsight> {
  const business = await businessContext();
  const timeZone = business.timezone;
  const { window, before } = windowAndBefore(now, query.days, timeZone);

  // Twelve local months ending with this one, built backwards from the month
  // containing the instant just before each month's start.
  const months: DateRange[] = [monthRange(now, timeZone)];
  while (months.length < 12) {
    const earliest = months[0] as DateRange;
    months.unshift(monthRange(new Date(earliest.start.getTime() - 1), timeZone));
  }
  const firstMonth = months[0] as DateRange;

  const [current, previous, monthSales, monthCost, categories, hours] = await Promise.all([
    salesBetween(window.start, window.end),
    salesBetween(before.start, before.end),

    prisma.$queryRaw<{ month: string; sales: string }[]>`
      SELECT
        to_char(date_trunc('month', i.date AT TIME ZONE 'UTC' AT TIME ZONE ${timeZone}), 'YYYY-MM') AS "month",
        SUM(i.total)::text AS "sales"
      FROM "Invoice" i
      WHERE i.status = 'POSTED'::"InvoiceStatus"
        AND i.date >= ${utcInstant(firstMonth.start)}
        AND i.date <  ${utcInstant(window.end)}
      GROUP BY 1
    `,

    // Cost on its own query, as the daily series does: joining the lines into
    // the query above would multiply each invoice's total by its line count.
    prisma.$queryRaw<{ month: string; cost: string }[]>`
      SELECT
        to_char(date_trunc('month', i.date AT TIME ZONE 'UTC' AT TIME ZONE ${timeZone}), 'YYYY-MM') AS "month",
        SUM(item.quantity * item."purchasePrice")::text AS "cost"
      FROM "InvoiceItem" item
      JOIN "Invoice" i ON i.id = item."invoiceId"
      WHERE i.status = 'POSTED'::"InvoiceStatus"
        AND i.date >= ${utcInstant(firstMonth.start)}
        AND i.date <  ${utcInstant(window.end)}
      GROUP BY 1
    `,

    // By each product's current category, as top products uses its current
    // name. Line totals, so an invoice-level discount is not spread across them.
    prisma.$queryRaw<{ categoryId: string; name: string; sales: string; cost: string }[]>`
      SELECT
        c.id::text                                     AS "categoryId",
        c.name                                         AS "name",
        SUM(item."lineTotal")::text                    AS "sales",
        SUM(item.quantity * item."purchasePrice")::text AS "cost"
      FROM "InvoiceItem" item
      JOIN "Invoice" i ON i.id = item."invoiceId"
      JOIN "Product" p ON p.id = item."productId"
      JOIN "Category" c ON c.id = p."categoryId"
      WHERE i.status = 'POSTED'::"InvoiceStatus"
        AND i.date >= ${utcInstant(window.start)}
        AND i.date <  ${utcInstant(window.end)}
      GROUP BY c.id, c.name
      ORDER BY SUM(item."lineTotal") DESC, c.name ASC
    `,

    // The hour a sale was recorded, not the date chosen on it: the date is a
    // day, and only the record knows the time of day the counter was busy.
    prisma.$queryRaw<{ weekday: number; hour: number; sales: string; invoices: number }[]>`
      SELECT
        (EXTRACT(ISODOW FROM i."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE ${timeZone})::int - 1) AS "weekday",
        EXTRACT(HOUR FROM i."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE ${timeZone})::int        AS "hour",
        SUM(i.total)::text AS "sales",
        COUNT(*)::int      AS "invoices"
      FROM "Invoice" i
      WHERE i.status = 'POSTED'::"InvoiceStatus"
        AND i.date >= ${utcInstant(window.start)}
        AND i.date <  ${utcInstant(window.end)}
      GROUP BY 1, 2
      ORDER BY 1, 2
    `,
  ]);

  const averageOf = (sales: { total: string; count: number }) =>
    sales.count === 0 ? null : toDecimal(sales.total).div(sales.count).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  const averageNow = averageOf(current);
  const averageBefore = averageOf(previous);

  const salesByMonth = new Map(monthSales.map((row) => [row.month, row.sales]));
  const costByMonth = new Map(monthCost.map((row) => [row.month, row.cost]));
  const hourValues = hours.map((cell) => cell.hour);

  return {
    currency: business.currency,
    days: query.days,
    kpis: {
      sales: current.total,
      invoices: current.count,
      averageInvoice: averageNow ? decimalToString(averageNow) : null,
      averageChange: averageNow && averageBefore ? percentChange(averageNow, averageBefore) : null,
      creditAmount: current.credit,
      creditShare: percentOf(toDecimal(current.credit), toDecimal(current.total)),
    },
    months: months.map((range) => {
      const month = localDateKey(range.start, timeZone).slice(0, 7);
      const sales = toDecimal(salesByMonth.get(month) ?? '0');
      const cost = toDecimal(costByMonth.get(month) ?? '0');
      return { month, sales: decimalToString(sales), grossProfit: decimalToString(sales.sub(cost)) };
    }),
    categories: categories.map((row) => {
      const sales = toDecimal(row.sales);
      const grossProfit = sales.sub(toDecimal(row.cost));
      return {
        categoryId: row.categoryId,
        name: row.name,
        sales: decimalToString(sales),
        grossProfit: decimalToString(grossProfit),
        margin: percentOf(grossProfit, sales),
      };
    }),
    hours: {
      from: Math.min(DAY_OPENS, ...hourValues),
      to: Math.max(DAY_CLOSES, ...hourValues),
      cells: hours.map((cell) => ({ ...cell, sales: amount(cell.sales) })),
    },
  };
}

// ---------------------------------------------------------------- Money

export interface MoneyInsight {
  currency: string;
  days: number;
  /** What the business holds in cash and what is owed both ways, right now. */
  position: {
    cashInHand: string;
    /** The day cash was counted from; sent as an ISO timestamp. Null when no opening was set. */
    openingDate: Date | null;
    receivables: string;
    receivableParties: number;
    payables: string;
    payableParties: number;
    /** What customers owe less what is owed to suppliers. */
    netOwed: string;
  };
  /**
   * Money that went into and out of each bank account in the period. There is
   * no balance: the app knows no opening balance and nothing about charges.
   */
  banks: { accountId: string | null; name: string; moneyIn: string; moneyOut: string }[];
  /** Every local week (from Monday) the period touches, oldest first, including empty ones. */
  flow: { weekStart: string; moneyIn: string; moneyOut: string }[];
  totals: { moneyIn: string; moneyOut: string; leftOver: string };
}

/** The Monday of a local date key's week, as a date key. */
function mondayOf(dateKey: string): string {
  const day = new Date(`${dateKey}T00:00:00.000Z`);
  const sinceMonday = (day.getUTCDay() + 6) % 7;
  return new Date(day.getTime() - sinceMonday * 86_400_000).toISOString().slice(0, 10);
}

export async function getMoneyInsight(query: InsightQuery, now: Date = new Date()): Promise<MoneyInsight> {
  const business = await businessContext();
  const timeZone = business.timezone;
  const { window } = windowAndBefore(now, query.days, timeZone);
  const dateKeys = enumerateDateKeys(window, timeZone);

  const [cash, owed, bankRows, receipts, supplierPayments, expenses] = await Promise.all([
    cashPosition(dayRange(now, timeZone)),
    owedTotals(),
    getBankAccountSummary({ dateFrom: dateKeys[0], dateTo: dateKeys[dateKeys.length - 1] }),

    prisma.$queryRaw<{ weekStart: string; total: string }[]>`
      SELECT
        to_char(date_trunc('week', p.date AT TIME ZONE 'UTC' AT TIME ZONE ${timeZone}), 'YYYY-MM-DD') AS "weekStart",
        SUM(p.amount)::text AS "total"
      FROM "Payment" p
      WHERE p."partyType" = 'CUSTOMER'::"PaymentPartyType"
        AND p.date >= ${utcInstant(window.start)}
        AND p.date <  ${utcInstant(window.end)}
      GROUP BY 1
    `,
    prisma.$queryRaw<{ weekStart: string; total: string }[]>`
      SELECT
        to_char(date_trunc('week', p.date AT TIME ZONE 'UTC' AT TIME ZONE ${timeZone}), 'YYYY-MM-DD') AS "weekStart",
        SUM(p.amount)::text AS "total"
      FROM "Payment" p
      WHERE p."partyType" = 'SUPPLIER'::"PaymentPartyType"
        AND p.date >= ${utcInstant(window.start)}
        AND p.date <  ${utcInstant(window.end)}
      GROUP BY 1
    `,
    prisma.$queryRaw<{ weekStart: string; total: string }[]>`
      SELECT
        to_char(date_trunc('week', e.date AT TIME ZONE 'UTC' AT TIME ZONE ${timeZone}), 'YYYY-MM-DD') AS "weekStart",
        SUM(e.amount)::text AS "total"
      FROM "Expense" e
      WHERE e.date >= ${utcInstant(window.start)}
        AND e.date <  ${utcInstant(window.end)}
      GROUP BY 1
    `,
  ]);

  const byWeek = (rows: { weekStart: string; total: string }[]) =>
    new Map(rows.map((row) => [row.weekStart, toDecimal(row.total)]));
  const inByWeek = byWeek(receipts);
  const paidByWeek = byWeek(supplierPayments);
  const spentByWeek = byWeek(expenses);
  const zero = new Prisma.Decimal(0);

  // A week with no money moving is a real zero, so the bars keep their places.
  const weekStarts = [...new Set(dateKeys.map(mondayOf))];
  let totalIn = zero;
  let totalOut = zero;
  const flow = weekStarts.map((weekStart) => {
    const moneyIn = inByWeek.get(weekStart) ?? zero;
    const moneyOut = (paidByWeek.get(weekStart) ?? zero).add(spentByWeek.get(weekStart) ?? zero);
    totalIn = totalIn.add(moneyIn);
    totalOut = totalOut.add(moneyOut);
    return { weekStart, moneyIn: decimalToString(moneyIn), moneyOut: decimalToString(moneyOut) };
  });

  return {
    currency: business.currency,
    days: query.days,
    position: {
      cashInHand: cash.inHand,
      openingDate: cash.openingDate,
      receivables: owed.receivables.total,
      receivableParties: owed.receivables.parties,
      payables: owed.payables.total,
      payableParties: owed.payables.parties,
      netOwed: decimalToString(toDecimal(owed.receivables.total).sub(toDecimal(owed.payables.total))),
    },
    banks: bankRows.map((row) => ({
      accountId: row.account?.id ?? null,
      name: row.account ? bankAccountLabel(row.account) : 'No account recorded',
      moneyIn: row.receivedTotal,
      moneyOut: row.paidOutTotal,
    })),
    flow,
    totals: {
      moneyIn: decimalToString(totalIn),
      moneyOut: decimalToString(totalOut),
      leftOver: decimalToString(totalIn.sub(totalOut)),
    },
  };
}
