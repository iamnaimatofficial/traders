import type { Express } from 'express';
import request from 'supertest';
import { InvoiceStatus } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { getCustomersInsight } from '../../src/modules/dashboard/insights.service.js';
import {
  SKIP_REASON,
  createBusinessRecord,
  createTestUser,
  databaseAvailable,
  migrateTestDatabase,
  resetDatabase,
  signIn,
  testApp,
} from '../helpers/database.js';
import {
  createCategoryRecord,
  createCustomerTypeRecord,
  createProductRecord,
  customerCodeFixture,
} from '../helpers/master-data.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/**
 * Sunday 20 September 2026, 3 pm in Karachi. The last 30 local days are
 * 22 August to 20 September; the 90 before them, a customer's usual buying,
 * are 24 May to 21 August.
 */
const NOW = new Date('2026-09-20T10:00:00.000Z');

suite('dashboard Customers tab', () => {
  let app: Express;
  let adminCookies: string[];
  let typeId: string;
  let riceId: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });
  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    adminCookies = await signIn(app, await createTestUser({ role: 'administrator' }));
    typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
    const categoryId = (await createCategoryRecord({ name: 'Grocery' })).id;
    riceId = (await createProductRecord(categoryId, { name: 'Basmati rice 5 kg', currentStock: '1000' })).id;
  });

  const customer = async (name: string, extra: { phone?: string; createdAt?: string } = {}) =>
    (
      await prisma.customer.create({
        data: {
          code: customerCodeFixture(),
          name,
          typeId,
          ...(extra.phone ? { phone: extra.phone } : {}),
          ...(extra.createdAt ? { createdAt: new Date(extra.createdAt) } : {}),
        },
        select: { id: true },
      })
    ).id;

  /** One sale worth `total`, moved to `at`. */
  const sellTo = async (customerId: string, at: string, total: string): Promise<string> => {
    const response = await request(app)
      .post('/api/invoices')
      .set('Cookie', adminCookies)
      .send({ customerId, items: [{ productId: riceId, quantity: '1', unitPrice: total }], paidAmount: total })
      .expect(201);
    const id = response.body.data.invoice.id as string;
    await prisma.invoice.update({ where: { id }, data: { date: new Date(at), createdAt: new Date(at) } });
    return id;
  };

  it('counts who bought in the period, and who is new this month', async () => {
    await sellTo(await customer('Akbar Store'), '2026-09-10T06:00:00.000Z', '500');
    await sellTo(await customer('Bilal Mart'), '2026-09-12T06:00:00.000Z', '500');
    await sellTo(await customer('Chaudhry Traders'), '2026-07-01T06:00:00.000Z', '500');
    const fresh = await customer('Danish Kiryana', { createdAt: '2026-09-05T06:00:00.000Z' });
    await sellTo(fresh, '2026-09-10T06:00:00.000Z', '800');
    await customer('Ehsan Store', { createdAt: '2026-09-15T06:00:00.000Z' });

    const insight = await getCustomersInsight({ days: 30 }, NOW);

    expect(insight.boughtInPeriod).toBe(3);
    expect(insight.totalCustomers).toBe(5);
    expect(insight.newThisMonth.count).toBe(2);
    expect(insight.newThisMonth.items.map(({ name, sales }) => ({ name, sales }))).toEqual([
      { name: 'Ehsan Store', sales: '0' },
      { name: 'Danish Kiryana', sales: '800' },
    ]);
  });

  it('finds regulars who stopped: two or more sales in the usual 90 days, none in the last 30', async () => {
    const regular = await customer('Rehman Super Store', { phone: '0300 1234567' });
    await sellTo(regular, '2026-07-10T06:00:00.000Z', '600');
    await sellTo(regular, '2026-08-05T06:00:00.000Z', '300');
    // One sale is not a habit.
    await sellTo(await customer('Once Only'), '2026-07-15T06:00:00.000Z', '900');
    // Still buying.
    const steady = await customer('Steady Buyer');
    await sellTo(steady, '2026-07-01T06:00:00.000Z', '400');
    await sellTo(steady, '2026-07-20T06:00:00.000Z', '400');
    await sellTo(steady, '2026-09-01T06:00:00.000Z', '400');

    const { stoppedBuying } = await getCustomersInsight({ days: 30 }, NOW);

    expect(stoppedBuying.count).toBe(1);
    expect(stoppedBuying.items).toHaveLength(1);
    expect(stoppedBuying.items[0]).toMatchObject({
      name: 'Rehman Super Store',
      area: null,
      phone: '0300 1234567',
      whatsappOptOut: false,
      lastBoughtAt: new Date('2026-08-05T06:00:00.000Z'),
      daysSince: 46,
      usualMonthly: '300',
    });
  });

  it('does not count a cancelled invoice as a purchase', async () => {
    const quiet = await customer('Quiet Buyer');
    await sellTo(quiet, '2026-07-10T06:00:00.000Z', '600');
    await sellTo(quiet, '2026-08-05T06:00:00.000Z', '300');
    const cancelledRecent = await sellTo(quiet, '2026-09-10T06:00:00.000Z', '200');
    const thin = await customer('Thin History');
    await sellTo(thin, '2026-07-10T06:00:00.000Z', '600');
    const cancelledOld = await sellTo(thin, '2026-08-05T06:00:00.000Z', '300');
    await prisma.invoice.updateMany({
      where: { id: { in: [cancelledRecent, cancelledOld] } },
      data: { status: InvoiceStatus.CANCELLED },
    });

    const insight = await getCustomersInsight({ days: 30 }, NOW);

    expect(insight.boughtInPeriod).toBe(0);
    expect(insight.stoppedBuying.items.map((item) => item.name)).toEqual(['Quiet Buyer']);
  });

  it('answers over HTTP to a dashboard viewer', async () => {
    await request(app).get('/api/dashboard/customers').expect(401);
    await request(app).get('/api/dashboard/customers?days=90').set('Cookie', adminCookies).expect(200);
  });
});
