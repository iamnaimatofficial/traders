import { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { cashBook, cashSummaryByDay, isCashIn } from '../cash/cash.service.js';
import { conflict, notFound } from '../../utils/app-error.js';
import { decimalToString, normaliseDecimalString, toDecimal } from '../../utils/numeric.js';
import { startOfDayUtc } from '../../utils/date-range.js';
import { utcInstant } from '../../utils/sql.js';
import { getExpenseSummary } from '../expenses/expense.service.js';
import { returnsIn } from '../sales-returns/return-figures.js';
import { recoveryByBooker } from '../recovery/booker-recovery.store.js';
import type { ReportKey, ReportQuery } from './report.schema.js';

/**
 * Reports.
 *
 * Every report is a shaped query against the same rows the screens read. None of
 * them recompute a financial figure a different way: sales come from posted
 * invoices, balances from ledger transactions, stock from the product cache that
 * the stock service keeps reconciled. The phase gate is that a report and the
 * screen behind it agree for the same filter range, and the way to keep that
 * true is to have one derivation, not two.
 *
 * A report is described rather than just returned: `columns` carries the shape,
 * so the table, the Excel sheet and the PDF all render from one definition
 * instead of three that can drift.
 */

export type ColumnFormat = 'text' | 'money' | 'quantity' | 'number' | 'date' | 'datetime';

export interface ReportColumn {
  key: string;
  header: string;
  format: ColumnFormat;
  /** Included in the totals row of the table, the sheet and the document. */
  total?: boolean;
  /**
   * Which way money moved, for a column that holds one side of a flow.
   *
   * Only the cash sheets declare it. It exists so the screen can mark an inflow
   * apart from an outflow by something other than colour — a shopkeeper reading
   * two adjacent money columns has nothing else to go on, and "In" and "Out" are
   * a single character apart at a glance. Purely presentational: the amount is
   * positive either way, and the exports ignore it.
   */
  direction?: 'in' | 'out';
}

export interface ReportResult {
  key: ReportKey;
  title: string;
  description: string;
  /** Which filters this report actually honours, so the UI shows only those. */
  filters: ('dateRange' | 'search' | 'customer' | 'supplier' | 'product' | 'category')[];
  columns: ReportColumn[];
  rows: Record<string, string | number | null>[];
  /** Keyed by column, for the columns marked `total`. */
  totals: Record<string, string>;
  /**
   * Whether the row order is part of what the report means.
   *
   * True for a sheet that reads down the page: a day book whose every row
   * carries the balance after it, a profit-and-loss statement whose lines only
   * make sense in sequence. Re-sorting one of those by another column leaves
   * every figure correct and the whole thing unreadable, so the screen offers
   * no sorting on them. False — the default — is an ordinary table of
   * independent rows, where the order is a convenience the reader may change.
   */
  ordered?: boolean;
  /** Human summary of the range actually applied, for the document header. */
  rangeLabel: string;
  currency: string;
  timezone: string;
  generatedAt: Date;
  truncated: boolean;
}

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
    lowStockThreshold: business.lowStockThreshold.toString(),
  };
}

/**
 * Turns the requested local dates into the UTC instants a query can compare.
 *
 * The upper bound is the start of the day *after* `dateTo`, so the range is
 * half-open and a sale at 23:59 on the closing day is included — an inclusive
 * end date implemented as `<= dateTo` silently drops the last day's trade.
 */
