import pg from 'pg';

/**
 * Counts the statements the app sends to PostgreSQL while `run` is in flight.
 *
 * Every statement is a network round trip, and on a hosted database the round
 * trips, not the work in them, are what a request's time is made of: a sale that
 * cost five per line spent most of its seconds waiting on the wire. Counting them
 * turns that cost into a number a test can hold steady, where a timing would
 * depend on the machine running it.
 *
 * Counted at the driver, so it sees every query whichever way it was written —
 * Prisma's own, raw SQL, and the BEGIN and COMMIT around a transaction. Only one
 * thing may talk to the database while it runs, or its queries are counted too.
 */
export async function countRoundTrips(run: () => Promise<unknown>): Promise<number> {
  const client = pg.Client.prototype as unknown as { query: (...args: unknown[]) => unknown };
  const send = client.query;
  let trips = 0;
  client.query = function counted(this: unknown, ...args: unknown[]) {
    trips += 1;
    return send.apply(this, args);
  };
  try {
    await run();
  } finally {
    client.query = send;
  }
  return trips;
}
