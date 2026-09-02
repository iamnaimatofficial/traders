import { PrismaClient } from '@prisma/client';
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
 */
export const prisma = new PrismaClient({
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
