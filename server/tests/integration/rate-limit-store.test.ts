import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { PostgresRateLimitStore } from '../../src/middleware/rate-limit-store.js';
import { SKIP_REASON, databaseAvailable, migrateTestDatabase } from '../helpers/database.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/**
 * The rate limiters count in the database rather than in process memory.
 *
 * In memory the count is exact for one process and quietly wrong for more: a
 * limit of ten failed sign-ins becomes ten *per instance*, and an attacker who
 * spreads attempts across instances gets as many tries as there are instances.
 * These cases prove the counter is shared, which is the only property that
 * makes the limit mean anything on a platform that scales.
 */
suite('PostgresRateLimitStore', () => {
  const windowMs = 60_000;

  const makeStore = (namespace: string) => {
    const store = new PostgresRateLimitStore(namespace);
    // `init` is what express-rate-limit calls to hand the store its window.
    store.init({ windowMs } as Parameters<PostgresRateLimitStore['init']>[0]);
    return store;
  };

  beforeAll(() => {
    migrateTestDatabase();
  });

  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await prisma.rateLimit.deleteMany();
  });

  it('agrees with the application about what time it is', async () => {
    /*
     * The limiter asks the database to judge its own windows — `expiresAt <=
     * NOW()` — so the two clocks have to mean the same thing.
     *
     * Timestamps cross the driver without a zone, and Postgres resolves a
     * zoneless literal using the session's TimeZone. On a host set to anything
     * but UTC that silently shifts every date written from Node, while reading
     * it back shifts it home again — so a round trip looks perfect and only a
     * comparison against the database's clock is wrong. This is the assertion
     * that catches it: it failed by seven hours before the connection was
     * pinned to UTC.
     */
    const [row] = await prisma.$queryRaw<{ now: Date }[]>`SELECT NOW() AS now`;
    expect(Math.abs((row?.now.getTime() ?? 0) - Date.now())).toBeLessThan(60_000);
  });

  it('counts up across separate store objects, the way separate instances do', async () => {
    // Two objects stand in for two processes: they share nothing but the table.
    const first = makeStore('auth');
    const second = makeStore('auth');

    expect((await first.increment('1.2.3.4')).totalHits).toBe(1);
    expect((await second.increment('1.2.3.4')).totalHits).toBe(2);
    expect((await first.increment('1.2.3.4')).totalHits).toBe(3);
  });

  it('keeps each limiter’s count to itself', async () => {
    // The sign-in limiter and the whole-API limiter both see the same address
    // and must not spend each other's allowance.
    const auth = makeStore('auth');
    const api = makeStore('api');

    await auth.increment('1.2.3.4');
    await auth.increment('1.2.3.4');

    expect((await api.increment('1.2.3.4')).totalHits).toBe(1);
  });

  it('restarts the count once the window has passed', async () => {
    const store = makeStore('auth');
    await store.increment('1.2.3.4');
    await store.increment('1.2.3.4');

    // Reaching into the row rather than waiting out a real window: what is
    // being tested is that an expired row restarts at one instead of carrying
    // yesterday's total forward.
    await prisma.rateLimit.update({
      where: { key: 'auth:1.2.3.4' },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const after = await store.increment('1.2.3.4');
    expect(after.totalHits).toBe(1);
    // A fresh window, not the expired one carried forward.
    expect(after.resetTime?.getTime() ?? 0).toBeGreaterThan(Date.now());
  });

  it('refunds a hit, which is how a successful sign-in is not counted', async () => {
    const store = makeStore('auth');
    await store.increment('1.2.3.4');
    await store.increment('1.2.3.4');

    await store.decrement('1.2.3.4');

    expect((await store.increment('1.2.3.4')).totalHits).toBe(2);
  });

  it('clears one client without touching another', async () => {
    const store = makeStore('auth');
    await store.increment('1.2.3.4');
    await store.increment('5.6.7.8');

    await store.resetKey('1.2.3.4');

    expect((await store.increment('1.2.3.4')).totalHits).toBe(1);
    expect((await store.increment('5.6.7.8')).totalHits).toBe(2);
  });

  it('is silent when asked to clear a client it has never seen', async () => {
    await expect(makeStore('auth').resetKey('9.9.9.9')).resolves.toBeUndefined();
  });

  it('clears its own namespace and leaves the other limiter’s counts alone', async () => {
    const auth = makeStore('auth');
    const api = makeStore('api');
    await auth.increment('1.2.3.4');
    await api.increment('1.2.3.4');

    await auth.resetAll();

    expect((await auth.increment('1.2.3.4')).totalHits).toBe(1);
    expect((await api.increment('1.2.3.4')).totalHits).toBe(2);
  });
});
