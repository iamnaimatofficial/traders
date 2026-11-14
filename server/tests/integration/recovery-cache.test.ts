import { LedgerEntryType } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { updateRecoverySettings } from '../../src/modules/recovery/recovery-settings.js';
import { refreshRecoveryCache, refreshRecoveryFor } from '../../src/modules/recovery/status-cache.js';
import { getRecoveryStatuses } from '../../src/modules/recovery/status.store.js';
import {
  SKIP_REASON,
  createBusinessRecord,
  createTestUser,
  databaseAvailable,
  migrateTestDatabase,
  resetDatabase,
} from '../helpers/database.js';
import { createCustomerTypeRecord, customerCodeFixture } from '../helpers/master-data.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/**
 * The recovery status cache: one row per customer who owes, rebuilt from the live
 * statuses. Entries are written at 10:00 Karachi time on the named dates.
 */
const at = (date: string) => new Date(`${date}T12:00:00+05:00`);
const DAY_MS = 86_400_000;

suite('recovery status cache', () => {
  let actorId: string;
  let typeId: string;

  beforeAll(() => migrateTestDatabase());
  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    actorId = (await createTestUser({ role: 'administrator' })).id;
    typeId = (await createCustomerTypeRecord()).id;
  });

  const customer = async (name: string) =>
    (await prisma.customer.create({ data: { name, typeId, code: customerCodeFixture() }, select: { id: true } })).id;

  const entry = async (customerId: string, createdAt: Date | string, type: LedgerEntryType, amount: string) => {
    const when = typeof createdAt === 'string' ? new Date(`${createdAt}T10:00:00+05:00`) : createdAt;
    await prisma.customerTransaction.create({ data: { customerId, type, amount, createdById: actorId, createdAt: when } });
  };

  /** The cache rows in the shape of a live status, for comparing the two. */
  const cached = async () =>
    (await prisma.customerRecoveryCache.findMany({ orderBy: { customerId: 'asc' } })).map((row) => ({
      customerId: row.customerId,
      status: row.status,
      overdueAmount: row.overdueAmount.toFixed(2),
      balance: row.balance.toFixed(2),
      clockDate: row.clockDate.toISOString().slice(0, 10),
      dueDate: row.dueDate.toISOString().slice(0, 10),
      daysLate: row.daysLate,
    }));

  const live = async (now: Date) =>
    [...(await getRecoveryStatuses({ now })).values()]
      .map(({ customerId, status, overdueAmount, balance, clockDate, dueDate, daysLate }) => ({
        customerId,
        status,
        overdueAmount,
        balance,
        clockDate,
        dueDate,
        daysLate,
      }))
      .sort((a, b) => a.customerId.localeCompare(b.customerId));

  it('refreshRecoveryCache fills a row for each customer who owes, matching the live statuses', async () => {
    const late = await customer('Late');
    await entry(late, '2026-10-01', LedgerEntryType.INVOICE, '1000');
    const notDue = await customer('Not due');
    await entry(notDue, '2026-10-18', LedgerEntryType.INVOICE, '500');
    const warning = await customer('Warning');
    await entry(warning, '2026-09-20', LedgerEntryType.INVOICE, '2000');
    await entry(warning, '2026-09-25', LedgerEntryType.PAYMENT, '-300');
    const settled = await customer('Settled');
    await entry(settled, '2026-10-01', LedgerEntryType.INVOICE, '1000');
    await entry(settled, '2026-10-02', LedgerEntryType.PAYMENT, '-1000');
    const advance = await customer('Advance');
    await entry(advance, '2026-10-01', LedgerEntryType.PAYMENT, '-200');
    // A stale row for someone who no longer owes is dropped by a full rebuild.
    await prisma.customerRecoveryCache.create({
      data: {
        customerId: settled,
        status: 'LATE',
        overdueAmount: '1',
        balance: '1',
        clockDate: new Date('2026-09-01T00:00:00Z'),
        dueDate: new Date('2026-09-08T00:00:00Z'),
        daysLate: 3,
        refreshedAt: new Date(),
      },
    });

    const now = at('2026-10-20');
    expect(await refreshRecoveryCache(now)).toBe(3);

    const rows = await cached();
    expect(rows).toEqual(await live(now));
    expect(Object.fromEntries(rows.map((row) => [row.customerId, row.status]))).toEqual({
      [late]: 'LATE',
      [notDue]: 'NOT_DUE',
      [warning]: 'WARNING',
    });
    const refreshedAt = await prisma.customerRecoveryCache.findMany({ select: { refreshedAt: true } });
    expect(refreshedAt.every((row) => row.refreshedAt.getTime() === now.getTime())).toBe(true);
  });

  it('refreshRecoveryFor updates one customer and removes one who has paid in full', async () => {
    const buying = await customer('Buying');
    await entry(buying, '2026-10-01', LedgerEntryType.INVOICE, '1000');
    const paying = await customer('Paying');
    await entry(paying, '2026-10-01', LedgerEntryType.INVOICE, '700');
    const untouched = await customer('Untouched');
    await entry(untouched, '2026-10-01', LedgerEntryType.INVOICE, '400');
    await refreshRecoveryCache(at('2026-10-20'));

    await entry(buying, '2026-10-15', LedgerEntryType.INVOICE, '250');
    await entry(paying, '2026-10-16', LedgerEntryType.PAYMENT, '-700');
    // Changed after the rebuild but not asked for: its row must stay as it was.
    await entry(untouched, '2026-10-16', LedgerEntryType.PAYMENT, '-400');

    const now = at('2026-10-21');
    await refreshRecoveryFor([buying, paying], now);

    const rows = await prisma.customerRecoveryCache.findMany();
    expect(rows.map((row) => row.customerId).sort()).toEqual([buying, untouched].sort());
    const buyingRow = rows.find((row) => row.customerId === buying)!;
    expect(buyingRow.balance.toFixed(2)).toBe('1250.00');
    expect(buyingRow.overdueAmount.toFixed(2)).toBe('1000.00');
    expect(buyingRow.refreshedAt).toEqual(now);
    expect(rows.find((row) => row.customerId === untouched)!.balance.toFixed(2)).toBe('400.00');
  });

  it('a recovery settings save refreshes the cache', async () => {
    // Ten days old: late under the default 7 agreed days, not yet due under 12.
    const id = await customer('Ten days');
    await entry(id, new Date(Date.now() - 10 * DAY_MS), LedgerEntryType.INVOICE, '1000');
    await refreshRecoveryCache();
    expect((await prisma.customerRecoveryCache.findUniqueOrThrow({ where: { customerId: id } })).status).toBe('LATE');

    await updateRecoverySettings({ agreedDays: 12 }, { name: 'Owner' });

    const row = await prisma.customerRecoveryCache.findUniqueOrThrow({ where: { customerId: id } });
    expect(row.status).toBe('NOT_DUE');
    expect(row.daysLate).toBe(0);
  });
});
