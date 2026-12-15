import type { PrismaClient } from '@prisma/client';
import { env } from '../../config/env.js';
import type { UsageLimitConfig } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { prisma } from '../../config/prisma.js';
import { AppError } from '../../utils/app-error.js';

/**
 * A monthly ceiling on the requests this application makes to Cloudflare R2.
 *
 * R2 bills by request class once a month's free allowance is used: 1 million Class A
 * (writes and listings) and 10 million Class B (reads) on the free tier — see
 * https://developers.cloudflare.com/r2/pricing/. This keeps the application inside
 * what it is given. Every request is counted, in the database, *before* it is made;
 * once either class reaches its limit, R2 is not used again until the month turns.
 * What that means for a person is decided elsewhere and is simple: uploads are
 * refused with an explanation, and a picture that lives in R2 is not offered, so the
 * screen shows its default image (`offerPicture` below); documents print with the
 * bundled logo. Pictures kept on the local disk are not affected.
 *
 * What is counted, honestly: the requests this server makes — uploads, the existence
 * check before one, the logo read for a document, a migration. It cannot see the
 * requests a browser makes to the public address, which are the bulk of Class B, and
 * Cloudflare's own count is therefore always the higher one. Set the limits a little
 * under the real ones if that matters. Deletes are free to Cloudflare and are not
 * counted, but they are not made either once the limit is reached.
 *
 * The month is the calendar month in UTC. Cloudflare's page says its allowance is
 * monthly but not where the month starts, so this is a stated assumption.
 */

export type RequestClass = 'A' | 'B';

export const LIMIT_REACHED_MESSAGE =
  'Picture storage has used up its request allowance for this month, so no new pictures can be saved until next month. ' +
  'Pictures kept there are shown as the default image until then.';

const UNAVAILABLE_MESSAGE = 'Image storage is not reachable right now. Please try again in a moment.';

export interface UsageSnapshot {
  month: string;
  classA: number;
  classB: number;
  limitA: number;
  limitB: number;
  /** Either class has used its whole allowance. */
  reached: boolean;
}

/** What the R2 store needs of a limiter: permission, asked before each request. */
export interface RequestBudget {
  /** Counts one request of this class, or throws 503 `STORAGE_LIMIT_REACHED`. */
  spend(kind: RequestClass): Promise<void>;
  /** For a request that costs nothing: throws the same way if the limit is already reached, counts nothing. */
  assertOpen(): Promise<void>;
}

export interface UsageLimiter extends RequestBudget {
  snapshot(): Promise<UsageSnapshot>;
  /**
   * Learns whether the limit has been reached, from the database, so `reachedNow` is right.
   * Looks at most every 30 seconds while it is not, and not at all once it is, until the
   * month turns. Never throws: a database that cannot be read leaves what was known.
   */
  refresh(): Promise<void>;
  /** Synchronous, from what is known: cheap enough for every picture in a list. */
  reachedNow(): boolean;
}

export interface LimiterDeps {
  now?: () => Date;
  /** Only to let a test break the database. */
  db?: PrismaClient;
}

/** How long a "not reached" answer is trusted before the database is asked again. */
const RECHECK_MS = 30_000;

