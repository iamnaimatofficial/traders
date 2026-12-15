import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { prisma } from '../../src/config/prisma.js';
import { AppError } from '../../src/utils/app-error.js';
import {
  LIMIT_REACHED_MESSAGE,
  createUsageLimiter,
  usageLimiterFor,
  usageMonth,
} from '../../src/modules/storage/r2-usage.js';
import type { UsageLimiter } from '../../src/modules/storage/r2-usage.js';
import { SKIP_REASON, databaseAvailable, migrateTestDatabase, resetDatabase } from '../helpers/database.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

const POLICY = { enabled: true, classA: 1_000_000, classB: 10_000_000 };

/** A clock the test moves by hand. */
function clock(start: string) {
  let now = new Date(start);
  return {
    now: () => now,
    set: (value: string) => {
      now = new Date(value);
    },
    advance: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
  };
}

async function refused(promise: Promise<unknown>): Promise<AppError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    return error as AppError;
  }
  throw new Error('expected the request to be refused, but it went through');
}

describe('which month a request belongs to', () => {
  it('is the calendar month in UTC, written year-month', () => {
    expect(usageMonth(new Date('2026-12-15T12:00:00Z'))).toBe('2026-12');
    expect(usageMonth(new Date('2026-01-01T00:00:00Z'))).toBe('2026-01');
  });

  it('turns over at midnight UTC, not at the shop’s midnight', () => {
    expect(usageMonth(new Date('2026-12-31T23:59:59.999Z'))).toBe('2026-12');
    expect(usageMonth(new Date('2027-01-01T00:00:00Z'))).toBe('2027-01');
    // 23:30 on 31 December in New York is already January in UTC.
    expect(usageMonth(new Date('2026-12-31T23:30:00-05:00'))).toBe('2027-01');
  });
});

describe('whether there is a limiter at all', () => {
  const config = {
    accountId: 'a',
    accessKeyId: 'k',
    secretAccessKey: 's',
    bucket: 'b',
    publicUrl: 'https://media.example.test',
    endpoint: 'https://a.r2.cloudflarestorage.com',
  };

  it('is none when R2 is not configured', () => {
    expect(usageLimiterFor(undefined)).toBeNull();
  });

  it('is none when the limit is switched off, so nothing is counted or refused', () => {
    expect(usageLimiterFor({ ...config, usage: { ...POLICY, enabled: false } })).toBeNull();
  });

  it('exists when the limit is on', () => {
    expect(usageLimiterFor({ ...config, usage: POLICY })).not.toBeNull();
  });
});

