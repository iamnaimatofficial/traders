import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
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
 * What goods cost, and what is made on them, is the office's business. The
 * server leaves it out of everything it sends to someone without `costs.view`,
 * so it is not on their phone to be found, whatever the screen shows.
 */

/** Every key in a response, however deep, so a figure cannot hide one level down. */
function keysOf(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((entry) => keysOf(entry, found));
  else if (value !== null && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      found.add(key);
      keysOf(entry, found);
    }
  }
  return found;
}

const COST_KEYS = [
  'purchasePrice',
  'stockValue',
  'unitCost',
  'totalCost',
  'costPrice',
  'previousCostPrice',
  'cost',
  'costOfGoodsSold',
  'grossProfit',
  'netProfit',
  'grossProfitChange',
  'grossMargin',
  'netMargin',
  'margin',
  'profitTrend',
  'valueAtCost',
];

function costKeysIn(body: unknown): string[] {
  const keys = keysOf(body);
  return COST_KEYS.filter((key) => keys.has(key));
}

suite('cost prices and profit', () => {
  let app: Express;
  let adminCookies: string[];
  let staffCookies: string[];
  let bookerCookies: string[];
  let riceId: string;
  let supplierId: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });

  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    adminCookies = await signIn(app, await createTestUser({ name: 'Owner', role: 'administrator' }));
    staffCookies = await signIn(app, await createTestUser({ name: 'Cashier', role: 'staff' }));
    bookerCookies = await signIn(app, await createTestUser({ name: 'Imran Yousaf', role: 'order-booker' }));

    const typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
    const customerId = (
      await prisma.customer.create({ data: { code: customerCodeFixture(), name: 'Ali General Store', typeId } })
    ).id;
    const categoryId = (await createCategoryRecord({ name: 'Grains' })).id;
    riceId = (
      await createProductRecord(categoryId, {
        name: 'Basmati Rice 5kg',
        currentStock: '100',
        purchasePrice: '100',
        sellingPrice: '150',
      })
    ).id;
    // Never sold and long on the shelf, so the Stock tab has a slow mover to put a value on.
    const slow = await createProductRecord(categoryId, { name: 'Brown Rice 1kg', currentStock: '40' });
    await prisma.product.update({ where: { id: slow.id }, data: { createdAt: new Date(Date.now() - 400 * 86_400_000) } });
    supplierId = (await prisma.supplier.create({ data: { companyName: 'Punjab Mills' } })).id;

    // One purchase and one sale, so every cost and profit figure has something in it.
    await as(adminCookies)
      .post('/api/stock/movements')
      .send({ productId: riceId, movementType: 'ENTRY', quantity: '10', unitCost: '110', supplierId })
      .expect(201);
    await as(adminCookies)
      .post('/api/invoices')
      .send({ customerId, items: [{ productId: riceId, quantity: '2', unitPrice: '150' }] })
      .expect(201);
  });

  /** A supertest agent already carrying one person's session. */
  function as(cookies: string[]) {
    return request.agent(app).set('Cookie', cookies);
  }

  const read = async (cookies: string[], path: string) =>
    (await as(cookies).get(`/api${path}`).expect(200)).body.data;

  /** Every read an order booker can make that used to carry a cost or a profit. */
  const BOOKER_READS = [
    '/products',
    '/products/stats',
    '/stock/movements',
    '/dashboard/summary',
    '/dashboard/charts',
    '/dashboard/sales',
    '/dashboard/money',
    '/dashboard/stock',
    '/dashboard/customers',
  ];

  describe('an order booker', () => {
    it.each(BOOKER_READS)('is sent no cost or profit by %s', async (path) => {
      expect(costKeysIn(await read(bookerCookies, path))).toEqual([]);
    });

    it('is sent no cost by anything else they can open', async () => {
      const invoice = await prisma.invoice.findFirstOrThrow({ select: { id: true, customerId: true } });
      const bodies = await Promise.all(
        [
          '/invoices',
          `/invoices/${invoice.id}`,
          '/invoices/stats',
          '/customers',
          `/customers/${invoice.customerId}`,
          '/payments',
          '/credits/customers',
          `/credits/customers/${invoice.customerId}/ledger`,
          '/stock',
          '/stock/summary',
          `/stock/${riceId}`,
          '/recovery-areas',
          '/bookings',
        ].map((path) => read(bookerCookies, path)),
      );
      expect(costKeysIn(bodies)).toEqual([]);
    });

    it('is sent no cost price with one product', async () => {
      const product = await read(bookerCookies, `/products/${riceId}`);
      expect(costKeysIn(product)).toEqual([]);
      expect(product.sellingPrice).toBe('150');
    });

    it('still gets everything that is not a cost', async () => {
      const [products, stats, movements, stock, sales, summary, charts] = await Promise.all(
        [
          '/products',
          '/products/stats',
          '/stock/movements',
          '/dashboard/stock',
          '/dashboard/sales',
          '/dashboard/summary',
          '/dashboard/charts',
        ].map((path) => read(bookerCookies, path)),
      );

      expect(products[0]).toMatchObject({ sellingPrice: expect.any(String), currentStock: expect.any(String) });
      expect(stats).toMatchObject({ products: 2, retailValue: expect.any(String) });
      expect(movements.length).toBeGreaterThan(0);
      expect(stock.slowMoving.items[0]).toMatchObject({ name: 'Brown Rice 1kg', currentStock: '40' });
      expect(sales.categories[0]).toMatchObject({ name: 'Grains', sales: '300' });
      expect(summary.sales.todayTotal).toBe('300');
      expect(summary.profit.month).toMatchObject({ revenue: '300', expenses: expect.any(String) });
      expect(charts.salesOverview.at(-1)).toMatchObject({ total: '300', invoices: 1 });
      expect(charts.profitSummary).toMatchObject({ revenue: '300', expenses: expect.any(String) });
    });

    it('cannot open a supplier statement, which lists what each delivery cost', async () => {
      await as(bookerCookies).get(`/api/credits/suppliers/${supplierId}/ledger`).expect(403);
      await as(bookerCookies).get(`/api/credits/suppliers/${supplierId}/ledger/export?format=pdf`).expect(403);
    });
  });

  describe.each([
    ['an administrator', () => adminCookies],
    ['staff', () => staffCookies],
  ])('%s', (_who, cookies) => {
    it('still sees cost prices and profit', async () => {
      const [products, stats, movements, summary, stock] = await Promise.all(
        ['/products', '/products/stats', '/stock/movements', '/dashboard/summary', '/dashboard/stock'].map((path) =>
          read(cookies(), path),
        ),
      );

      expect(costKeysIn(products)).toContain('purchasePrice');
      expect(stats.stockValue).toEqual(expect.any(String));
      expect(costKeysIn(movements)).toEqual(expect.arrayContaining(['unitCost', 'totalCost']));
      expect(summary.profit.today.grossProfit).toEqual(expect.any(String));
      expect(stock.valueAtCost).toEqual(expect.any(String));
    });

    it('can open a supplier statement', async () => {
      await as(cookies()).get(`/api/credits/suppliers/${supplierId}/ledger`).expect(200);
    });
  });

  describe('a role given more than an order booker has, but not the costs', () => {
    let cookies: string[];

    beforeEach(async () => {
      const role = await prisma.role.create({
        data: {
          name: 'Supervisor',
          slug: 'supervisor',
          permissions: {
            create: [
              'reports.view',
              'expenses.view',
              'stock.view',
              'stock.record',
              'products.manage',
              'dashboard.view',
            ].map((permission) => ({ permission })),
          },
        },
      });
      cookies = await signIn(app, await createTestUser({ name: 'Supervisor', roleId: role.id }));
    });

    const COST_REPORTS = ['stock-current', 'purchases', 'profit', 'profit-summary'];

    it.each(COST_REPORTS)('cannot run or export the %s report', async (report) => {
      await as(cookies).get(`/api/reports/${report}`).expect(403);
      await as(cookies).get(`/api/reports/${report}/export?format=xlsx`).expect(403);
      await as(staffCookies).get(`/api/reports/${report}`).expect(200);
    });

    it('is not offered those reports, and can still run the others', async () => {
      const keys = (await read(cookies, '/reports')).map((entry: { key: string }) => entry.key);
      expect(keys).toContain('sales-daily');
      for (const report of COST_REPORTS) expect(keys).not.toContain(report);
      await as(cookies).get('/api/reports/sales-daily').expect(200);
    });

    it('sees running costs without the profit left after them', async () => {
      const summary = await read(cookies, '/expenses/summary');
      expect(costKeysIn(summary)).toEqual([]);
      expect(summary).toMatchObject({ revenue: '300', expenses: expect.any(String) });
    });

    it('can add stock at a cost without being told the cost price', async () => {
      const response = await as(cookies)
        .post('/api/stock/movements')
        .send({ productId: riceId, movementType: 'ENTRY', quantity: '1', unitCost: '120' })
        .expect(201);
      expect(keysOf(response.body.data).has('costPrice')).toBe(false);
      expect(keysOf(response.body.data).has('previousCostPrice')).toBe(false);
    });

    it('can edit a product without being sent its cost price, and the cost stays', async () => {
      const response = await as(cookies)
        .patch(`/api/products/${riceId}`)
        .send({ name: 'Basmati Rice 5 kg' })
        .expect(200);
      expect(costKeysIn(response.body.data)).toEqual([]);

      const stored = await prisma.product.findUniqueOrThrow({ where: { id: riceId }, select: { purchasePrice: true } });
      expect(stored.purchasePrice.toString()).not.toBe('0');
    });
  });

  it('is a permission an administrator can give out', async () => {
    const catalogue = await read(adminCookies, '/roles/permissions');
    expect(JSON.stringify(catalogue)).toContain('costs.view');
  });
});