export function usageMonth(at: Date): string {
  return `${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function limitReached(): AppError {
  return new AppError(503, 'STORAGE_LIMIT_REACHED', LIMIT_REACHED_MESSAGE);
}

export function isLimitReached(error: unknown): boolean {
  return error instanceof AppError && error.code === 'STORAGE_LIMIT_REACHED';
}

export function createUsageLimiter(policy: UsageLimitConfig, deps: LimiterDeps = {}): UsageLimiter {
  const db = deps.db ?? prisma;
  const now = deps.now ?? (() => new Date());

  // What this process knows. `reachedMonth` is the month it learned the limit was reached in.
  let reachedMonth: string | null = null;
  let checkedAt = Number.NEGATIVE_INFINITY;

  const isReached = (row: { classA: number; classB: number }) => row.classA >= policy.classA || row.classB >= policy.classB;

  return {
    async spend(kind) {
      const month = usageMonth(now());
      const a = kind === 'A' ? 1 : 0;
      const b = 1 - a;
      try {
        // One statement counts the request and decides whether it may be made, so requests
        // that arrive together cannot all see room for one more. The row is only touched
        // while both classes are still below their limits; otherwise nothing comes back.
        const rows = await db.$queryRaw<{ classA: number; classB: number }[]>`
          INSERT INTO "StorageUsage" ("month", "classA", "classB", "updatedAt")
          VALUES (${month}, ${a}, ${b}, now())
          ON CONFLICT ("month") DO UPDATE
            SET "classA" = "StorageUsage"."classA" + ${a},
                "classB" = "StorageUsage"."classB" + ${b},
                "updatedAt" = now()
            WHERE "StorageUsage"."classA" < ${policy.classA} AND "StorageUsage"."classB" < ${policy.classB}
          RETURNING "classA", "classB"
        `;
        const row = rows[0];
        if (!row) {
          reachedMonth = month;
          throw limitReached();
        }
        // The request that used the last of the allowance is allowed, and from here on the
        // screens already know.
        if (isReached(row)) reachedMonth = month;
      } catch (error) {
        if (error instanceof AppError) throw error;
        // Not being able to count means not knowing the limit is respected: do not make the request.
        logger.error({ err: error }, 'Could not record the R2 request count');
        throw new AppError(503, 'STORAGE_UNAVAILABLE', UNAVAILABLE_MESSAGE);
      }
    },

    async assertOpen() {
      const month = usageMonth(now());
      if (reachedMonth === month) throw limitReached();
      try {
        const row = await db.storageUsage.findUnique({ where: { month } });
        if (row && isReached(row)) {
          reachedMonth = month;
          throw limitReached();
        }
      } catch (error) {
        if (error instanceof AppError) throw error;
        logger.error({ err: error }, 'Could not read the R2 request count');
        throw new AppError(503, 'STORAGE_UNAVAILABLE', UNAVAILABLE_MESSAGE);
      }
    },

    async snapshot() {
      const month = usageMonth(now());
      const row = await db.storageUsage.findUnique({ where: { month } });
      const used = { classA: row?.classA ?? 0, classB: row?.classB ?? 0 };
      return { month, ...used, limitA: policy.classA, limitB: policy.classB, reached: isReached(used) };
    },

    async refresh() {
      const at = now();
      const month = usageMonth(at);
      if (reachedMonth === month) return;
      if (at.getTime() - checkedAt < RECHECK_MS) return;
      checkedAt = at.getTime();
      try {
        const row = await db.storageUsage.findUnique({ where: { month } });
        if (row && isReached(row)) reachedMonth = month;
      } catch (error) {
        logger.warn({ err: error }, 'Could not read the R2 request count');
      }
    },

    reachedNow() {
      return reachedMonth === usageMonth(now());
    },
  };
}

/** The limiter an R2 configuration asks for: none when R2 is not configured or the limit is switched off. */
export function usageLimiterFor(config: { usage: UsageLimitConfig } | undefined): UsageLimiter | null {
  if (!config || !config.usage.enabled) return null;
  return createUsageLimiter(config.usage);
}

let shared: UsageLimiter | null | undefined;

/** The process's one limiter, or null when there is none to apply. */
export function r2Usage(): UsageLimiter | null {
  if (shared === undefined) shared = usageLimiterFor(env.R2);
  return shared;
}

/**
 * The address a screen may be given for a stored picture.
 *
 * A picture in R2 has an absolute address; one on the local disk is a path of this
 * API, which costs R2 nothing. While the month's limit is reached, the first kind is
 * withheld — the screen then shows its default image, and the browser makes no
 * request to R2 for it. Everything else is returned as it was.
 */
export function offerPicture(url: string | null): string | null {
  if (!url) return url;
  if (!r2Usage()?.reachedNow()) return url;
  return /^https?:\/\//i.test(url) ? null : url;
}
