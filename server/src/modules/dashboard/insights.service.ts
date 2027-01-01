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
import { NO_RETURNS, returnDay, returnFiguresBy } from '../sales-returns/return-figures.js';
import { utcInstant } from '../../utils/sql.js';
import { businessContext, owedTotals, salesBetween, stockCounts } from './dashboard.service.js';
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
  /** Twelve local months ending with the current one (to date), oldest first, `YYYY-MM`. Returns are off. */
  months: { month: string; sales: string; grossProfit: string }[];
  /** Product categories by line sales less returns, biggest first, each with its gross margin. */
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

  const [current, previous, monthSales, monthCost, categories, hours, monthReturns, categoryReturns] = await Promise.all([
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

    returnFiguresBy(Prisma.sql`left(${returnDay(timeZone)}, 7)`, { start: firstMonth.start, end: window.end }),
    returnFiguresBy(Prisma.sql`p."categoryId"::text`, window),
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
      const back = monthReturns.get(month) ?? NO_RETURNS;
      const sales = toDecimal(salesByMonth.get(month) ?? '0').sub(back.amount);
      const cost = toDecimal(costByMonth.get(month) ?? '0').sub(back.cost);
      return { month, sales: decimalToString(sales), grossProfit: decimalToString(sales.sub(cost)) };
    }),
    categories: categories
      .map((row) => {
        const back = categoryReturns.get(row.categoryId) ?? NO_RETURNS;
        const sales = toDecimal(row.sales).sub(back.amount);
        return { ...row, sales, grossProfit: sales.sub(toDecimal(row.cost).sub(back.cost)) };
      })
      // One that had more brought back than sold has no share of the sales to show.
      .filter((row) => row.sales.gt(0))
      .sort((a, b) => b.sales.comparedTo(a.sales))
      .map(({ categoryId, name, sales, grossProfit }) => ({
        categoryId,
        name,
        sales: decimalToString(sales),
        grossProfit: decimalToString(grossProfit),
        margin: percentOf(grossProfit, sales),
      })),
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
      // The bank summary keeps two places ("2500.00"); the dashboard sends money normalised.
      moneyIn: amount(row.receivedTotal),
      moneyOut: amount(row.paidOutTotal),
    })),
    flow,
    totals: {
      moneyIn: decimalToString(totalIn),
      moneyOut: decimalToString(totalOut),
      leftOver: decimalToString(totalIn.sub(totalOut)),
    },
  };
}

// ---------------------------------------------------------------- Stock

export interface StockInsight {
  currency: string;
  days: number;
  /** What the stock on the shelves cost: current stock × purchase price, over active products. */
  valueAtCost: string;
  activeProducts: number;
  inStock: number;
  lowStock: number;
  outOfStock: number;
  /** Up to 8 best sellers by base quantity in the period, with how long their stock lasts at that pace. */
  daysLeft: { productId: string; name: string; unit: string; currentStock: string; perDay: string; daysLeft: number | null }[];
  /** Stock with no posted sale in the last 60 days, most money tied up first. */
  slowMoving: {
    totalValue: string;
    count: number;
    items: { productId: string; name: string; unit: string; currentStock: string; value: string; lastSoldAt: Date | null }[];
  };
}

/** How long stock sits unsold before it counts as slow-moving. */
const SLOW_AFTER_DAYS = 60;

