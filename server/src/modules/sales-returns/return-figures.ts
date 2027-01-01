import { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { toDecimal } from '../../utils/numeric.js';
import { utcInstant } from '../../utils/sql.js';

/**
 * What returns take off sales and profit.
 *
 * The one place it is worked out, so the dashboard and every report agree. A return counts
 * on the day the goods came back, never on the day they were sold: a month already closed
 * does not change because of something brought back later.
 */

export interface ReturnFigures {
  /** What customers were given back: off sales. */
  amount: Prisma.Decimal;
  /** What those goods cost: off the cost of goods sold, whether or not they can be sold again. */
  cost: Prisma.Decimal;
  /** The part of `cost` that did not go back to stock: a loss of its own. */
  lost: Prisma.Decimal;
}

const ZERO = new Prisma.Decimal(0);
export const NO_RETURNS: ReturnFigures = { amount: ZERO, cost: ZERO, lost: ZERO };

/** Posted returns in a range, for a query that names them `r`. */
export function returnsIn(range: { start?: Date; end?: Date }): Prisma.Sql {
  const conditions: Prisma.Sql[] = [Prisma.sql`r.status = 'POSTED'::"SalesReturnStatus"`];
  if (range.start) conditions.push(Prisma.sql`r.date >= ${utcInstant(range.start)}`);
  if (range.end) conditions.push(Prisma.sql`r.date < ${utcInstant(range.end)}`);
  return Prisma.join(conditions, ' AND ');
}

/** The figures, grouped by whatever `key` is: a day, a product, a category. */
export async function returnFiguresBy(
  key: Prisma.Sql,
  range: { start?: Date; end?: Date },
): Promise<Map<string, ReturnFigures>> {
  const rows = await prisma.$queryRaw<{ key: string; amount: string; cost: string; lost: string }[]>`
    SELECT
      ${key}                       AS "key",
      SUM(item."lineTotal")::text  AS "amount",
      SUM(item.cost)::text         AS "cost",
      COALESCE(SUM(item.cost) FILTER (WHERE NOT item.restocked), 0)::text AS "lost"
    FROM "SalesReturnItem" item
    JOIN "SalesReturn" r ON r.id = item."returnId"
    JOIN "Product" p ON p.id = item."productId"
    WHERE ${returnsIn(range)}
    GROUP BY 1
  `;
  return new Map(
    rows.map((row) => [row.key, { amount: toDecimal(row.amount), cost: toDecimal(row.cost), lost: toDecimal(row.lost) }]),
  );
}

export async function returnFigures(range: { start?: Date; end?: Date }): Promise<ReturnFigures> {
  return (await returnFiguresBy(Prisma.sql`'all'`, range)).get('all') ?? NO_RETURNS;
}

/** The local day a return was made on, as `YYYY-MM-DD`. */
export const returnDay = (timeZone: string): Prisma.Sql =>
  Prisma.sql`to_char((r.date AT TIME ZONE 'UTC' AT TIME ZONE ${timeZone})::date, 'YYYY-MM-DD')`;
