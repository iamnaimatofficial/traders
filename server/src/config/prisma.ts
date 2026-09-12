import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { env } from './env.js';
import { logger } from './logger.js';

/**
 * The single Prisma client for the process.
 *
 * Everything that touches the database goes through this instance so that
 * connection pooling, logging and shutdown are handled in exactly one place.
 * Services receive either this client or a `Prisma.TransactionClient` handed to
 * them by `prisma.$transaction`, which is what makes multi-record financial and
 * stock operations atomic.
 *
 * Prisma 7 connects through a driver adapter rather than reading a URL out of
 * `schema.prisma`. The database is therefore reached by the same `pg` driver the
 * rest of the Node ecosystem uses, and the connection string comes from the
 * validated `env` module instead of being resolved a second time by the engine.
 */
export const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: env.DATABASE_URL,
    /*
     * Every connection runs in UTC, whatever the host is set to.
     *
     * Timestamps cross this driver as text without a zone, and Postgres resolves
     * a zoneless literal using the session's TimeZone. Leave that to the machine
     * and a date written from Node is stored as an instant hours away from the
     * one it represents — while reading it back applies the same shift in
     * reverse, so a round trip looks perfect and only the database's own clock
     * disagrees. That is exactly the comparison the rate limiter makes
     * (`expiresAt <= NOW()`), and on a host set to US Pacific it read a window
     * that closed a second ago as closing seven hours later: counts never reset
     * and a client that tripped the limit stayed locked out.
     *
     * UTC everywhere removes the shift rather than compensating for it, and
     * matches how every date is already stored.
     */
    options: '-c timezone=UTC',
  }),
  log: [
    { level: 'warn', emit: 'event' },
    { level: 'error', emit: 'event' },
    ...(env.LOG_LEVEL === 'trace' ? ([{ level: 'query', emit: 'event' }] as const) : []),
  ],
});

prisma.$on('warn', (event) => logger.warn({ prisma: event }, 'Prisma warning'));
prisma.$on('error', (event) => logger.error({ prisma: event }, 'Prisma error'));

export async function connectDatabase(): Promise<void> {
  await prisma.$connect();
  logger.info('Database connection established');
}

export async function disconnectDatabase(): Promise<void> {
  await prisma.$disconnect();
}

/** Lightweight round-trip used by the health endpoint. */
export async function checkDatabase(): Promise<boolean> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch (error) {
    logger.error({ err: error }, 'Database health check failed');
    return false;
  }
}
