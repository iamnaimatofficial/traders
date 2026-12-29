import { env } from '../../config/env.js';
import { prisma } from '../../config/prisma.js';

/**
 * What the online shop may suggest, counted from posted sales.
 *
 * Only the order of products leaves here. How many sales stand behind a suggestion is
 * the owner's business, not the customers'.
 */

const DAY = 86_400_000;
const PAIR_DAYS = 180;
const PAIRS_EACH = 6;
const RISING_DAYS = 30;
const RISING_COUNT = 20;
/** Fewer sales than this is chance, not a habit. */
const ENOUGH = 3;

const daysAgo = (days: number) => new Date(Date.now() - days * DAY);

/** Products in more sales this month than the month before; 1 is the fastest. */
export async function rising(): Promise<Map<string, number>> {
  const month = daysAgo(RISING_DAYS);
  const rows = await prisma.$queryRaw<{ productId: string }[]>`
    WITH counted AS (
      SELECT i."productId",
             COUNT(DISTINCT v.id) FILTER (WHERE v.date >= ${month}) AS lately,
             COUNT(DISTINCT v.id) FILTER (WHERE v.date < ${month}) AS before
      FROM "InvoiceItem" i
      JOIN "Invoice" v ON v.id = i."invoiceId" AND v.status = 'POSTED' AND v.date >= ${daysAgo(2 * RISING_DAYS)}
      JOIN "Product" p ON p.id = i."productId" AND p.active AND p."showOnline"
      GROUP BY i."productId"
    )
    SELECT "productId"
    FROM counted
    WHERE lately >= ${ENOUGH} AND lately > before
    ORDER BY lately::numeric / GREATEST(before, 1) DESC, lately DESC, "productId"
    LIMIT ${RISING_COUNT}`;
  return new Map(rows.map(({ productId }, index) => [productId, index + 1]));
}

/**
 * For each product, what else is in the same sales.
 *
 * Sorted by how much more often the other one is bought with this product than it is
 * bought anyway. By the share alone, the best seller would be suggested beside everything.
 */
async function countPairs(): Promise<Map<string, string[]>> {
  const rows = await prisma.$queryRaw<{ productId: string; others: string[] }[]>`
    WITH sold AS (
      SELECT DISTINCT i."productId" AS product, v.id AS sale
      FROM "InvoiceItem" i
      JOIN "Invoice" v ON v.id = i."invoiceId" AND v.status = 'POSTED' AND v.date >= ${daysAgo(PAIR_DAYS)}
      JOIN "Product" p ON p.id = i."productId" AND p.active AND p."showOnline"
    ), one AS (
      SELECT product, COUNT(*)::numeric AS sales FROM sold GROUP BY product
    ), every AS (
      SELECT COUNT(DISTINCT sale)::numeric AS sales FROM sold
    ), pair AS (
      SELECT a.product, b.product AS other, COUNT(*)::numeric AS sales
      FROM sold a
      JOIN sold b ON b.sale = a.sale AND b.product <> a.product
      GROUP BY a.product, b.product
      HAVING COUNT(*) >= ${ENOUGH}
    ), ranked AS (
      SELECT pair.product, pair.other,
             ROW_NUMBER() OVER (
               PARTITION BY pair.product
               ORDER BY pair.sales / this.sales - that.sales / every.sales DESC, pair.sales DESC, pair.other
             ) AS place
      FROM pair
      JOIN one this ON this.product = pair.product
      JOIN one that ON that.product = pair.other
      CROSS JOIN every
      WHERE pair.sales / this.sales > that.sales / every.sales
    )
    SELECT product AS "productId", ARRAY_AGG(other ORDER BY place) AS others
    FROM ranked
    WHERE place <= ${PAIRS_EACH}
    GROUP BY product`;
  return new Map(rows.map(({ productId, others }) => [productId, others]));
}

const KEEP = 3_600_000;
let kept: { at: number; pairs: Promise<Map<string, string[]>> } | null = null;

/** Counted once an hour: half a year of sales is a lot to read, and the shop asks every 30 seconds. */
export function goesWith(): Promise<Map<string, string[]>> {
  if (env.isTest) return countPairs();
  if (!kept || Date.now() - kept.at > KEEP) {
    const pairs = countPairs();
    const mine = { at: Date.now(), pairs };
    kept = mine;
    // A count that failed is not kept, so the next question tries again.
    pairs.catch(() => {
      if (kept === mine) kept = null;
    });
  }
  return kept.pairs;
}