function resolveRange(query: ReportQuery, timezone: string): { start?: Date; end?: Date; label: string } {
  const parse = (value: string) => value.split('-').map(Number) as [number, number, number];

  const start = query.dateFrom
    ? startOfDayUtc(...parse(query.dateFrom), timezone)
    : undefined;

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

/** Date conditions for a column, as SQL fragments. */
function dateConditions(column: Prisma.Sql, range: { start?: Date; end?: Date }): Prisma.Sql[] {
  const conditions: Prisma.Sql[] = [];
  if (range.start) conditions.push(Prisma.sql`${column} >= ${utcInstant(range.start)}`);
  if (range.end) conditions.push(Prisma.sql`${column} < ${utcInstant(range.end)}`);
  return conditions;
}

function and(conditions: Prisma.Sql[]): Prisma.Sql {
  return conditions.length > 0 ? Prisma.join(conditions, ' AND ') : Prisma.sql`TRUE`;
}

/**
 * `HAVING` clause for the two outstanding reports.
 *
 * The same vocabulary the Credits screen filters by, so an export launched from
 * that screen returns the rows it is showing rather than a superset. `nonzero`
 * is the default and is what the report has always meant on its own screen.
 */
function balanceHaving(balance: ReportQuery['balance'], sum: Prisma.Sql): Prisma.Sql {
  switch (balance) {
    case 'owing':
      return Prisma.sql`HAVING ${sum} > 0`;
    case 'settled':
      return Prisma.sql`HAVING ${sum} = 0`;
    case 'advance':
      return Prisma.sql`HAVING ${sum} < 0`;
    case 'all':
      return Prisma.empty;
    default:
      return Prisma.sql`HAVING ${sum} <> 0`;
  }
}

/** Restricts an outstanding report to active or inactive parties. */
function partyStatusCondition(status: ReportQuery['partyStatus'], column: Prisma.Sql): Prisma.Sql | null {
  if (status === 'active') return Prisma.sql`${column} = TRUE`;
  if (status === 'inactive') return Prisma.sql`${column} = FALSE`;
  return null;
}

/** Sums the numeric columns marked `total` across every returned row. */
function computeTotals(columns: ReportColumn[], rows: Record<string, unknown>[]): Record<string, string> {
  const totals: Record<string, string> = {};

  for (const column of columns) {
    if (!column.total) continue;
    const sum = rows.reduce(
      (accumulator, row) => accumulator.add(new Prisma.Decimal(String(row[column.key] ?? '0'))),
      new Prisma.Decimal(0),
    );
    totals[column.key] = sum.toString();
  }

  return totals;
}

/** Normalises every decimal-typed column of a raw SQL row. */
function normaliseRows(
  columns: ReportColumn[],
  rows: Record<string, unknown>[],
): Record<string, string | number | null>[] {
  const decimalKeys = columns.filter((c) => c.format === 'money' || c.format === 'quantity').map((c) => c.key);

  return rows.map((row) => {
    const output: Record<string, string | number | null> = {};
    for (const [key, value] of Object.entries(row)) {
      if (value === null || value === undefined) {
        output[key] = null;
      } else if (decimalKeys.includes(key)) {
        output[key] = normaliseDecimalString(String(value));
      } else if (value instanceof Date) {
        output[key] = value.toISOString();
      } else {
        output[key] = value as string | number;
      }
    }
    return output;
  });
}

type ReportBuilder = (
  query: ReportQuery,
  context: BusinessContext,
  range: { start?: Date; end?: Date; label: string },
) => Promise<{ columns: ReportColumn[]; rows: Record<string, unknown>[] }>;

const POSTED = Prisma.sql`i.status = 'POSTED'::"InvoiceStatus"`;

/**
 * A receipt that was *not* taken with a sale.
 *
 * Money handed over at the counter writes a `Payment` row exactly as a
 * collector's recovery does, so counting every payment as recovery would count
 * the till twice — once in an invoice's `paidAmount` and again here. The two
 * are structurally distinguishable: the ledger entry a till payment writes
 * carries the invoice it settled, and a standalone receipt's does not. That is
 * the test, rather than matching on the note text the invoice happens to write.
 */
const RECOVERY_ONLY = Prisma.sql`
  p."partyType" = 'CUSTOMER'::"PaymentPartyType"
  AND EXISTS (
    SELECT 1 FROM "CustomerTransaction" t
    WHERE t."referenceType" = 'PAYMENT' AND t."referenceId" = p.id AND t."invoiceId" IS NULL
  )
`;

const BUILDERS: Record<
  ReportKey,
  {
    title: string;
    description: string;
    filters: ReportResult['filters'];
    /** Set only where the row order carries meaning. See `ReportResult.ordered`. */
    ordered?: boolean;
    build: ReportBuilder;
  }
> = {
  'sales-daily': {
    title: 'Daily sales',
    description:
      'Posted invoices grouped by the day they were raised, in the business time zone, with the earlier credit customers paid back that day shown beside them.',
    filters: ['dateRange'],
    build: async (query, context, range) => {
      const columns: ReportColumn[] = [
        { key: 'date', header: 'Date', format: 'text' },
        { key: 'invoices', header: 'Invoices', format: 'number', total: true },
        { key: 'subtotal', header: 'Subtotal', format: 'money', total: true },
        { key: 'discount', header: 'Discount', format: 'money', total: true },
        { key: 'total', header: 'Total', format: 'money', total: true },
        { key: 'paid', header: 'Paid', format: 'money', total: true },
        { key: 'credit', header: 'On credit', format: 'money', total: true },
        { key: 'recovered', header: 'Recovered', format: 'money', total: true },
      ];

      /*
       * Sales and recovery are two different facts about a day, so they are
       * counted separately and joined on the day — never added into one figure.
       *
       * `Total` is what was invoiced. `Recovered` is money collected today
       * against credit given on some earlier day, which was already counted as a
       * sale when it was invoiced; adding it to `Total` would count the same
       * rupee twice. It sits beside the sale columns so the day reads in full:
       * what was sold, how it was settled, and what old debt came back.
       *
       * FULL OUTER JOIN because either side can exist alone. A day with a
       * collector's receipts and no invoices — a Sunday round, a shop closed to
       * customers — is exactly the day this column is for, and a join that began
       * from the invoices would silently drop it.
       */
      const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
        WITH sales AS (
          SELECT
            to_char((i.date AT TIME ZONE 'UTC' AT TIME ZONE ${context.timezone})::date, 'YYYY-MM-DD') AS "day",
            COUNT(*)::int              AS "invoices",
            SUM(i.subtotal)            AS "subtotal",
            SUM(i.discount)            AS "discount",
            SUM(i.total)               AS "total",
            SUM(i."paidAmount")        AS "paid",
            SUM(i."creditAmount")      AS "credit"
          FROM "Invoice" i
          WHERE ${and([POSTED, ...dateConditions(Prisma.sql`i.date`, range)])}
          GROUP BY 1
        ),
        recovery AS (
          SELECT
            to_char((p.date AT TIME ZONE 'UTC' AT TIME ZONE ${context.timezone})::date, 'YYYY-MM-DD') AS "day",
            SUM(p.amount)              AS "recovered"
          FROM "Payment" p
          WHERE ${and([RECOVERY_ONLY, ...dateConditions(Prisma.sql`p.date`, range)])}
          GROUP BY 1
        )
        SELECT
          COALESCE(s."day", r."day")                  AS "date",
          COALESCE(s."invoices", 0)                   AS "invoices",
          COALESCE(s."subtotal", 0)::text             AS "subtotal",
          COALESCE(s."discount", 0)::text             AS "discount",
          COALESCE(s."total", 0)::text                AS "total",
          COALESCE(s."paid", 0)::text                 AS "paid",
          COALESCE(s."credit", 0)::text               AS "credit",
          COALESCE(r."recovered", 0)::text            AS "recovered"
        FROM sales s
        FULL OUTER JOIN recovery r ON r."day" = s."day"
        ORDER BY 1 DESC
        LIMIT ${query.limit}
      `;

      return { columns, rows };
    },
  },

  'sales-monthly': {
    title: 'Monthly sales',
    description:
      'Posted invoices grouped by calendar month, in the business time zone, with the earlier credit customers paid back that month shown beside them.',
    filters: ['dateRange'],
    build: async (query, context, range) => {
      const columns: ReportColumn[] = [
        { key: 'month', header: 'Month', format: 'text' },
        { key: 'invoices', header: 'Invoices', format: 'number', total: true },
        { key: 'total', header: 'Total', format: 'money', total: true },
        { key: 'paid', header: 'Paid', format: 'money', total: true },
        { key: 'credit', header: 'On credit', format: 'money', total: true },
        { key: 'recovered', header: 'Recovered', format: 'money', total: true },
      ];

      // Counted beside the sales and never added into them — see `sales-daily`
      // for why, and for why the join has to keep a month that only has recovery.
      const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
        WITH sales AS (
          SELECT
            to_char(date_trunc('month', (i.date AT TIME ZONE 'UTC' AT TIME ZONE ${context.timezone})), 'YYYY-MM') AS "month",
            COUNT(*)::int              AS "invoices",
            SUM(i.total)               AS "total",
            SUM(i."paidAmount")        AS "paid",
            SUM(i."creditAmount")      AS "credit"
          FROM "Invoice" i
          WHERE ${and([POSTED, ...dateConditions(Prisma.sql`i.date`, range)])}
          GROUP BY 1
        ),
        recovery AS (
          SELECT
            to_char(date_trunc('month', (p.date AT TIME ZONE 'UTC' AT TIME ZONE ${context.timezone})), 'YYYY-MM') AS "month",
            SUM(p.amount)              AS "recovered"
          FROM "Payment" p
          WHERE ${and([RECOVERY_ONLY, ...dateConditions(Prisma.sql`p.date`, range)])}
          GROUP BY 1
        )
        SELECT
          COALESCE(s."month", r."month")              AS "month",
          COALESCE(s."invoices", 0)                   AS "invoices",
          COALESCE(s."total", 0)::text                AS "total",
          COALESCE(s."paid", 0)::text                 AS "paid",
          COALESCE(s."credit", 0)::text               AS "credit",
          COALESCE(r."recovered", 0)::text            AS "recovered"
        FROM sales s
        FULL OUTER JOIN recovery r ON r."month" = s."month"
        ORDER BY 1 DESC
        LIMIT ${query.limit}
      `;

      return { columns, rows };
    },
  },

  'sales-by-customer': {
    title: 'Sales by customer',
    description:
      'What each customer bought in the period, how much of it is still owed, and how much of their earlier credit they paid back.',
    filters: ['dateRange', 'search', 'customer'],
    build: async (query, _context, range) => {
      const columns: ReportColumn[] = [
        { key: 'customer', header: 'Customer', format: 'text' },
        { key: 'phone', header: 'Phone', format: 'text' },
        { key: 'invoices', header: 'Invoices', format: 'number', total: true },
        { key: 'total', header: 'Total', format: 'money', total: true },
        { key: 'paid', header: 'Paid', format: 'money', total: true },
        { key: 'credit', header: 'On credit', format: 'money', total: true },
        { key: 'recovered', header: 'Recovered', format: 'money', total: true },
      ];

      // The customer filter and the search belong to the customer, so they sit
      // on the final select and narrow both sides at once.
      const customerConditions: Prisma.Sql[] = [];
      if (query.customerId !== 'all') customerConditions.push(Prisma.sql`c.id = ${query.customerId}::uuid`);
      if (query.search) customerConditions.push(Prisma.sql`c.name ILIKE ${`%${query.search}%`}`);

      // A customer who paid off old credit this period but bought nothing is
      // still a customer who paid, so the join keeps them — see `sales-daily`.
      // Recovered is shown beside the sale columns and never added into Total:
      // that money was counted as a sale when it was invoiced.
      const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
        WITH sales AS (
          SELECT
            i."customerId"             AS "customerId",
            COUNT(*)::int              AS "invoices",
            SUM(i.total)               AS "total",
            SUM(i."paidAmount")        AS "paid",
            SUM(i."creditAmount")      AS "credit"
          FROM "Invoice" i
          WHERE ${and([POSTED, ...dateConditions(Prisma.sql`i.date`, range)])}
          GROUP BY 1
        ),
        recovery AS (
          SELECT
            p."customerId"             AS "customerId",
            SUM(p.amount)              AS "recovered"
          FROM "Payment" p
          WHERE ${and([RECOVERY_ONLY, ...dateConditions(Prisma.sql`p.date`, range)])}
          GROUP BY 1
        )
        SELECT
          c.name                                      AS "customer",
          c.phone                                     AS "phone",
          COALESCE(s."invoices", 0)                   AS "invoices",
          COALESCE(s."total", 0)::text                AS "total",
          COALESCE(s."paid", 0)::text                 AS "paid",
          COALESCE(s."credit", 0)::text               AS "credit",
          COALESCE(r."recovered", 0)::text            AS "recovered"
        FROM sales s
        FULL OUTER JOIN recovery r ON r."customerId" = s."customerId"
        JOIN "Customer" c ON c.id = COALESCE(s."customerId", r."customerId")
        WHERE ${and(customerConditions)}
        ORDER BY COALESCE(s."total", 0) DESC, COALESCE(r."recovered", 0) DESC, c.name ASC
        LIMIT ${query.limit}
      `;

      return { columns, rows };
    },
  },

  'sales-by-product': {
    title: 'Sales by product',
    description: 'Quantity and revenue per product, taken from the invoice lines themselves.',
    filters: ['dateRange', 'search', 'product', 'category'],
    build: async (query, _context, range) => {
      const columns: ReportColumn[] = [
        { key: 'product', header: 'Product', format: 'text' },
        { key: 'sku', header: 'SKU', format: 'text' },
        { key: 'category', header: 'Category', format: 'text' },
        { key: 'quantity', header: 'Quantity', format: 'quantity', total: true },
        { key: 'revenue', header: 'Revenue', format: 'money', total: true },
      ];

      const conditions = [POSTED, ...dateConditions(Prisma.sql`i.date`, range)];
      if (query.productId !== 'all') conditions.push(Prisma.sql`p.id = ${query.productId}::uuid`);
      if (query.categoryId !== 'all') conditions.push(Prisma.sql`p."categoryId" = ${query.categoryId}::uuid`);
      if (query.search) {
        const term = `%${query.search}%`;
        conditions.push(Prisma.sql`(p.name ILIKE ${term} OR p.sku ILIKE ${term})`);
      }

      const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
        SELECT
          p.name                        AS "product",
          p.sku                         AS "sku",
          cat.name                      AS "category",
          -- Base units, so a carton and a piece of the same product add up.
          SUM(item."baseQuantity")::text AS "quantity",
          SUM(item."lineTotal")::text   AS "revenue"
        FROM "InvoiceItem" item
        JOIN "Invoice" i ON i.id = item."invoiceId"
        JOIN "Product" p ON p.id = item."productId"
        JOIN "Category" cat ON cat.id = p."categoryId"
        WHERE ${and(conditions)}
        GROUP BY p.id, p.name, p.sku, cat.name
        ORDER BY SUM(item."lineTotal") DESC, p.name ASC
        LIMIT ${query.limit}
      `;

      return { columns, rows };
    },
  },

  'order-booker-performance': {
    title: 'Order booker performance',
    description:
      'What each booker sold in the period and how much of their credit came back. Sales and recovery both follow the booker named on the invoice: a receipt pays the oldest credit first and counts for that sale’s booker, whoever recorded it.',
    filters: ['dateRange', 'search'],
    build: async (query, _context, range) => {
      const columns: ReportColumn[] = [
        { key: 'booker', header: 'Order booker', format: 'text' },
        { key: 'invoices', header: 'Invoices', format: 'number', total: true },
        { key: 'sales', header: 'Sales', format: 'money', total: true },
        { key: 'collected', header: 'Collected at till', format: 'money', total: true },
        { key: 'credit', header: 'Credit given', format: 'money', total: true },
        { key: 'recovered', header: 'Recovered later', format: 'money', total: true },
        { key: 'netCredit', header: 'Net credit added', format: 'money', total: true },
      ];

      const saleConditions = [POSTED, ...dateConditions(Prisma.sql`i.date`, range)];

      /*
       * One attribution for both sides: the booker named on the invoice, frozen
       * at posting, so reassigning a route never moves last month's figures and
       * a customer on one booker's round who was sold to by another counts for
       * the one who made the sale. A receipt pays the customer's oldest open
       * credit first and counts for that sale's booker, whoever recorded it; the
       * matching is worked out in `recovery/booker-recovery.ts`, the same one the
       * dashboard reads, and arrives here as a list of (booker, amount).
       *
       * FULL OUTER JOIN because either side can exist alone: a booker can have
       * old credit come back in a period they sold nothing, and money a counter
       * sale or an opening balance was owed belongs to no booker. That money and
       * the counter sales share the "No order booker" row, so the totals still
       * match the shop's own figures — the one thing that would make this report
       * useless if it failed. The join keys stand a fixed id in for "nobody" so
       * that the two sides of "nobody" meet.
       */
      const recovered = [...(await recoveryByBooker(range))];
      const recoveryRows =
        recovered.length > 0
          ? Prisma.sql`VALUES ${Prisma.join(
              recovered.map(([personId, amount]) => Prisma.sql`(${personId}::uuid, ${amount}::numeric)`),
            )}`
          : Prisma.sql`SELECT NULL::uuid, 0::numeric WHERE FALSE`;
      const nobody = Prisma.sql`'00000000-0000-0000-0000-000000000000'::uuid`;

      const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
        WITH sales AS (
          SELECT
            i."orderBookerId"           AS "personId",
            COUNT(*)::int               AS "invoices",
            SUM(i.total)                AS "sales",
            SUM(i."paidAmount")         AS "collected",
            SUM(i."creditAmount")       AS "credit"
          FROM "Invoice" i
          WHERE ${and(saleConditions)}
          GROUP BY 1
        ),
        recovery ("personId", "recovered") AS (${recoveryRows})
        SELECT
          -- A counter sale has no booker, and saying so is more useful than
          -- dropping the row and leaving the total short.
          COALESCE(u.name, 'No order booker')          AS "booker",
          COALESCE(s."invoices", 0)                    AS "invoices",
          COALESCE(s."sales", 0)::text                 AS "sales",
          COALESCE(s."collected", 0)::text             AS "collected",
          COALESCE(s."credit", 0)::text                AS "credit",
          COALESCE(r."recovered", 0)::text             AS "recovered",
          (COALESCE(s."credit", 0) - COALESCE(r."recovered", 0))::text AS "netCredit"
        FROM sales s
        FULL OUTER JOIN recovery r ON COALESCE(r."personId", ${nobody}) = COALESCE(s."personId", ${nobody})
        LEFT JOIN "User" u ON u.id = COALESCE(s."personId", r."personId")
        WHERE ${
          query.search ? Prisma.sql`u.name ILIKE ${`%${query.search}%`}` : Prisma.sql`TRUE`
        }
        ORDER BY COALESCE(s."sales", 0) DESC, COALESCE(r."recovered", 0) DESC, 1 ASC
        LIMIT ${query.limit}
      `;

      return { columns, rows };
    },
  },

  'stock-current': {
    title: 'Current stock',
    description: 'Quantity on hand for every product, with the value it represents at cost.',
    filters: ['search', 'category'],
    build: async (query, _context) => {
      const columns: ReportColumn[] = [
        { key: 'product', header: 'Product', format: 'text' },
        { key: 'sku', header: 'SKU', format: 'text' },
        { key: 'category', header: 'Category', format: 'text' },
        { key: 'unit', header: 'Unit', format: 'text' },
        { key: 'currentStock', header: 'On hand', format: 'quantity', total: true },
        { key: 'purchasePrice', header: 'Cost', format: 'money' },
        { key: 'stockValue', header: 'Stock value', format: 'money', total: true },
      ];

      const conditions: Prisma.Sql[] = [Prisma.sql`p.active = true`];
      if (query.categoryId !== 'all') conditions.push(Prisma.sql`p."categoryId" = ${query.categoryId}::uuid`);
      if (query.search) {
        const term = `%${query.search}%`;
        conditions.push(Prisma.sql`(p.name ILIKE ${term} OR p.sku ILIKE ${term})`);
      }

      const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
        SELECT
          p.name                 AS "product",
          p.sku                  AS "sku",
          cat.name               AS "category",
          u.name                 AS "unit",
          p."currentStock"::text AS "currentStock",
          p."purchasePrice"::text AS "purchasePrice",
          (p."currentStock" * p."purchasePrice")::text AS "stockValue"
        FROM "Product" p
        JOIN "Category" cat ON cat.id = p."categoryId"
        JOIN "Unit" u ON u.id = p."baseUnitId"
        WHERE ${and(conditions)}
        ORDER BY p.name ASC
        LIMIT ${query.limit}
      `;

      return { columns, rows };
    },
  },

  'stock-low': {
    title: 'Low stock',
    description: 'Products at or below their threshold — their own minimum, or the business fallback.',
    filters: ['search', 'category'],
    build: async (query, context) => {
      const columns: ReportColumn[] = [
        { key: 'product', header: 'Product', format: 'text' },
        { key: 'sku', header: 'SKU', format: 'text' },
        { key: 'category', header: 'Category', format: 'text' },
        { key: 'currentStock', header: 'On hand', format: 'quantity' },
        { key: 'threshold', header: 'Threshold', format: 'quantity' },
        { key: 'shortfall', header: 'Shortfall', format: 'quantity', total: true },
        { key: 'status', header: 'Status', format: 'text' },
      ];

      const threshold = Prisma.sql`CASE WHEN p."minimumStock" > 0 THEN p."minimumStock" ELSE ${context.lowStockThreshold}::numeric END`;
      const conditions: Prisma.Sql[] = [Prisma.sql`p.active = true`, Prisma.sql`p."currentStock" <= ${threshold}`];
      if (query.categoryId !== 'all') conditions.push(Prisma.sql`p."categoryId" = ${query.categoryId}::uuid`);
      if (query.search) {
        const term = `%${query.search}%`;
        conditions.push(Prisma.sql`(p.name ILIKE ${term} OR p.sku ILIKE ${term})`);
      }

      const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
        SELECT
          p.name                 AS "product",
          p.sku                  AS "sku",
          cat.name               AS "category",
          p."currentStock"::text AS "currentStock",
          (${threshold})::text   AS "threshold",
          GREATEST(${threshold} - p."currentStock", 0)::text AS "shortfall",
          CASE WHEN p."currentStock" <= 0 THEN 'Out of stock' ELSE 'Low stock' END AS "status"
        FROM "Product" p
        JOIN "Category" cat ON cat.id = p."categoryId"
        WHERE ${and(conditions)}
        ORDER BY p."currentStock" ASC, p.name ASC
        LIMIT ${query.limit}
      `;

      return { columns, rows };
    },
  },

  'stock-movement': {
    title: 'Stock movement',
    description: 'Every recorded inventory change, with the balance it left behind.',
    filters: ['dateRange', 'search', 'product', 'category'],
    ordered: true,
    build: async (query, _context, range) => {
      const columns: ReportColumn[] = [
        { key: 'recordedAt', header: 'Recorded', format: 'datetime' },
        { key: 'product', header: 'Product', format: 'text' },
        { key: 'sku', header: 'SKU', format: 'text' },
        { key: 'movement', header: 'Movement', format: 'text' },
        { key: 'inQuantity', header: 'In', format: 'quantity', total: true },
        { key: 'outQuantity', header: 'Out', format: 'quantity', total: true },
        { key: 'resultingStock', header: 'Balance', format: 'quantity' },
        { key: 'reference', header: 'Reference', format: 'text' },
        { key: 'recordedBy', header: 'Recorded by', format: 'text' },
      ];

      const conditions = dateConditions(Prisma.sql`t."createdAt"`, range);
      if (query.productId !== 'all') conditions.push(Prisma.sql`t."productId" = ${query.productId}::uuid`);
      if (query.categoryId !== 'all') conditions.push(Prisma.sql`p."categoryId" = ${query.categoryId}::uuid`);
      if (query.search) {
        const term = `%${query.search}%`;
        conditions.push(Prisma.sql`(p.name ILIKE ${term} OR p.sku ILIKE ${term})`);
      }

      const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
        SELECT
          t."createdAt"           AS "recordedAt",
          p.name                  AS "product",
          p.sku                   AS "sku",
          t."movementType"::text  AS "movement",
          CASE WHEN t.direction = 'IN'  THEN t.quantity ELSE 0 END::text AS "inQuantity",
          CASE WHEN t.direction = 'OUT' THEN t.quantity ELSE 0 END::text AS "outQuantity",
          t."resultingStock"::text AS "resultingStock",
          COALESCE(t.notes, t."referenceType") AS "reference",
          u.name                  AS "recordedBy"
        FROM "StockTransaction" t
        JOIN "Product" p ON p.id = t."productId"
        JOIN "User" u ON u.id = t."createdById"
        WHERE ${and(conditions)}
        ORDER BY t."createdAt" DESC, t.id DESC
        LIMIT ${query.limit}
      `;

      return { columns, rows };
    },
  },

  /**
   * Every delivery of stock: what came in, from whom, and what it cost.
   *
   * Built from stock entries, so it cannot disagree with the stock screen —
   * there is one record of goods received, and this is a view of it.
   *
   * Opening stock is not here. It is where the shelf started, not something
   * bought in a period, and listing it would swell every purchases total by
   * the whole opening position.
   *
   * An entry with no cost is listed anyway, with its cost blank. A purchases
   * report that quietly left out stock because nobody priced it would understate
   * what came in — better to show the gap than to hide it.
   */
  purchases: {
    title: 'Purchases',
    description:
      'Every delivery of stock in the period, who it was bought from and what it cost. Rows marked Estimated were recorded before costs were kept: their cost is the product’s price at the time, not what was paid.',
    filters: ['dateRange', 'search', 'supplier', 'product', 'category'],
    build: async (query, _context, range) => {
      const columns: ReportColumn[] = [
        { key: 'date', header: 'Date', format: 'date' },
        { key: 'product', header: 'Product', format: 'text' },
        { key: 'supplier', header: 'Supplier', format: 'text' },
        { key: 'quantity', header: 'Quantity', format: 'quantity' },
        { key: 'unit', header: 'Unit', format: 'text' },
        { key: 'unitCost', header: 'Cost per unit', format: 'money' },
        { key: 'total', header: 'Total cost', format: 'money', total: true },
        { key: 'basis', header: 'Cost basis', format: 'text' },
      ];

      const conditions = [Prisma.sql`t."movementType" = 'ENTRY'::"StockMovementType"`, ...dateConditions(Prisma.sql`t."createdAt"`, range)];
      if (query.supplierId !== 'all') conditions.push(Prisma.sql`t."supplierId" = ${query.supplierId}::uuid`);
      if (query.productId !== 'all') conditions.push(Prisma.sql`p.id = ${query.productId}::uuid`);
      if (query.categoryId !== 'all') conditions.push(Prisma.sql`p."categoryId" = ${query.categoryId}::uuid`);
      if (query.search) {
        const term = `%${query.search}%`;
        conditions.push(Prisma.sql`(p.name ILIKE ${term} OR p.sku ILIKE ${term} OR s."companyName" ILIKE ${term})`);
      }

      const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
        SELECT
          t."createdAt"                     AS "date",
          p.name                            AS "product",
          s."companyName"                   AS "supplier",
          -- What was entered, in the unit it was entered in: 50 cartons, not the
          -- 1,200 pieces they came to, which is what the invoice said.
          t."enteredQuantity"::text         AS "quantity",
          t."unitName"                      AS "unit",
          t."unitCost"::text                AS "unitCost",
          t."totalCost"::text               AS "total",
          CASE
            WHEN t."totalCost" IS NULL THEN 'No cost recorded'
            WHEN t."costEstimated"     THEN 'Estimated'
            ELSE 'Recorded'
          END                               AS "basis"
        FROM "StockTransaction" t
        JOIN "Product" p ON p.id = t."productId"
        LEFT JOIN "Supplier" s ON s.id = t."supplierId"
        WHERE ${and(conditions)}
        ORDER BY t."createdAt" DESC, t.id DESC
        LIMIT ${query.limit}
      `;

      return { columns, rows };
    },
  },

  'credit-customers': {
    title: 'Customer outstanding',
    description: 'What each customer owes, summed from their ledger.',
    filters: ['search', 'customer'],
    build: async (query) => {
      const columns: ReportColumn[] = [
        { key: 'customer', header: 'Customer', format: 'text' },
        { key: 'phone', header: 'Phone', format: 'text' },
        { key: 'address', header: 'Address', format: 'text' },
        { key: 'route', header: 'Route', format: 'text' },
        { key: 'creditLimit', header: 'Credit limit', format: 'money' },
        { key: 'balance', header: 'Outstanding', format: 'money', total: true },
        { key: 'lastMovementAt', header: 'Last movement', format: 'datetime' },
      ];

      const conditions: Prisma.Sql[] = [];
      if (query.customerId !== 'all') conditions.push(Prisma.sql`c.id = ${query.customerId}::uuid`);
      // Name, phone or address — the same three fields the Credits screen
      // searches, so one term returns the same rows in both places.
      if (query.search) {
        const term = `%${query.search}%`;
        conditions.push(
          Prisma.sql`(c.name ILIKE ${term}
            OR COALESCE(c.phone, '') ILIKE ${term}
            OR COALESCE(c.address, '') ILIKE ${term})`,
        );
      }
      if (query.areaId !== 'all') {
        conditions.push(
          query.areaId === 'none'
            ? Prisma.sql`c."areaId" IS NULL`
            : Prisma.sql`c."areaId" = ${query.areaId}::uuid`,
        );
      }
      const customerStatus = partyStatusCondition(query.partyStatus, Prisma.sql`c.active`);
      if (customerStatus) conditions.push(customerStatus);

      const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
        SELECT
          c.name                          AS "customer",
          c.phone                         AS "phone",
          c.address                       AS "address",
          a.name                          AS "route",
          c."creditLimit"::text           AS "creditLimit",
          COALESCE(SUM(t.amount), 0)::text AS "balance",
          MAX(t."createdAt")              AS "lastMovementAt"
        FROM "Customer" c
        LEFT JOIN "CustomerTransaction" t ON t."customerId" = c.id
        LEFT JOIN "RecoveryArea" a ON a.id = c."areaId"
        WHERE ${and(conditions)}
        GROUP BY c.id, c.name, c.phone, c.address, a.name, c."creditLimit"
        ${balanceHaving(query.balance, Prisma.sql`COALESCE(SUM(t.amount), 0)`)}
        ORDER BY COALESCE(SUM(t.amount), 0) DESC, c.name ASC
        LIMIT ${query.limit}
      `;

      return { columns, rows };
    },
  },

  'credit-suppliers': {
    title: 'Supplier outstanding',
    description: 'What is owed to each supplier, summed from their ledger.',
    filters: ['search', 'supplier'],
    build: async (query) => {
      const columns: ReportColumn[] = [
        { key: 'supplier', header: 'Supplier', format: 'text' },
        { key: 'contact', header: 'Contact', format: 'text' },
        { key: 'address', header: 'Address', format: 'text' },
        { key: 'balance', header: 'Outstanding', format: 'money', total: true },
        { key: 'lastMovementAt', header: 'Last movement', format: 'datetime' },
      ];

      const conditions: Prisma.Sql[] = [];
      if (query.supplierId !== 'all') conditions.push(Prisma.sql`s.id = ${query.supplierId}::uuid`);
      if (query.search) {
        const term = `%${query.search}%`;
        conditions.push(
          Prisma.sql`(s."companyName" ILIKE ${term}
            OR COALESCE(s."contactPerson", '') ILIKE ${term}
            OR COALESCE(s.address, '') ILIKE ${term})`,
        );
      }
      const supplierStatus = partyStatusCondition(query.partyStatus, Prisma.sql`s.active`);
      if (supplierStatus) conditions.push(supplierStatus);

      const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
        SELECT
          s."companyName"                 AS "supplier",
          s."contactPerson"               AS "contact",
          s.address                       AS "address",
          COALESCE(SUM(t.amount), 0)::text AS "balance",
          MAX(t."createdAt")              AS "lastMovementAt"
        FROM "Supplier" s
        LEFT JOIN "SupplierTransaction" t ON t."supplierId" = s.id
        WHERE ${and(conditions)}
        GROUP BY s.id, s."companyName", s."contactPerson", s.address
        ${balanceHaving(query.balance, Prisma.sql`COALESCE(SUM(t.amount), 0)`)}
        ORDER BY COALESCE(SUM(t.amount), 0) DESC, s."companyName" ASC
        LIMIT ${query.limit}
      `;

      return { columns, rows };
    },
  },

  profit: {
    title: 'Gross profit',
    description:
      'Revenue against cost of goods sold, using the purchase price captured on each invoice line at the time of sale. Goods brought back in the period are taken off. Discounts given on a whole invoice are shown as their own line, so the total matches the profit and loss statement.',
    filters: ['dateRange', 'search', 'product', 'category'],
    build: async (query, _context, range) => {
      const columns: ReportColumn[] = [
        { key: 'product', header: 'Product', format: 'text' },
        { key: 'sku', header: 'SKU', format: 'text' },
        { key: 'quantity', header: 'Quantity sold', format: 'quantity', total: true },
        { key: 'revenue', header: 'Total sales', format: 'money', total: true },
        { key: 'cost', header: 'Cost of goods sold', format: 'money', total: true },
        { key: 'grossProfit', header: 'Gross profit', format: 'money', total: true },
      ];

      const conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];
      if (query.productId !== 'all') conditions.push(Prisma.sql`p.id = ${query.productId}::uuid`);
      if (query.categoryId !== 'all') conditions.push(Prisma.sql`p."categoryId" = ${query.categoryId}::uuid`);
      if (query.search) {
        const term = `%${query.search}%`;
        conditions.push(Prisma.sql`(p.name ILIKE ${term} OR p.sku ILIKE ${term})`);
      }

      // Cost comes from `InvoiceItem.purchasePrice`, snapshotted when the sale
      // was made — not the product's current cost. Using today's cost would
      // rewrite the profit of every historical sale whenever a price changed.
      // The invoice-level discount is deliberately not apportioned across lines:
      // the plan says not to invent accounting rules, and there is no captured
      // basis for splitting it.
      const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
        SELECT
          p.name                     AS "product",
          p.sku                      AS "sku",
          -- Base units, so a carton and a piece of the same product add up.
          -- item.quantity is in whatever unit the line was sold in, so summing
          -- it across a product sold in both adds cartons to pieces.
          SUM(line.quantity)::text              AS "quantity",
          SUM(line.revenue)::text               AS "revenue",
          SUM(line.cost)::text                  AS "cost",
          SUM(line.revenue - line.cost)::text   AS "grossProfit"
        FROM (
          -- Cost stays on item.quantity: purchasePrice is the cost of one SOLD
          -- unit, snapshotted at the time of sale, so the two are already in
          -- step. Pairing it with baseQuantity would multiply the cost of a
          -- carton by the number of pieces in it.
          SELECT item."productId", item."baseQuantity" AS quantity, item."lineTotal" AS revenue,
                 item.quantity * item."purchasePrice" AS cost
          FROM "InvoiceItem" item
          JOIN "Invoice" i ON i.id = item."invoiceId"
          WHERE ${and([POSTED, ...dateConditions(Prisma.sql`i.date`, range)])}
          UNION ALL
          -- What came back, counted on the day it came back.
          SELECT item."productId", -item."baseQuantity", -item."lineTotal", -item.cost
          FROM "SalesReturnItem" item
          JOIN "SalesReturn" r ON r.id = item."returnId"
          WHERE ${returnsIn(range)}
        ) line
        JOIN "Product" p ON p.id = line."productId"
        WHERE ${and(conditions)}
        GROUP BY p.id, p.name, p.sku
        ORDER BY SUM(line.revenue - line.cost) DESC, p.name ASC
        LIMIT ${query.limit}
      `;

      /*
       * Discounts given on a whole invoice, shown as a line of their own.
       *
       * The rows above add up invoice *lines*, which come before any discount
       * taken off the invoice as a whole. The profit and loss statement adds up
       * invoice *totals*, which come after it. Left alone, the two reports gave
       * different gross profit for the same period by exactly the invoice
       * discounts — 10,700 on one shop's books — with nothing on either screen
       * to say why.
       *
       * The gap is not split across products: no basis was recorded for doing so,
       * and a split would move every product's profit by an amount nobody
       * entered. It is shown as what it is, so the total below it is the same
       * figure the statement shows and no product's own row has changed.
       *
       * Worked out as invoice totals less line totals, for the same invoices the
       * rows came from, so it reconciles by construction rather than by trusting
       * that the discount column was filled in.
       *
       * Left out when the report is narrowed to a product, a category or a
       * search: a discount belongs to an invoice, not to one of its products, so
       * there is no honest share of it to put under a subset. And left out when
       * the rows have hit the ceiling, because the totals then cover only the
       * rows shown and a whole-period line would not belong with them.
       */
      const wholeReport = query.productId === 'all' && query.categoryId === 'all' && !query.search;
      if (wholeReport && rows.length + 1 < query.limit) {
        const [{ gap }] = await prisma.$queryRaw<[{ gap: string }]>`
          SELECT (COALESCE(SUM(i.total), 0) - COALESCE(SUM(l."lines"), 0))::text AS "gap"
          FROM "Invoice" i
          LEFT JOIN (
            SELECT "invoiceId", SUM("lineTotal") AS "lines" FROM "InvoiceItem" GROUP BY "invoiceId"
          ) l ON l."invoiceId" = i.id
          WHERE ${and([POSTED, ...dateConditions(Prisma.sql`i.date`, range)])}
        `;

        if (!new Prisma.Decimal(gap).isZero()) {
          rows.push({
            product: 'Invoice discounts (not assigned to a product)',
            sku: null,
            quantity: null,
            revenue: gap,
            cost: '0',
            grossProfit: gap,
          });
        }
      }

      return { columns, rows };
    },
  },

  expenses: {
    title: 'Expenses',
    description: 'Every running cost recorded in the period, newest first, with its heading and reference.',
    filters: ['dateRange', 'search'],
    build: async (query, _context, range) => {
      const columns: ReportColumn[] = [
        { key: 'date', header: 'Date', format: 'date' },
        { key: 'category', header: 'Category', format: 'text' },
        { key: 'amount', header: 'Amount', format: 'money', total: true },
        { key: 'paymentMethod', header: 'Paid by', format: 'text' },
        { key: 'reference', header: 'Reference', format: 'text' },
        { key: 'notes', header: 'Notes', format: 'text' },
      ];

      const rows = await prisma.expense.findMany({
        where: {
          ...(range.start || range.end
            ? { date: { ...(range.start ? { gte: range.start } : {}), ...(range.end ? { lt: range.end } : {}) } }
            : {}),
          ...(query.search
            ? {
                OR: [
                  { reference: { contains: query.search, mode: 'insensitive' } },
                  { notes: { contains: query.search, mode: 'insensitive' } },
                  { category: { name: { contains: query.search, mode: 'insensitive' } } },
                ],
              }
            : {}),
        },
        select: {
          date: true,
          amount: true,
          paymentMethod: true,
          reference: true,
          notes: true,
          category: { select: { name: true } },
        },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        take: query.limit,
      });

      return {
        columns,
        rows: rows.map((row) => ({
          date: row.date.toISOString(),
          category: row.category.name,
          amount: row.amount.toString(),
          paymentMethod: row.paymentMethod,
          reference: row.reference,
          notes: row.notes,
        })),
      };
    },
  },

  /**
   * The day book: every cash movement in the period, with a running balance.
   *
   * Both cash reports delegate to `cash.service` rather than summing anything
   * here. That service is also what the dashboard tile reads, so the sheet and
   * the tile cannot disagree about what is in the drawer — which is the only
   * property that makes either of them worth printing.
   *
   * Opening and closing balances are rows in the grid rather than separate
   * fields, because the export path renders a table: as ordinary rows they land
   * in the PDF and the spreadsheet with no per-report export code at all.
   */
  'cash-book': {
    title: 'Cash book',
    description:
      'Every movement through the till in the period — receipts, supplier payments, expenses and cash counts — with the balance after each one.',
    filters: ['dateRange', 'search'],
    ordered: true,
    build: async (query, _context, range) => {
      const columns: ReportColumn[] = [
        { key: 'date', header: 'Date', format: 'date' },
        { key: 'type', header: 'Type', format: 'text' },
        { key: 'party', header: 'Paid by / to', format: 'text' },
        { key: 'reference', header: 'Reference', format: 'text' },
        { key: 'method', header: 'Method', format: 'text' },
        // Named for what they are rather than "In" and "Out". The same wording
        // reaches the PDF and the spreadsheet, where there is no tooltip to
        // explain a one-word heading.
        { key: 'in', header: 'Cash received', format: 'money', total: true, direction: 'in' },
        { key: 'out', header: 'Cash paid out', format: 'money', total: true, direction: 'out' },
        { key: 'balance', header: 'Balance after', format: 'money' },
      ];

      const book = await cashBook(range);

      const LABELS: Record<string, string> = {
        RECEIPT: 'Receipt',
        SUPPLIER_PAYMENT: 'Supplier payment',
        EXPENSE: 'Expense',
        COUNT_IN: 'Cash count',
        COUNT_OUT: 'Cash count',
        RETURN: 'Cash for a return',
      };

      // Filtering here rather than in SQL: the movement set is one union over
      // five tables with different searchable columns, and the running balance
      // has to be computed over the unfiltered series or every balance after a
      // hidden row would be wrong. So the search narrows what is *shown*, and
      // each row keeps the balance it actually had.
      const term = query.search.trim().toLowerCase();
      const shown = term
        ? book.movements.filter((row) =>
            [row.party, row.reference ?? '', row.method, LABELS[row.kind] ?? row.kind]
              .join(' ')
              .toLowerCase()
              .includes(term),
          )
        : book.movements;

      const rows: Record<string, string | number | null>[] = [
        { date: null, type: 'Opening balance', party: null, reference: null, method: null, in: null, out: null, balance: book.opening },
        ...shown.slice(0, query.limit).map((row) => ({
          date: row.date.toISOString(),
          type: LABELS[row.kind] ?? row.kind,
          party: row.party,
          reference: row.reference,
          method: row.method,
          in: isCashIn(row.kind) ? row.amount : null,
          out: isCashIn(row.kind) ? null : row.amount,
          balance: row.balance,
        })),
        { date: null, type: 'Closing balance', party: null, reference: null, method: null, in: null, out: null, balance: book.closing },
      ];

      return { columns, rows };
    },
  },

  /**
   * One row per day: what the drawer opened with, what moved, what it closed on.
   *
   * The overall view the day book cannot give: a month of trading as thirty
   * lines instead of several hundred. Every day in the period appears, including
   * the quiet ones — a gap in a cash sheet reads as missing data rather than as
   * a day nobody traded, and the balance still has to carry across it.
   */
  'cash-daily': {
    title: 'Daily cash summary',
    description: 'Opening cash, what came in, what went out and the closing balance, for each day of the period.',
    filters: ['dateRange'],
    build: async (query, _context, range) => {
      const columns: ReportColumn[] = [
        { key: 'date', header: 'Date', format: 'date' },
        { key: 'opening', header: 'Opening cash', format: 'money' },
        { key: 'in', header: 'Cash received', format: 'money', total: true, direction: 'in' },
        { key: 'out', header: 'Cash paid out', format: 'money', total: true, direction: 'out' },
        { key: 'closing', header: 'Closing cash', format: 'money' },
      ];

      const summary = await cashSummaryByDay(range);

      // Newest first, matching every other dated report here — but the limit is
      // applied after that sort, so a truncated sheet keeps the most recent days
      // rather than the oldest.
      const rows = [...summary.days]
        .reverse()
        .slice(0, query.limit)
        .map((day) => ({
          date: day.date,
          opening: day.opening,
          in: day.in,
          out: day.out,
          closing: day.closing,
        }));

      return { columns, rows };
    },
  },

  /**
   * The figure an owner actually asks for: what is left after the shop's own
   * costs.
   *
   * The arithmetic is not repeated here — it comes from `getExpenseSummary`,
   * the single derivation of net profit, so this report, the expenses screen
   * and the exported PDF cannot disagree. Laid out as label/amount rows
   * because a profit and loss statement is read down a column, not across one.
   */
  'profit-summary': {
    title: 'Profit and loss',
    description: 'Sales less returns and the cost of goods sold, then less the running costs, for the period.',
    filters: ['dateRange'],
    ordered: true,
    build: async (query) => {
      const columns: ReportColumn[] = [
        { key: 'line', header: 'Line', format: 'text' },
        { key: 'amount', header: 'Amount', format: 'money' },
      ];

      const summary = await getExpenseSummary({ dateFrom: query.dateFrom, dateTo: query.dateTo });

      // Negated as numbers: with more brought back than sold, the cost is already below zero.
      const less = (amount: string) => decimalToString(toDecimal(amount).negated());
      const returned = !toDecimal(summary.returns).isZero();

      const rows: Record<string, string | number | null>[] = [
        { line: 'Sales revenue', amount: summary.sales },
        ...(returned
          ? [
              { line: 'Less returns', amount: less(summary.returns) },
              { line: 'Net sales', amount: summary.revenue },
            ]
          : []),
        { line: 'Cost of goods sold', amount: less(summary.costOfGoodsSold) },
        { line: 'Gross profit', amount: summary.grossProfit },
        ...(toDecimal(summary.returnsLost).isZero() ? [] : [{ line: 'Returned goods lost', amount: less(summary.returnsLost) }]),
        // Each heading is listed so a large total can be traced to its cause
        // without opening a second report.
        ...summary.byCategory.map((entry) => ({
          line: `  ${entry.categoryName}`,
          amount: less(entry.amount),
        })),
        { line: 'Total expenses', amount: less(summary.expenses) },
        { line: 'Net profit', amount: summary.netProfit },
      ];

      return { columns, rows };
    },
  },
};

/** The reports that state what goods cost, or what was made on them. A new one that does belongs here. */
const COST_REPORTS: ReadonlySet<ReportKey> = new Set(['stock-current', 'purchases', 'profit', 'profit-summary']);

export const reportShowsCosts = (key: ReportKey): boolean => COST_REPORTS.has(key);

export async function runReport(key: ReportKey, query: ReportQuery): Promise<ReportResult> {
  const definition = BUILDERS[key];
  if (!definition) throw notFound('That report does not exist.');

  const context = await businessContext();
  const range = resolveRange(query, context.timezone);
  const { columns, rows } = await definition.build(query, context, range);

  const normalised = normaliseRows(columns, rows);

  return {
    key,
    title: definition.title,
    description: definition.description,
    filters: definition.filters,
    ordered: definition.ordered ?? false,
    columns,
    rows: normalised,
    totals: computeTotals(columns, normalised),
    rangeLabel: range.label,
    currency: context.currency,
    timezone: context.timezone,
    generatedAt: new Date(),
    // Surfaced so a document can say so rather than quietly presenting a partial
    // total as a complete one.
    truncated: rows.length >= query.limit,
  };
}

/** The catalogue, for the report picker. */
export function listReports(): { key: ReportKey; title: string; description: string; group: string }[] {
  const groups: Record<ReportKey, string> = {
    'sales-daily': 'Sales',
    'sales-monthly': 'Sales',
    'sales-by-customer': 'Sales',
    'sales-by-product': 'Sales',
    // Its own heading rather than a fourth sales report: this one ranks people,
    // and somebody looking for "how is Imran doing" does not look under Sales.
    'order-booker-performance': 'Team',
    'stock-current': 'Stock',
    'stock-low': 'Stock',
    'stock-movement': 'Stock',
    purchases: 'Stock',
    'credit-customers': 'Credit',
    'credit-suppliers': 'Credit',
    profit: 'Profit',
    expenses: 'Profit',
    'profit-summary': 'Profit',
    'cash-book': 'Cash',
    'cash-daily': 'Cash',
  };

  return (Object.keys(BUILDERS) as ReportKey[]).map((key) => ({
    key,
    title: BUILDERS[key].title,
    description: BUILDERS[key].description,
    group: groups[key],
  }));
}