export async function getStockInsight(query: InsightQuery, now: Date = new Date()): Promise<StockInsight> {
  const business = await businessContext();
  const timeZone = business.timezone;
  const { window } = windowAndBefore(now, query.days, timeZone);
  const slowSince = trailingDaysRange(now, SLOW_AFTER_DAYS, timeZone).start;

  const [value, counts, activeProducts, bestSellers, slow] = await Promise.all([
    prisma.$queryRaw<[{ value: string }]>`
      SELECT COALESCE(SUM(p."currentStock" * p."purchasePrice"), 0)::text AS "value"
      FROM "Product" p
      WHERE p.active = true AND p."currentStock" > 0
    `,
    stockCounts(business.lowStockThreshold),
    prisma.product.count({ where: { active: true } }),

    // Base units, so a product sold in cartons and pieces adds up to one pace.
    prisma.$queryRaw<{ productId: string; name: string; unit: string; currentStock: string; sold: string }[]>`
      SELECT
        p.id::text             AS "productId",
        p.name                 AS "name",
        u.name                 AS "unit",
        p."currentStock"::text AS "currentStock",
        SUM(item."baseQuantity")::text AS "sold"
      FROM "InvoiceItem" item
      JOIN "Invoice" i ON i.id = item."invoiceId"
      JOIN "Product" p ON p.id = item."productId"
      JOIN "Unit" u ON u.id = p."baseUnitId"
      WHERE i.status = 'POSTED'::"InvoiceStatus"
        AND p.active = true
        AND i.date >= ${utcInstant(window.start)}
        AND i.date <  ${utcInstant(window.end)}
      GROUP BY p.id, p.name, u.name, p."currentStock"
      ORDER BY SUM(item."baseQuantity") DESC, p.name ASC
      LIMIT 8
    `,

    // A product never sold counts once it is older than the cut-off, so stock
    // bought last week is not called slow for having had no time to sell. The
    // totals are taken over every slow product, before the list is cut to 10.
    prisma.$queryRaw<
      {
        productId: string;
        name: string;
        unit: string;
        currentStock: string;
        value: string;
        lastSoldAt: Date | null;
        total: string;
        count: number;
      }[]
    >`
      WITH last_sale AS (
        SELECT item."productId", MAX(i.date) AS "lastSoldAt"
        FROM "InvoiceItem" item
        JOIN "Invoice" i ON i.id = item."invoiceId"
        WHERE i.status = 'POSTED'::"InvoiceStatus"
        GROUP BY item."productId"
      ),
      slow AS (
        SELECT
          p.id, p.name, u.name AS unit, p."currentStock",
          p."currentStock" * p."purchasePrice" AS value,
          ls."lastSoldAt"
        FROM "Product" p
        JOIN "Unit" u ON u.id = p."baseUnitId"
        LEFT JOIN last_sale ls ON ls."productId" = p.id
        WHERE p.active = true
          AND p."currentStock" > 0
          AND (
            ls."lastSoldAt" < ${utcInstant(slowSince)}
            OR (ls."lastSoldAt" IS NULL AND p."createdAt" < ${utcInstant(slowSince)})
          )
      )
      SELECT
        id::text               AS "productId",
        name                   AS "name",
        unit                   AS "unit",
        "currentStock"::text   AS "currentStock",
        value::text            AS "value",
        "lastSoldAt"           AS "lastSoldAt",
        (SUM(value) OVER ())::text AS "total",
        (COUNT(*) OVER ())::int    AS "count"
      FROM slow
      -- Qualified: a bare "value" would sort by the text column of that name
      -- in the select list, putting 400 above 1500.
      ORDER BY slow.value DESC, slow.name ASC
      LIMIT 10
    `,
  ]);

  return {
    currency: business.currency,
    days: query.days,
    valueAtCost: amount(value[0].value),
    activeProducts,
    ...counts,
    daysLeft: bestSellers.map((row) => {
      const perDay = toDecimal(row.sold).div(query.days);
      const stock = toDecimal(row.currentStock);
      return {
        productId: row.productId,
        name: row.name,
        unit: row.unit,
        currentStock: decimalToString(stock),
        perDay: decimalToString(perDay.toDecimalPlaces(3, Prisma.Decimal.ROUND_HALF_UP)),
        // Whole days, rounded down: "6 days left" must not promise a seventh.
        daysLeft: perDay.isZero() ? null : Math.max(0, stock.div(perDay).floor().toNumber()),
      };
    }),
    slowMoving: {
      totalValue: amount(slow[0]?.total),
      count: slow[0]?.count ?? 0,
      items: slow.map((row) => ({
        productId: row.productId,
        name: row.name,
        unit: row.unit,
        currentStock: amount(row.currentStock),
        value: amount(row.value),
        lastSoldAt: row.lastSoldAt,
      })),
    },
  };
}

// ---------------------------------------------------------------- Customers

export interface CustomersInsight {
  currency: string;
  days: number;
  /** Distinct customers with a posted invoice in the period. */
  boughtInPeriod: number;
  totalCustomers: number;
  receivables: string;
  /** Customers added since the 1st of the local month, newest first, with what they have bought this month. */
  newThisMonth: { count: number; items: { customerId: string; name: string; createdAt: Date; sales: string }[] };
  /**
   * Regulars who went quiet: at least 2 posted invoices in the 90 local days
   * before the last 30, and none in the last 30. Biggest usual spend first.
   */
  stoppedBuying: {
    count: number;
    items: {
      customerId: string;
      name: string;
      area: string | null;
      phone: string | null;
      whatsappOptOut: boolean;
      lastBoughtAt: Date;
      daysSince: number;
      usualMonthly: string;
    }[];
  };
}

/**
 * Whole local days from one instant's date to another's. Both sides are UTC
 * midnights of calendar dates, so the difference is an exact number of days.
 */
function daysBetween(from: Date, to: Date, timeZone: string): number {
  const day = (instant: Date) => Date.parse(`${localDateKey(instant, timeZone)}T00:00:00.000Z`);
  return (day(to) - day(from)) / 86_400_000;
}

