import { Prisma } from '@prisma/client';
import type { ClientRateLimitInfo, Options, Store } from 'express-rate-limit';
import { prisma } from '../config/prisma.js';
import { logger } from '../config/logger.js';

/**
 * A rate-limit store backed by the database, so the count means the same thing
 * however many instances of the API are running.
 *
 * The default store counts in process memory. That is exact for one process and
 * quietly wrong for more: on a platform that scales horizontally — Vercel,
 * several containers, two PM2 workers — a limit of ten failed sign-ins becomes
 * ten *per instance*, and an attacker who spreads attempts across them gets as
 * many attempts as there are instances. A counter guarding a password has to be
 * somewhere every instance can see it, and they all already look at Postgres.
 *
 * The cost is one round trip per limited request. At a shop's traffic that is
 * not measurable; on a hosted database it is the network latency of a single
 * indexed upsert. Worth it for a control that is otherwise decorative.
 */
export class PostgresRateLimitStore implements Store {
  /** Keeps two limiters from sharing a client's counter. Named to avoid the
   * optional `prefix` the Store interface itself declares. */
  private readonly namespace: string;

  /**
   * Tells express-rate-limit that two instances of this class cannot affect
   * each other's counts — which is true, because each one prefixes its keys
   * with its own namespace.
   *
   * Without it the library's double-count check groups stores by
   * `constructor.name`, decides the auth limiter and the API limiter are the
   * same counter, and reports a misconfiguration on every sign-in — where both
   * legitimately run, one as a global ceiling and one as a stricter limit on
   * credentials.
   *
   * The flag reads like a claim that the counts are process-local, and for this
   * store they are not: that is the entire point of it. What the flag actually
   * governs is whether two *store objects* share a keyspace, and these do not.
   */
  readonly localKeys = true;

  private windowMs = 15 * 60 * 1000;

  /**
   * Rows whose window has passed are reused in place by the next request from
   * the same client, so the table only grows from clients that never return.
   * Those are swept occasionally rather than on a timer — a timer is exactly
   * the kind of background work a serverless runtime does not have.
   */
  private static readonly SWEEP_PROBABILITY = 0.01;

  constructor(namespace: string) {
    this.namespace = namespace;
  }

  init(options: Options): void {
    this.windowMs = options.windowMs;
  }

  private id(key: string): string {
    return `${this.namespace}:${key}`;
  }

  /**
   * One statement, and it has to be one statement.
   *
   * Read-then-write would let two requests that arrive together both read the
   * same count and both write back the same increment, which is precisely the
   * race a limiter exists to lose gracefully. `ON CONFLICT DO UPDATE` makes the
   * read and the write a single atomic operation, and the `CASE` folds window
   * expiry into it: an expired row restarts at one instead of being deleted and
   * re-inserted.
   */
  async increment(key: string): Promise<ClientRateLimitInfo> {
    const expires = new Date(Date.now() + this.windowMs);

    try {
      const rows = await prisma.$queryRaw<{ count: number; expiresAt: Date }[]>`
        INSERT INTO "RateLimit" ("key", "count", "expiresAt")
        VALUES (${this.id(key)}, 1, ${expires})
        ON CONFLICT ("key") DO UPDATE SET
          "count" = CASE
            WHEN "RateLimit"."expiresAt" <= NOW() THEN 1
            ELSE "RateLimit"."count" + 1
          END,
          "expiresAt" = CASE
            WHEN "RateLimit"."expiresAt" <= NOW() THEN EXCLUDED."expiresAt"
            ELSE "RateLimit"."expiresAt"
          END
        RETURNING "count", "expiresAt"
      `;

      void this.sweep();

      const row = rows[0];
      return { totalHits: row?.count ?? 1, resetTime: row?.expiresAt ?? expires };
    } catch (error) {
      // Fail open, deliberately. If the database is unreachable the API cannot
      // serve a request anyway — a sign-in cannot succeed, a sale cannot be
      // posted — so refusing traffic here would turn a database blip into a
      // lockout without protecting anything that is still reachable.
      logger.error({ err: error }, 'Rate limit store unavailable; allowing the request');
      return { totalHits: 1, resetTime: expires };
    }
  }

  /** Used by `skipSuccessfulRequests`, which refunds a hit that turned out to count. */
  async decrement(key: string): Promise<void> {
    try {
      await prisma.$executeRaw`
        UPDATE "RateLimit"
        SET "count" = GREATEST("count" - 1, 0)
        WHERE "key" = ${this.id(key)} AND "expiresAt" > NOW()
      `;
    } catch (error) {
      logger.error({ err: error }, 'Rate limit decrement failed');
    }
  }

  async resetKey(key: string): Promise<void> {
    try {
      await prisma.rateLimit.delete({ where: { key: this.id(key) } });
    } catch (error) {
      // Nothing to reset is the ordinary case, not a failure.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') return;
      logger.error({ err: error }, 'Rate limit reset failed');
    }
  }

  async resetAll(): Promise<void> {
    await prisma.rateLimit.deleteMany({ where: { key: { startsWith: `${this.namespace}:` } } });
  }

  /**
   * Clears rows abandoned by clients that never came back.
   *
   * An hour past expiry rather than at expiry, so a row still inside a window
   * that a clock skew disagrees about is never pulled out from under a limiter
   * that is actively using it.
   */
  private async sweep(): Promise<void> {
    if (Math.random() > PostgresRateLimitStore.SWEEP_PROBABILITY) return;
    try {
      await prisma.$executeRaw`
        DELETE FROM "RateLimit" WHERE "expiresAt" < NOW() - INTERVAL '1 hour'
      `;
    } catch (error) {
      logger.warn({ err: error }, 'Rate limit sweep failed');
    }
  }
}
