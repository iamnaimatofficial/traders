import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { getStockInsight } from '../../src/modules/dashboard/insights.service.js';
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

/** Sunday 20 September 2026, 3 pm in Karachi. Slow-moving means no sale since 23 July. */
const NOW = new Date('2026-09-20T10:00:00.000Z');

suite('dashboard Stock tab', () => {
  let app: Express;
  let adminCookies: string[];
  let customerId: string;
  let categoryId: string;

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
    categoryId = (await createCategoryRecord({ name: 'Grocery' })).id;
  });

  const product = (name: string, currentStock: string, purchasePrice: string, minimumStock = '1') =>
    createProductRecord(categoryId, { name, currentStock, purchasePrice, minimumStock });

  /** Sells, then moves the invoice to `at`. */
  const sellAt = async (at: string, productId: string, quantity: string, unitPrice: string) => {
    const response = await request(app)
      .post('/api/invoices')
      .set('Cookie', adminCookies)
      .send({ customerId, items: [{ productId, quantity, unitPrice }], paidAmount: String(Number(quantity) * Number(unitPrice)) })
      .expect(201);
    await prisma.invoice.update({
      where: { id: response.body.data.invoice.id },
      data: { date: new Date(at), createdAt: new Date(at) },
    });
  };

  const makeOld = (id: string, createdAt: string) => prisma.product.update({ where: { id }, data: { createdAt: new Date(createdAt) } });

  it('values the shelves at cost and counts products by status', async () => {
    await product('Basmati rice 5 kg', '10', '100', '2');
    await product('Tea 950 g', '4', '50', '5');
    await product('Wheat flour 10 kg', '0', '80');

    const insight = await getStockInsight({ days: 30 }, NOW);

    expect(insight).toMatchObject({ valueAtCost: '1200', activeProducts: 3, inStock: 1, lowStock: 1, outOfStock: 1 });
  });

  it('gives the best sellers days of stock left, and never divides by a zero pace', async () => {
    const rice = await product('Basmati rice 5 kg', '36', '100');
    const tea = await product('Tea 950 g', '33', '50');
    // In stock, never sold: no pace, so it is not a best seller at all.
    await product('Soap bar', '20', '40');
    await sellAt('2026-09-15T06:00:00.000Z', rice.id, '30', '10');
    await sellAt('2026-09-16T06:00:00.000Z', tea.id, '3', '10');

    const { daysLeft } = await getStockInsight({ days: 30 }, NOW);

    expect(daysLeft.map(({ name, currentStock, perDay, daysLeft: left }) => ({ name, currentStock, perDay, left }))).toEqual([
      { name: 'Basmati rice 5 kg', currentStock: '6', perDay: '1', left: 6 },
      { name: 'Tea 950 g', currentStock: '30', perDay: '0.1', left: 300 },
    ]);
  });

  it('lists stock unsold for 60 days by the money tied up, but not stock too new to have sold', async () => {
    const soap = await product('Old soap', '10', '40');
    await makeOld(soap.id, '2026-05-01T06:00:00.000Z');
    const oil = await product('Old oil', '6', '300');
    await makeOld(oil.id, '2026-05-01T06:00:00.000Z');
    await sellAt('2026-06-15T06:00:00.000Z', oil.id, '1', '400');
    const rice = await product('Basmati rice 5 kg', '50', '100');
    await sellAt('2026-09-15T06:00:00.000Z', rice.id, '1', '150');
    const jam = await product('New jam', '5', '90');
    await makeOld(jam.id, '2026-09-01T06:00:00.000Z');

    const { slowMoving } = await getStockInsight({ days: 30 }, NOW);

    expect(slowMoving.totalValue).toBe('1900');
    expect(slowMoving.count).toBe(2);
    expect(slowMoving.items.map(({ name, value, lastSoldAt }) => ({ name, value, lastSoldAt }))).toEqual([
      { name: 'Old oil', value: '1500', lastSoldAt: new Date('2026-06-15T06:00:00.000Z') },
      { name: 'Old soap', value: '400', lastSoldAt: null },
    ]);
  });

  it('answers over HTTP to a dashboard viewer', async () => {
    await request(app).get('/api/dashboard/stock').expect(401);
    await request(app).get('/api/dashboard/stock?days=7').set('Cookie', adminCookies).expect(200);
  });
});
