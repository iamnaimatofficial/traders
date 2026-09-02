import { Prisma } from '@prisma/client';

/**
 * SQL fragments shared by the hand-written queries.
 *
 * Aggregations that PostgreSQL should do — running balances, per-day buckets,
 * report totals — are written as raw SQL rather than pulled into Node. That
 * means a few conversions the query builder would otherwise handle have to be
 * made explicit here.
 */

/**
 * A UTC instant, as a value a `timestamp without time zone` column can be
 * compared against.
 *
 * Prisma maps `DateTime` to `timestamp` *without* a zone, holding UTC, but binds
 * a JavaScript `Date` parameter as `timestamptz`. Comparing the two makes
 * PostgreSQL convert one side using the session's `TimeZone` setting — whatever
 * the database server happens to be configured with. The same query then returns
 * different rows on different machines, quietly, off by the session's offset:
 * a report for the closing day of a range loses its last few hours of trade.
 *
 * Converting the instant to its UTC wall clock inside the query takes the
 * session setting out of the comparison entirely.
 */
export function utcInstant(value: Date): Prisma.Sql {
  return Prisma.sql`(${value.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
}
