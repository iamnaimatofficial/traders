import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { refreshRecoveryCache } from '../../src/modules/recovery/status-cache.js';
import { getRecoveryStatuses } from '../../src/modules/recovery/status.store.js';
import {
  createBusinessRecord,
  createTestUser,
  databaseAvailable,
  migrateTestDatabase,
  resetDatabase,
} from '../helpers/database.js';
import { createCustomerTypeRecord } from '../helpers/master-data.js';

/**
 * The performance budget, for 5,000 customers over 200,000 ledger rows: the Credits
 * list filtered to LATE answers in under 300 ms with the status cache filled, the
 * median of 5 timed runs after one warm-up. Reading every ledger live, and the full
 * cache rebuild built on it, are background work with no budget; their times are
 * printed so they can be recorded.
 *
 * Slow to seed, so it runs only when asked: `RECOVERY_BENCHMARK=1 npm test -- recovery-benchmark`.
 *
 * Each customer gets 40 entries three days apart, 20 Jun to 15 Oct: three invoices of
 * 500–5,000, then a payment of 0–16,500. Payments match invoices on average, so the balances wander
 * and each customer's last settled point falls somewhere along their history.
 */
const CUSTOMERS = 5_000;
const ROWS = 200_000;
const BUDGET_MS = 300;

async function medianMs(run: () => Promise<unknown>, times = 5): Promise<number> {
  await run();
  const samples: number[] = [];
  for (let i = 0; i < times; i++) {
    const started = performance.now();
    await run();
    samples.push(performance.now() - started);
  }
  return samples.sort((a, b) => a - b)[Math.floor(times / 2)]!;
}

describe.runIf(process.env.RECOVERY_BENCHMARK === '1' && databaseAvailable)('recovery status benchmark', () => {
  beforeAll(async () => {
    migrateTestDatabase();
    await resetDatabase();
    await createBusinessRecord();
    const actorId = (await createTestUser({ role: 'administrator' })).id;
    const typeId = (await createCustomerTypeRecord()).id;

    await prisma.$executeRaw`
      INSERT INTO "Customer" (id, code, name, "typeId", "updatedAt")
      SELECT gen_random_uuid(), 'B-' || lpad(n::text, 5, '0'), 'Customer ' || n, ${typeId}::uuid, now()
      FROM generate_series(0, ${CUSTOMERS - 1}) AS n
    `;
    await prisma.$executeRaw`
      INSERT INTO "CustomerTransaction" (id, "customerId", type, amount, "createdById", "createdAt")
      SELECT gen_random_uuid(),
             c.id,
             CASE WHEN g % 4 = 3 THEN 'PAYMENT' ELSE 'INVOICE' END::"LedgerEntryType",
             CASE WHEN g % 4 = 3 THEN -round((random() * 16500)::numeric, 2)
                  ELSE round((500 + random() * 4500)::numeric, 2) END,
             ${actorId}::uuid,
             timestamp '2026-06-20 05:00' + (g % 40) * interval '3 days' + random() * interval '8 hours'
      FROM generate_series(0, ${ROWS - 1}) AS g
      JOIN "Customer" c ON c.code = 'B-' || lpad((g / ${ROWS / CUSTOMERS})::text, 5, '0')
    `;
    await prisma.$executeRawUnsafe('ANALYZE "Customer", "CustomerTransaction"');
  }, 300_000);

  afterAll(() => prisma.$disconnect());

  // Five days after the newest entries, so every status occurs.
  const now = new Date('2026-10-20T12:00:00+05:00');

  it('records the live load and the full cache rebuild', async () => {
    const live = await getRecoveryStatuses({ now });
    const liveMs = await medianMs(() => getRecoveryStatuses({ now }));
    const rebuildMs = await medianMs(() => refreshRecoveryCache(now), 3);

    console.log(`getRecoveryStatuses(): ${live.size} owing customers, median ${liveMs.toFixed(1)} ms`);
    console.log(`refreshRecoveryCache(): ${await prisma.customerRecoveryCache.count()} rows, median ${rebuildMs.toFixed(1)} ms`);
    expect(live.size).toBeGreaterThan(0);
  }, 300_000);

  it('answers the Credits list filtered to LATE within the budget', async () => {
    await refreshRecoveryCache(now);
    await prisma.$executeRawUnsafe('ANALYZE "CustomerRecoveryCache"');
    // Roughly what the Credits list (Task 4) runs: one page sorted by days late, and its count.
    const page = () =>
      Promise.all([
        prisma.$queryRaw<unknown[]>`
          SELECT cu.id, cu.code, cu.name, cu.phone, cu."remindersPaused",
                 c.status, c."overdueAmount", c.balance, c."clockDate", c."dueDate", c."daysLate"
          FROM "Customer" cu
          JOIN "CustomerRecoveryCache" c ON c."customerId" = cu.id
          WHERE c.status = 'LATE'
          ORDER BY c."daysLate" DESC, cu.name ASC
          LIMIT 25
        `,
        prisma.$queryRaw<[{ count: number }]>`
          SELECT COUNT(*)::int AS count
          FROM "Customer" cu
          JOIN "CustomerRecoveryCache" c ON c."customerId" = cu.id
          WHERE c.status = 'LATE'
        `,
      ]);

    const [rows, [{ count }]] = await page();
    const ms = await medianMs(page);

    console.log(`Credits list, recovery=late: ${rows.length} of ${count} rows, median ${ms.toFixed(1)} ms`);
    expect(rows.length).toBeGreaterThan(0);
    expect(ms).toBeLessThan(BUDGET_MS);
  }, 120_000);
});