export async function getCustomersInsight(query: InsightQuery, now: Date = new Date()): Promise<CustomersInsight> {
  const business = await businessContext();
  const timeZone = business.timezone;
  const { window } = windowAndBefore(now, query.days, timeZone);
  const month = monthRange(now, timeZone);
  // Fixed windows, whatever the period switch says: stopping is a change of
  // habit, not a figure for the last 7 days.
  const lastMonth = trailingDaysRange(now, 30, timeZone);
  const usualPeriod = { start: localDayOffset(lastMonth.start, -90, timeZone).start, end: lastMonth.start };

  const [bought, totalCustomers, owed, newCustomers, stopped] = await Promise.all([
    prisma.$queryRaw<[{ count: number }]>`
      SELECT COUNT(DISTINCT i."customerId")::int AS "count"
      FROM "Invoice" i
      WHERE i.status = 'POSTED'::"InvoiceStatus"
        AND i.date >= ${utcInstant(window.start)}
        AND i.date <  ${utcInstant(window.end)}
    `,
    prisma.customer.count({ where: { active: true } }),
    owedTotals(),

    prisma.$queryRaw<{ customerId: string; name: string; createdAt: Date; sales: string; total: number }[]>`
      SELECT
        c.id::text    AS "customerId",
        c.name        AS "name",
        c."createdAt" AS "createdAt",
        COALESCE((
          SELECT SUM(i.total) FROM "Invoice" i
          WHERE i."customerId" = c.id
            AND i.status = 'POSTED'::"InvoiceStatus"
            AND i.date >= ${utcInstant(month.start)}
            AND i.date <  ${utcInstant(month.end)}
        ), 0)::text AS "sales",
        (COUNT(*) OVER ())::int AS "total"
      FROM "Customer" c
      WHERE c."createdAt" >= ${utcInstant(month.start)}
        AND c."createdAt" <  ${utcInstant(month.end)}
      ORDER BY c."createdAt" DESC, c.name ASC
      LIMIT 6
    `,

    prisma.$queryRaw<
      {
        customerId: string;
        name: string;
        area: string | null;
        phone: string | null;
        whatsappOptOut: boolean;
        lastBoughtAt: Date;
        usual: string;
        total: number;
      }[]
    >`
      WITH usual AS (
        SELECT i."customerId", SUM(i.total) AS sales
        FROM "Invoice" i
        WHERE i.status = 'POSTED'::"InvoiceStatus"
          AND i.date >= ${utcInstant(usualPeriod.start)}
          AND i.date <  ${utcInstant(usualPeriod.end)}
        GROUP BY i."customerId"
        HAVING COUNT(*) >= 2
      ),
      recent AS (
        SELECT DISTINCT i."customerId"
        FROM "Invoice" i
        WHERE i.status = 'POSTED'::"InvoiceStatus"
          AND i.date >= ${utcInstant(lastMonth.start)}
          AND i.date <  ${utcInstant(lastMonth.end)}
      ),
      last_purchase AS (
        SELECT i."customerId", MAX(i.date) AS "lastBoughtAt"
        FROM "Invoice" i
        WHERE i.status = 'POSTED'::"InvoiceStatus"
        GROUP BY i."customerId"
      )
      SELECT
        c.id::text          AS "customerId",
        c.name              AS "name",
        a.name              AS "area",
        c.phone             AS "phone",
        c."whatsappOptOut"  AS "whatsappOptOut",
        l."lastBoughtAt"    AS "lastBoughtAt",
        (u.sales / 3)::text AS "usual",
        (COUNT(*) OVER ())::int AS "total"
      FROM usual u
      JOIN "Customer" c ON c.id = u."customerId"
      JOIN last_purchase l ON l."customerId" = c.id
      LEFT JOIN "RecoveryArea" a ON a.id = c."areaId"
      WHERE c.active = true
        AND NOT EXISTS (SELECT 1 FROM recent r WHERE r."customerId" = c.id)
      ORDER BY u.sales DESC, c.name ASC
      LIMIT 10
    `,
  ]);

  return {
    currency: business.currency,
    days: query.days,
    boughtInPeriod: bought[0].count,
    totalCustomers,
    receivables: owed.receivables.total,
    newThisMonth: {
      count: newCustomers[0]?.total ?? 0,
      items: newCustomers.map((row) => ({
        customerId: row.customerId,
        name: row.name,
        createdAt: row.createdAt,
        sales: amount(row.sales),
      })),
    },
    stoppedBuying: {
      count: stopped[0]?.total ?? 0,
      items: stopped.map((row) => ({
        customerId: row.customerId,
        name: row.name,
        area: row.area,
        phone: row.phone,
        whatsappOptOut: row.whatsappOptOut,
        lastBoughtAt: row.lastBoughtAt,
        daysSince: daysBetween(row.lastBoughtAt, now, timeZone),
        usualMonthly: decimalToString(toDecimal(row.usual).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)),
      })),
    },
  };
}
