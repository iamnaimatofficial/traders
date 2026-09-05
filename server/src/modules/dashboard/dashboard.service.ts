import { InvoiceStatus, Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { conflict } from '../../utils/app-error.js';
import { decimalToString, normaliseDecimalString, toDecimal } from '../../utils/numeric.js';
import { dayRange, enumerateDateKeys, monthRange, trailingDaysRange } from '../../utils/date-range.js';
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

interface BusinessContext {
  currency: string;
  timezone: string;
  lowStockThreshold: string;
}

async function businessContext(): Promise<BusinessContext> {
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

/** Sum of `total` over posted invoices in a half-open instant range. */
async function salesBetween(start: Date, end: Date): Promise<{ total: string; count: number }> {
  const result = await prisma.invoice.aggregate({
    where: { status: InvoiceStatus.POSTED, date: { gte: start, lt: end } },
    _sum: { total: true },
    _count: { _all: true },
  });

  return {
    // COALESCE by hand: an empty range aggregates to null, and the dashboard
    // must show zero rather than a blank.
    total: decimalToString(result._sum.total ?? new Prisma.Decimal(0)),
    count: result._count._all,
  };
}

export interface DashboardSummary {
  currency: string;
  timezone: string;
  /** The local date the figures were computed for, as `YYYY-MM-DD`. */
  today: string;
  sales: {
    todayTotal: string;
    todayCount: number;
    monthTotal: string;
    monthCount: number;
  };
  receivables: { total: string; parties: number };
  payables: { total: string; parties: number };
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

  const threshold = business.lowStockThreshold;
  const effectiveThreshold = Prisma.sql`CASE WHEN p."minimumStock" > 0 THEN p."minimumStock" ELSE ${threshold}::numeric END`;

  const [
    todaySales,
    monthSales,
    receivables,
    payables,
    customers,
    products,
    suppliers,
    stock,
    lowStockProducts,
    recentInvoices,
  ] = await Promise.all([
    salesBetween(today.start, today.end),
    salesBetween(month.start, month.end),

    // Receivables and payables are the sum of *positive* balances only. Netting
    // an advance held for one customer against what another owes would hide
    // both, and neither figure would match its own ledger.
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

    prisma.customer.count({ where: { active: true } }),
    prisma.product.count({ where: { active: true } }),
    prisma.supplier.count({ where: { active: true } }),

    prisma.$queryRaw<[{ inStock: number; lowStock: number; outOfStock: number }]>`
      SELECT
        COUNT(*) FILTER (WHERE p."currentStock" > ${effectiveThreshold})::int AS "inStock",
        COUNT(*) FILTER (WHERE p."currentStock" > 0 AND p."currentStock" <= ${effectiveThreshold})::int AS "lowStock",
        COUNT(*) FILTER (WHERE p."currentStock" <= 0)::int AS "outOfStock"
      FROM "Product" p
      WHERE p.active = true
    `,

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
  ]);

  return {
    currency: business.currency,
    timezone: business.timezone,
    today: enumerateDateKeys(today, business.timezone)[0] ?? '',
    sales: {
      todayTotal: todaySales.total,
      todayCount: todaySales.count,
      monthTotal: monthSales.total,
      monthCount: monthSales.count,
    },
    receivables: {
      total: normaliseDecimalString(receivables[0].total),
      parties: receivables[0].parties,
    },
    payables: {
      total: normaliseDecimalString(payables[0].total),
      parties: payables[0].parties,
    },
    counts: { customers, products, suppliers },
    stock: stock[0],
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

export interface DashboardCharts {
  currency: string;
  days: number;
  /** One point per local day, including days with no sales. */
  salesOverview: { date: string; total: string; cost: string; profit: string; invoices: number }[];
  topProducts: { productId: string; name: string; sku: string; quantity: string; revenue: string }[];
  /** Revenue, cost, expenses and what is left, over the same window as the charts above. */
  profitSummary: ExpenseSummary;
}

export async function getCharts(query: ChartsQuery, now: Date = new Date()): Promise<DashboardCharts> {
  const business = await businessContext();
  const window = trailingDaysRange(now, query.days, business.timezone);
  const dateKeys = enumerateDateKeys(window, business.timezone);
  const firstDate = dateKeys[0];
  const lastDate = dateKeys[dateKeys.length - 1];

  const [rows, dailyCost, topProducts, profitSummary] = await Promise.all([
    // Bucketing happens in PostgreSQL, converting each UTC instant into the
    // business's local date first. Doing this in Node would mean shipping every
    // invoice in the window to the server process to add them up.
    prisma.$queryRaw<{ date: string; total: string; invoices: number }[]>`
      SELECT
        to_char((i.date AT TIME ZONE 'UTC' AT TIME ZONE ${business.timezone})::date, 'YYYY-MM-DD') AS "date",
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
        to_char((i.date AT TIME ZONE 'UTC' AT TIME ZONE ${business.timezone})::date, 'YYYY-MM-DD') AS "date",
        SUM(item.quantity * item."purchasePrice")::text AS "cost"
      FROM "InvoiceItem" item
      JOIN "Invoice" i ON i.id = item."invoiceId"
      WHERE i.status = 'POSTED'::"InvoiceStatus"
        AND i.date >= ${utcInstant(window.start)}
        AND i.date <  ${utcInstant(window.end)}
      GROUP BY 1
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

    // The same derivation the Expenses screen reads, over the identical window
    // the charts above use — net profit has exactly one definition, called from
    // both places rather than reworked here.
    getExpenseSummary({ dateFrom: firstDate, dateTo: lastDate }),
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

  return {
    currency: business.currency,
    days: query.days,
    salesOverview,
    topProducts: topProducts.map((row) => ({
      ...row,
      quantity: normaliseDecimalString(row.quantity),
      revenue: normaliseDecimalString(row.revenue),
    })),
    profitSummary,
  };
}
