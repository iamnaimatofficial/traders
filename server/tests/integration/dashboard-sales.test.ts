import type { Express } from 'express';
import request from 'supertest';
import { InvoiceStatus } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { PERMISSIONS } from '../../src/modules/roles/permissions.js';
import { getSalesInsight } from '../../src/modules/dashboard/insights.service.js';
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
 * Sunday 20 September 2026, 3 pm in Karachi (UTC+5, no daylight saving). The 30
 * local days ending today are 22 August to 20 September; the 30 before them are
 * 23 July to 21 August.
 */
const NOW = new Date('2026-09-20T10:00:00.000Z');

suite('dashboard Sales tab', () => {
  let app: Express;
  let adminCookies: string[];
  let customerId: string;
  let riceId: string;
  let teaId: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });
  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    adminCookies = await signIn(app, await createTestUser({ role: 'administrator' }));

    const typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
    customerId = (await prisma.customer.create({ data: { code: customerCodeFixture(), name: 'Ali Traders', typeId } })).id;

    const grains = (await createCategoryRecord({ name: 'Grains' })).id;
    const drinks = (await createCategoryRecord({ name: 'Drinks' })).id;
    riceId = (await createProductRecord(grains, { name: 'Basmati rice 5 kg', purchasePrice: '100' })).id;
    teaId = (await createProductRecord(drinks, { name: 'Tea 950 g', purchasePrice: '50' })).id;
    for (const productId of [riceId, teaId]) {
      await request(app)
        .post('/api/stock/movements')
        .set('Cookie', adminCookies)
        .send({ productId, movementType: 'OPENING', quantity: '500' })
        .expect(201);
    }
  });

  /** Sells, then moves the invoice's date and the moment it was recorded to `at`. */
  const sellAt = async (at: string, items: [string, string, string][], paidAmount: string): Promise<string> => {
    const response = await request(app)
      .post('/api/invoices')
      .set('Cookie', adminCookies)
      .send({
        customerId,
        items: items.map(([productId, quantity, unitPrice]) => ({ productId, quantity, unitPrice })),
        paidAmount,
      })
      .expect(201);
    const id = response.body.data.invoice.id as string;
    await prisma.invoice.update({ where: { id }, data: { date: new Date(at), createdAt: new Date(at) } });
    return id;
  };

  it('sums the period, its average invoice and the share left on credit', async () => {
    await sellAt('2026-09-18T06:00:00.000Z', [[riceId, '2', '500']], '1000');
    await sellAt('2026-09-19T06:00:00.000Z', [[riceId, '2', '1500']], '2000');
    // In the 30 days before, so only the comparison sees it.
    await sellAt('2026-08-10T06:00:00.000Z', [[riceId, '1', '2000']], '2000');

    const { kpis } = await getSalesInsight({ days: 30 }, NOW);

    expect(kpis).toEqual({
      sales: '4000',
      invoices: 2,
      averageInvoice: '2000',
      averageChange: '0.0',
      creditAmount: '1000',
      creditShare: '25.0',
    });
  });

  it('gives twelve local months, this month to date, oldest first', async () => {
    await sellAt('2026-09-18T06:00:00.000Z', [[riceId, '2', '500']], '1000');
    await sellAt('2026-08-10T06:00:00.000Z', [[riceId, '1', '2000']], '2000');

    const { months } = await getSalesInsight({ days: 30 }, NOW);

    expect(months).toHaveLength(12);
    expect(months[0]).toEqual({ month: '2025-10', sales: '0', grossProfit: '0' });
    // Gross profit is the line totals less what each line cost: 2000 − 1 × 100.
    expect(months[10]).toEqual({ month: '2026-08', sales: '2000', grossProfit: '1900' });
    expect(months[11]).toEqual({ month: '2026-09', sales: '1000', grossProfit: '800' });
  });

  it('ranks categories by sales, each with its margin', async () => {
    await sellAt('2026-09-18T06:00:00.000Z', [[riceId, '2', '500'], [teaId, '4', '100']], '1400');

    const { categories } = await getSalesInsight({ days: 30 }, NOW);

    expect(categories.map(({ name, sales, grossProfit, margin }) => ({ name, sales, grossProfit, margin }))).toEqual([
      { name: 'Grains', sales: '1000', grossProfit: '800', margin: '80.0' },
      { name: 'Drinks', sales: '400', grossProfit: '200', margin: '50.0' },
    ]);
  });

  it('keeps a late-night sale on its own local day, hour and month', async () => {
    // 18:30 UTC is 11:30 pm on Friday 18 September in Karachi.
    await sellAt('2026-09-18T18:30:00.000Z', [[riceId, '1', '700']], '700');
    // 19:30 UTC on 31 August is 12:30 am on Tuesday 1 September: September's, not August's.
    await sellAt('2026-08-31T19:30:00.000Z', [[riceId, '1', '300']], '300');

    const insight = await getSalesInsight({ days: 30 }, NOW);

    expect(insight.hours.cells).toEqual([
      { weekday: 1, hour: 0, sales: '300', invoices: 1 },
      { weekday: 4, hour: 23, sales: '700', invoices: 1 },
    ]);
    // The map widens past 8 am to 7 pm to take in both.
    expect(insight.hours).toMatchObject({ from: 0, to: 23 });
    expect(insight.months[10]).toMatchObject({ month: '2026-08', sales: '0' });
    expect(insight.months[11]).toMatchObject({ month: '2026-09', sales: '1000' });
  });

  it('counts a cancelled invoice nowhere', async () => {
    const cancelled = await sellAt('2026-09-18T06:00:00.000Z', [[riceId, '1', '900']], '900');
    await prisma.invoice.update({ where: { id: cancelled }, data: { status: InvoiceStatus.CANCELLED } });

    const insight = await getSalesInsight({ days: 30 }, NOW);

    expect(insight.kpis).toMatchObject({ sales: '0', invoices: 0, averageInvoice: null });
    expect(insight.categories).toEqual([]);
    expect(insight.hours.cells).toEqual([]);
    expect(insight.months.every((month) => month.sales === '0')).toBe(true);
  });

  it('gives zeros and nulls for an empty period', async () => {
    const insight = await getSalesInsight({ days: 7 }, NOW);

    expect(insight.kpis).toEqual({
      sales: '0',
      invoices: 0,
      averageInvoice: null,
      averageChange: null,
      creditAmount: '0',
      creditShare: null,
    });
    expect(insight.categories).toEqual([]);
    expect(insight.hours).toEqual({ from: 8, to: 19, cells: [] });
    expect(insight.months).toHaveLength(12);
  });

  it('answers over HTTP only to someone who may view the dashboard', async () => {
    await request(app).get('/api/dashboard/sales').expect(401);

    const answer = await request(app).get('/api/dashboard/sales?days=7').set('Cookie', adminCookies).expect(200);
    expect(answer.body.data.days).toBe(7);
    await request(app).get('/api/dashboard/sales?days=12').set('Cookie', adminCookies).expect(422);

    const role = await prisma.role.create({
      data: { slug: 'credits-only', name: 'credits-only', permissions: { create: [{ permission: PERMISSIONS.CREDITS_VIEW }] } },
      select: { id: true },
    });
    const cookies = await signIn(app, await createTestUser({ roleId: role.id }));
    await request(app).get('/api/dashboard/sales').set('Cookie', cookies).expect(403);
  });
});