suite('the monthly request counter', () => {
  let when: ReturnType<typeof clock>;
  const limiter = (policy = POLICY, extra: { db?: PrismaClient } = {}): UsageLimiter =>
    createUsageLimiter(policy, { now: when.now, ...extra });

  beforeAll(() => {
    migrateTestDatabase();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetDatabase();
    when = clock('2026-12-15T10:00:00Z');
  });

  it('counts each request in its class, per month', async () => {
    const usage = limiter();
    await usage.spend('A');
    await usage.spend('A');
    await usage.spend('B');

    await expect(usage.snapshot()).resolves.toEqual({
      month: '2026-12',
      classA: 2,
      classB: 1,
      limitA: POLICY.classA,
      limitB: POLICY.classB,
      reached: false,
    });
  });

  it('starts a month that has no row at nothing', async () => {
    await expect(limiter().snapshot()).resolves.toMatchObject({ month: '2026-12', classA: 0, classB: 0, reached: false });
  });

  it('allows exactly the limit, then refuses with a plain 503 and counts nothing more', async () => {
    const usage = limiter({ ...POLICY, classA: 3 });
    await usage.spend('A');
    await usage.spend('A');
    await usage.spend('A');

    const error = await refused(usage.spend('A'));
    expect(error.status).toBe(503);
    expect(error.code).toBe('STORAGE_LIMIT_REACHED');
    expect(error.message).toBe(LIMIT_REACHED_MESSAGE);
    await expect(usage.snapshot()).resolves.toMatchObject({ classA: 3, reached: true });
  });

  it('stops everything once either class is used up, because R2 is simply not used any more', async () => {
    const usage = limiter({ ...POLICY, classA: 2 });
    await usage.spend('A');
    await usage.spend('A');

    // Class B has plenty left, and is refused all the same.
    expect((await refused(usage.spend('B'))).code).toBe('STORAGE_LIMIT_REACHED');
    expect((await refused(usage.assertOpen())).code).toBe('STORAGE_LIMIT_REACHED');
  });

  it('stops everything when the reads run out, too', async () => {
    const usage = limiter({ ...POLICY, classB: 2 });
    await usage.spend('B');
    await usage.spend('B');

    expect((await refused(usage.spend('A'))).code).toBe('STORAGE_LIMIT_REACHED');
    await expect(usage.snapshot()).resolves.toMatchObject({ classA: 0, classB: 2, reached: true });
  });

  it('lets a request through while the budget lasts, and a free one (a delete) while nothing is reached', async () => {
    const usage = limiter({ ...POLICY, classA: 2 });
    await expect(usage.assertOpen()).resolves.toBeUndefined();
    await usage.spend('A');
    await expect(usage.assertOpen()).resolves.toBeUndefined();
  });

  it('cannot be overrun by requests that arrive together', async () => {
    const usage = limiter({ ...POLICY, classA: 20 });
    const results = await Promise.allSettled(Array.from({ length: 60 }, () => usage.spend('A')));

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(20);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(40);
    await expect(usage.snapshot()).resolves.toMatchObject({ classA: 20, reached: true });
  });

  it('is shared by every process that uses the database', async () => {
    const one = limiter({ ...POLICY, classA: 5 });
    const another = limiter({ ...POLICY, classA: 5 });
    await Promise.all([one.spend('A'), another.spend('A'), one.spend('A'), another.spend('A'), one.spend('A')]);

    expect((await refused(another.spend('A'))).code).toBe('STORAGE_LIMIT_REACHED');
  });

  it('starts again from nothing in a new month, and keeps the old month for the record', async () => {
    const usage = limiter({ ...POLICY, classA: 2 });
    await usage.spend('A');
    await usage.spend('A');
    await refused(usage.spend('A'));

    when.set('2027-01-01T00:00:00Z');
    await expect(usage.spend('A')).resolves.toBeUndefined();

    await expect(usage.snapshot()).resolves.toMatchObject({ month: '2027-01', classA: 1, reached: false });
    const december = await prisma.storageUsage.findUnique({ where: { month: '2026-12' } });
    expect(december).toMatchObject({ classA: 2, classB: 0 });
  });

  describe('failing safe', () => {
    it('refuses with STORAGE_UNAVAILABLE, not as a limit, when the count cannot be recorded', async () => {
      const broken = { $queryRaw: vi.fn().mockRejectedValue(new Error('the database went away')) } as unknown as PrismaClient;
      const error = await refused(limiter(POLICY, { db: broken }).spend('A'));

      expect(error.status).toBe(503);
      expect(error.code).toBe('STORAGE_UNAVAILABLE');
    });
  });

  describe('what the screens are told', () => {
    it('is not reached before anything is known, and is reached the moment a spend uses the last request', async () => {
      const usage = limiter({ ...POLICY, classA: 2 });
      expect(usage.reachedNow()).toBe(false);

      await usage.spend('A');
      expect(usage.reachedNow()).toBe(false);
      await usage.spend('A');
      expect(usage.reachedNow()).toBe(true);
    });

    it('learns from the database that another process reached it, when refreshed', async () => {
      const other = limiter({ ...POLICY, classA: 1 });
      await other.spend('A');

      const mine = limiter({ ...POLICY, classA: 1 });
      expect(mine.reachedNow()).toBe(false);
      await mine.refresh();
      expect(mine.reachedNow()).toBe(true);
    });

    it('looks in the database at most every 30 seconds while it is not reached', async () => {
      const usage = limiter();
      const read = vi.spyOn(prisma.storageUsage, 'findUnique');

      await usage.refresh();
      await usage.refresh();
      when.advance(29_000);
      await usage.refresh();
      expect(read).toHaveBeenCalledTimes(1);

      when.advance(2_000);
      await usage.refresh();
      expect(read).toHaveBeenCalledTimes(2);
      read.mockRestore();
    });

    it('stops looking once it is reached, until the month turns', async () => {
      const usage = limiter({ ...POLICY, classA: 1 });
      await usage.spend('A');
      const read = vi.spyOn(prisma.storageUsage, 'findUnique');

      when.advance(10 * 60_000);
      await usage.refresh();
      expect(read).not.toHaveBeenCalled();
      expect(usage.reachedNow()).toBe(true);

      when.set('2027-01-01T00:00:01Z');
      expect(usage.reachedNow()).toBe(false);
      await usage.refresh();
      expect(read).toHaveBeenCalledTimes(1);
      read.mockRestore();
    });

    it('never throws from a refresh, and keeps what it knew when the database cannot be read', async () => {
      const broken = {
        $queryRaw: vi.fn(),
        storageUsage: { findUnique: vi.fn().mockRejectedValue(new Error('the database went away')) },
      } as unknown as PrismaClient;
      const usage = limiter(POLICY, { db: broken });

      await expect(usage.refresh()).resolves.toBeUndefined();
      expect(usage.reachedNow()).toBe(false);
    });
  });
});
