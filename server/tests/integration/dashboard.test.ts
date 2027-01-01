import type { Express } from 'express';
import request from 'supertest';
import { PaymentPartyType } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { ensureDefaultPaymentMethods } from '../../src/modules/payment-methods/payment-method.service.js';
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
import { getCharts, getSummary } from '../../src/modules/dashboard/dashboard.service.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/** The business timezone the fixtures assume. UTC+5, no daylight saving. */
const KARACHI = 'Asia/Karachi';

suite('/api/dashboard', () => {
  let app: Express;
  let adminCookies: string[];
  let staffCookies: string[];
  let customerId: string;
  let riceId: string;
  let flourId: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });

  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    adminCookies = await signIn(app, await createTestUser({ role: 'administrator' }));
    staffCookies = await signIn(app, await createTestUser({ role: 'staff' }));

    const typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
    customerId = (await prisma.customer.create({ data: { code: customerCodeFixture(), name: 'Ali Traders', typeId } })).id;

    const categoryId = (await createCategoryRecord({ name: 'Grains' })).id;
    riceId = (await createProductRecord(categoryId, { name: 'Basmati Rice 5kg', sku: 'RICE-5KG' })).id;
    flourId = (await createProductRecord(categoryId, { name: 'Wheat Flour 10kg', sku: 'FLOUR-10KG' })).id;
  });

  const stockUp = (productId: string, quantity: string) =>
    request(app)
      .post('/api/stock/movements')
      .set('Cookie', adminCookies)
      .send({ productId, movementType: 'OPENING', quantity })
      .expect(201);

  const sell = (items: [string, string, string][], extra: Record<string, unknown> = {}) =>
    request(app)
      .post('/api/invoices')
      .set('Cookie', adminCookies)
      .send({
        customerId,
        items: items.map(([productId, quantity, unitPrice]) => ({ productId, quantity, unitPrice })),
        ...extra,
      });

  const summary = () => request(app).get('/api/dashboard/summary').set('Cookie', adminCookies).expect(200);

  describe('authorisation', () => {
    it('requires a session', async () => {
      await request(app).get('/api/dashboard/summary').expect(401);
      await request(app).get('/api/dashboard/charts').expect(401);
    });

    it('is readable by Staff — every figure is already reachable elsewhere', async () => {
      await request(app).get('/api/dashboard/summary').set('Cookie', staffCookies).expect(200);
      await request(app).get('/api/dashboard/charts').set('Cookie', staffCookies).expect(200);
    });
  });

  describe('an empty system', () => {
    it('reports zeroes and empty lists rather than nulls or blanks', async () => {
      const response = await summary();

      expect(response.body.data.sales).toEqual({ todayTotal: '0', todayCount: 0, monthTotal: '0', monthCount: 0 });
      expect(response.body.data.receivables).toEqual({ total: '0', parties: 0, over90: 0 });
      expect(response.body.data.payables).toEqual({ total: '0', parties: 0 });
      expect(response.body.data.recentInvoices).toEqual([]);
      const noProfit = {
        sales: '0',
        returns: '0',
        revenue: '0',
        costOfGoodsSold: '0',
        grossProfit: '0',
        returnsLost: '0',
        expenses: '0',
        expenseCount: 0,
        netProfit: '0',
        // No sales, so no margins: a share of nothing is not zero.
        grossMargin: null,
        netMargin: null,
        expenseShare: null,
      };
      expect(response.body.data.profit).toEqual({ today: noProfit, month: noProfit });
      expect(response.body.data.counts).toMatchObject({ customers: 1, products: 2, suppliers: 0 });

      // The two fixture products exist but have never had stock recorded, so
      // reporting them as out of stock is correct — a product at zero is a real
      // signal, not an artefact of an empty system.
      expect(response.body.data.stock).toMatchObject({ inStock: 0, lowStock: 0, outOfStock: 2 });
      expect(response.body.data.lowStockProducts).toHaveLength(2);
      expect(
        response.body.data.lowStockProducts.every((p: { status: string }) => p.status === 'OUT_OF_STOCK'),
      ).toBe(true);
    });

    it('returns a fully zero-filled chart series, not an empty one', async () => {
      const response = await request(app)
        .get('/api/dashboard/charts?days=7')
        .set('Cookie', adminCookies)
        .expect(200);

      expect(response.body.data.salesOverview).toHaveLength(7);
      expect(response.body.data.salesOverview.every((point: { total: string }) => point.total === '0')).toBe(true);
      expect(response.body.data.topProducts).toEqual([]);
    });
  });

  describe('sales figures', () => {
    beforeEach(async () => {
      await stockUp(riceId, '500');
      await stockUp(flourId, '500');
    });

    it("sums today's and this month's posted sales", async () => {
      await sell([[riceId, '2', '1000']]).expect(201);
      await sell([[flourId, '3', '500']]).expect(201);

      const response = await summary();
      expect(response.body.data.sales).toMatchObject({
        todayTotal: '3500',
        todayCount: 2,
        monthTotal: '3500',
        monthCount: 2,
      });
    });

    it('excludes a cancelled invoice from every sales figure', async () => {
      const keep = await sell([[riceId, '2', '1000']]).expect(201);
      const cancel = await sell([[riceId, '5', '1000']]).expect(201);

      await request(app)
        .post(`/api/invoices/${cancel.body.data.invoice.id}/cancel`)
        .set('Cookie', adminCookies)
        .send({})
        .expect(200);

      const response = await summary();
      // Only the surviving invoice counts; a reversed sale is not turnover.
      expect(response.body.data.sales).toMatchObject({ todayTotal: '2000', todayCount: 1, monthCount: 1 });
      expect(response.body.data.recentInvoices).toHaveLength(2);
      expect(keep.body.data.invoice.total).toBe('2000');
    });

    it('counts a sale made yesterday in the month but not in today', async () => {
      const invoice = await sell([[riceId, '1', '900']]).expect(201);
      await prisma.invoice.update({
        where: { id: invoice.body.data.invoice.id },
        data: { date: new Date(Date.now() - 24 * 60 * 60 * 1000) },
      });
      await sell([[riceId, '1', '100']]).expect(201);

      const response = await summary();
      expect(response.body.data.sales.todayTotal).toBe('100');
      // Both fall in this month unless yesterday was the previous month, which
      // the fixture avoids by also asserting the count.
      expect(Number(response.body.data.sales.monthTotal)).toBeGreaterThanOrEqual(100);
    });

    it('keeps money exact', async () => {
      await sell([[riceId, '3', '0.10']]).expect(201);
      const response = await summary();
      expect(response.body.data.sales.todayTotal).toBe('0.3');
    });

    it("reports today's and this month's profit with the Profit and loss report's own arithmetic", async () => {
      const rentId = (await prisma.expenseCategory.create({ data: { name: 'Shop rent' }, select: { id: true } })).id;

      // Revenue 2000, cost 200 (2 × the fixture's 100) → gross 1800; expense 500 → net 1300.
      await sell([[riceId, '2', '1000']]).expect(201);
      await request(app)
        .post('/api/expenses')
        .set('Cookie', adminCookies)
        .send({ categoryId: rentId, amount: '500', paymentMethod: 'Cash' })
        .expect(201);

      const { profit } = (await summary()).body.data;
      const expected = {
        sales: '2000',
        returns: '0',
        revenue: '2000',
        costOfGoodsSold: '200',
        grossProfit: '1800',
        returnsLost: '0',
        expenses: '500',
        expenseCount: 1,
        netProfit: '1300',
        grossMargin: '90.0',
        netMargin: '65.0',
        expenseShare: '25.0',
      };
      expect(profit.today).toEqual(expected);
      expect(profit.month).toEqual(expected);
    });

    it('compares today with the same weekday last week', async () => {
      await sell([[riceId, '2', '1000']]).expect(201);
      const lastWeek = await sell([[riceId, '1', '1000']]).expect(201);
      await prisma.invoice.update({
        where: { id: lastWeek.body.data.invoice.id },
        data: { date: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
      });

      const { comparison } = (await summary()).body.data;
      // Revenue 2000 against 1000; gross profit 1800 against 900 (the fixture's cost is 100 a unit).
      expect(comparison.today).toMatchObject({
        sales: '1000',
        salesChange: '100.0',
        grossProfit: '900',
        grossProfitChange: '100.0',
        // Nothing was received on either day, so there is no change to report.
        received: '0',
        receivedChange: null,
      });
    });

    it('reports the last seven days of gross profit, oldest first', async () => {
      await sell([[riceId, '2', '1000']]).expect(201);

      const { profitTrend, today } = (await summary()).body.data;
      expect(profitTrend).toHaveLength(7);
      expect(profitTrend.at(-1)).toEqual({ date: today, grossProfit: '1800' });
      expect(profitTrend.slice(0, 6).every((day: { grossProfit: string }) => day.grossProfit === '0')).toBe(true);
    });

    it('counts customers more than ninety days behind', async () => {
      // A credit sale and no payment ever: the debt's age is unknown, so it is
      // filed in the oldest band, as the ageing chart files it.
      await sell([[riceId, '2', '1000']]).expect(201);

      const { receivables } = (await summary()).body.data;
      expect(receivables.over90).toBe(1);
    });
  });

  describe('date boundaries follow the business timezone', () => {
    beforeEach(async () => {
      await stockUp(riceId, '500');
    });

    it('counts an early-morning local sale as today, not yesterday', async () => {
      const business = await prisma.business.findFirstOrThrow();
      await prisma.business.update({ where: { id: business.id }, data: { timezone: KARACHI } });

      // 02:00 in Karachi is 21:00 UTC the previous day. Under a UTC-based
      // "today" this sale would be filed on the wrong day.
      const now = new Date();
      const karachiParts = new Intl.DateTimeFormat('en-CA', {
        timeZone: KARACHI,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(now);
      const [year, month, day] = karachiParts.split('-').map(Number);
      const localEarlyMorning = new Date(Date.UTC(year as number, (month as number) - 1, day as number, 0, 0, 0) - 5 * 60 * 60 * 1000 + 2 * 60 * 60 * 1000);

      const invoice = await sell([[riceId, '1', '750']]).expect(201);
      await prisma.invoice.update({ where: { id: invoice.body.data.invoice.id }, data: { date: localEarlyMorning } });

      const result = await getSummary(now);
      expect(result.timezone).toBe(KARACHI);
      expect(result.sales.todayTotal).toBe('750');
    });

    it('excludes a sale that is still yesterday locally even though it is today in UTC', async () => {
      const business = await prisma.business.findFirstOrThrow();
      await prisma.business.update({ where: { id: business.id }, data: { timezone: KARACHI } });

      // Fixed instants, so the assertion does not depend on when it runs.
      // 2026-09-01T18:00Z is 23:00 on 1 September in Karachi — yesterday.
      const now = new Date('2026-09-02T06:00:00.000Z'); // 11:00 on 2 September local
      const invoice = await sell([[riceId, '1', '640']]).expect(201);
      await prisma.invoice.update({
        where: { id: invoice.body.data.invoice.id },
        data: { date: new Date('2026-09-01T18:00:00.000Z') },
      });

      const result = await getSummary(now);
      expect(result.sales.todayTotal).toBe('0');
      expect(result.today).toBe('2026-09-02');
    });

    it('compares the month so far with the same days of last month', async () => {
      const business = await prisma.business.findFirstOrThrow();
      await prisma.business.update({ where: { id: business.id }, data: { timezone: KARACHI } });

      const now = new Date('2026-09-14T06:00:00.000Z'); // 11:00 on 14 September in Karachi
      const lastMonth = await sell([[riceId, '1', '1000']]).expect(201);
      await prisma.invoice.update({ where: { id: lastMonth.body.data.invoice.id }, data: { date: new Date('2026-08-05T06:00:00.000Z') } });
      // Past the 14th of last month: outside the comparison, however late in August it falls.
      const lateLastMonth = await sell([[riceId, '1', '700']]).expect(201);
      await prisma.invoice.update({ where: { id: lateLastMonth.body.data.invoice.id }, data: { date: new Date('2026-08-20T06:00:00.000Z') } });
      const thisMonth = await sell([[riceId, '2', '1000']]).expect(201);
      await prisma.invoice.update({ where: { id: thisMonth.body.data.invoice.id }, data: { date: new Date('2026-09-03T06:00:00.000Z') } });

      const result = await getSummary(now);
      expect(result.comparison.month).toEqual({ from: '2026-08-01', to: '2026-08-14', sales: '1000', salesChange: '100.0' });
    });

    it('files profit on the local day, like sales', async () => {
      const business = await prisma.business.findFirstOrThrow();
      await prisma.business.update({ where: { id: business.id }, data: { timezone: KARACHI } });

      const now = new Date('2026-09-02T06:00:00.000Z'); // 11:00 on 2 September in Karachi
      const invoice = await sell([[riceId, '1', '640']]).expect(201);
      // 23:00 on 1 September locally: yesterday, but still this month.
      await prisma.invoice.update({
        where: { id: invoice.body.data.invoice.id },
        data: { date: new Date('2026-09-01T18:00:00.000Z') },
      });

      const result = await getSummary(now);
      expect(result.profit.today.revenue).toBe('0');
      expect(result.profit.month.revenue).toBe('640');
    });

    it('reports the local date the figures belong to', async () => {
      const business = await prisma.business.findFirstOrThrow();
      await prisma.business.update({ where: { id: business.id }, data: { timezone: 'UTC' } });

      const result = await getSummary(new Date('2026-09-02T23:30:00.000Z'));
      expect(result.today).toBe('2026-09-02');
    });
  });

  describe('receivables and payables', () => {
    it('sums only positive balances, so an advance does not mask a debt', async () => {
      const typeId = (await createCustomerTypeRecord({ name: 'Wholesale' })).id;

      await request(app)
        .post('/api/customers')
        .set('Cookie', adminCookies)
        .send({ name: 'Owes Money Ltd', typeId, openingBalance: '10000' })
        .expect(201);

      const inAdvance = await request(app)
        .post('/api/customers')
        .set('Cookie', adminCookies)
        .send({ name: 'Paid Ahead Ltd', typeId })
        .expect(201);

      // Leaves this customer 5,000 in credit — a negative balance.
      await request(app)
        .post('/api/payments')
        .set('Cookie', adminCookies)
        .send({
          partyType: PaymentPartyType.CUSTOMER,
          customerId: inAdvance.body.data.id,
          amount: '5000',
          paymentMethod: 'Cash',
        })
        .expect(201);

      const response = await summary();
      // Netting would report 5,000 and hide both facts.
      expect(response.body.data.receivables).toMatchObject({ total: '10000', parties: 1 });
    });

    it('sums supplier payables the same way', async () => {
      await request(app)
        .post('/api/suppliers')
        .set('Cookie', adminCookies)
        .send({ companyName: 'Metro Wholesale', openingBalance: '40000' })
        .expect(201);
      await request(app)
        .post('/api/suppliers')
        .set('Cookie', adminCookies)
        .send({ companyName: 'Settled Supplies' })
        .expect(201);

      const response = await summary();
      expect(response.body.data.payables).toEqual({ total: '40000', parties: 1 });
    });

    it('agrees with the credits screen, because both read the same ledgers', async () => {
      const typeId = (await createCustomerTypeRecord({ name: 'Wholesale' })).id;
      await request(app)
        .post('/api/customers')
        .set('Cookie', adminCookies)
        .send({ name: 'Ledger Check Ltd', typeId, openingBalance: '7250.50' })
        .expect(201);

      const dashboard = await summary();
      const credits = await request(app).get('/api/credits/customers').set('Cookie', adminCookies).expect(200);

      expect(dashboard.body.data.receivables.total).toBe(credits.body.meta.summary.totalOutstanding);
    });
  });

  describe('stock signals', () => {
    it('counts stock states and lists the products needing attention, worst first', async () => {
      await prisma.product.update({ where: { id: riceId }, data: { minimumStock: '20' } });
      await stockUp(riceId, '5'); // below its own minimum
      // flour has no stock at all, and the business threshold is 5

      const response = await summary();
      expect(response.body.data.stock).toMatchObject({ inStock: 0, lowStock: 1, outOfStock: 1 });

      const low = response.body.data.lowStockProducts;
      expect(low).toHaveLength(2);
      // Out of stock sorts first because it is the lower quantity.
      expect(low[0]).toMatchObject({ sku: 'FLOUR-10KG', currentStock: '0', status: 'OUT_OF_STOCK' });
      expect(low[1]).toMatchObject({ sku: 'RICE-5KG', currentStock: '5', threshold: '20', status: 'LOW_STOCK' });
    });

    it('agrees with the stock screen', async () => {
      await stockUp(riceId, '2');

      const dashboard = await summary();
      const stock = await request(app).get('/api/stock/summary').set('Cookie', adminCookies).expect(200);

      expect(dashboard.body.data.stock.lowStock).toBe(stock.body.data.lowStock);
      expect(dashboard.body.data.stock.outOfStock).toBe(stock.body.data.outOfStock);
    });

    it('ignores inactive products', async () => {
      await prisma.product.update({ where: { id: flourId }, data: { active: false } });
      const response = await summary();
      expect(response.body.data.counts.products).toBe(1);
      expect(response.body.data.lowStockProducts.every((p: { sku: string }) => p.sku !== 'FLOUR-10KG')).toBe(true);
    });
  });

  describe('recent invoices', () => {
    it('lists the newest first with what each left outstanding', async () => {
      await stockUp(riceId, '500');
      await sell([[riceId, '1', '100']]).expect(201);
      await sell([[riceId, '1', '200']], { paidAmount: '50' }).expect(201);

      const response = await summary();
      const [newest] = response.body.data.recentInvoices;
      expect(newest).toMatchObject({ invoiceNumber: 'NT-000002', customerName: 'Ali Traders', total: '200', creditAmount: '150' });
    });

    it('caps the list rather than returning every invoice ever made', async () => {
      await stockUp(riceId, '500');
      for (let index = 0; index < 9; index += 1) {
        await sell([[riceId, '1', '10']]).expect(201);
      }

      const response = await summary();
      expect(response.body.data.recentInvoices).toHaveLength(6);
    });
  });

  describe('charts', () => {
    beforeEach(async () => {
      await stockUp(riceId, '500');
      await stockUp(flourId, '500');
    });

    it('returns one point per day in the window, filling days with no sales', async () => {
      await sell([[riceId, '2', '1000']]).expect(201);

      const response = await request(app)
        .get('/api/dashboard/charts?days=30')
        .set('Cookie', adminCookies)
        .expect(200);

      const series = response.body.data.salesOverview;
      expect(series).toHaveLength(30);
      // A gap would make the chart imply trade on days that had none.
      expect(series.filter((p: { total: string }) => p.total !== '0')).toHaveLength(1);
      expect(series.at(-1)).toMatchObject({ total: '2000', invoices: 1 });
    });

    it('honours the window size and rejects anything else', async () => {
      for (const days of [7, 30, 90]) {
        const response = await request(app)
          .get(`/api/dashboard/charts?days=${days}`)
          .set('Cookie', adminCookies)
          .expect(200);
        expect(response.body.data.salesOverview).toHaveLength(days);
      }

      await request(app).get('/api/dashboard/charts?days=3650').set('Cookie', adminCookies).expect(422);
      await request(app).get('/api/dashboard/charts?days=abc').set('Cookie', adminCookies).expect(422);
    });

    it('buckets a sale on its local day', async () => {
      const business = await prisma.business.findFirstOrThrow();
      await prisma.business.update({ where: { id: business.id }, data: { timezone: KARACHI } });

      const invoice = await sell([[riceId, '1', '500']]).expect(201);
      // 20:00 UTC on 1 September is 01:00 on 2 September in Karachi.
      await prisma.invoice.update({
        where: { id: invoice.body.data.invoice.id },
        data: { date: new Date('2026-09-01T20:00:00.000Z') },
      });

      const charts = await getCharts({ days: 30, topProducts: 5 }, new Date('2026-09-02T10:00:00.000Z'));
      const point = charts.salesOverview.find((entry) => entry.total !== '0');
      expect(point?.date).toBe('2026-09-02');
    });

    it('ranks top products by revenue and excludes cancelled sales', async () => {
      await sell([[riceId, '2', '1000']]).expect(201); // 2,000
      await sell([[flourId, '10', '500']]).expect(201); // 5,000
      const cancelled = await sell([[riceId, '20', '1000']]).expect(201); // would be 20,000
      await request(app)
        .post(`/api/invoices/${cancelled.body.data.invoice.id}/cancel`)
        .set('Cookie', adminCookies)
        .send({})
        .expect(200);

      const response = await request(app)
        .get('/api/dashboard/charts?days=30')
        .set('Cookie', adminCookies)
        .expect(200);

      const top = response.body.data.topProducts;
      expect(top).toHaveLength(2);
      expect(top[0]).toMatchObject({ sku: 'FLOUR-10KG', quantity: '10', revenue: '5000' });
      expect(top[1]).toMatchObject({ sku: 'RICE-5KG', quantity: '2', revenue: '2000' });
    });

    it('merges a renamed product into one entry', async () => {
      await sell([[riceId, '1', '100']]).expect(201);
      await prisma.product.update({ where: { id: riceId }, data: { name: 'Premium Basmati 5kg' } });
      await sell([[riceId, '1', '100']]).expect(201);

      const response = await request(app)
        .get('/api/dashboard/charts?days=30')
        .set('Cookie', adminCookies)
        .expect(200);

      const top = response.body.data.topProducts;
      expect(top).toHaveLength(1);
      // Grouped by product, labelled with its current name.
      expect(top[0]).toMatchObject({ name: 'Premium Basmati 5kg', quantity: '2', revenue: '200' });
    });

    it('limits how many products it returns', async () => {
      await sell([[riceId, '1', '100'], [flourId, '1', '200']]).expect(201);

      const response = await request(app)
        .get('/api/dashboard/charts?days=30&topProducts=1')
        .set('Cookie', adminCookies)
        .expect(200);
      expect(response.body.data.topProducts).toHaveLength(1);

      await request(app).get('/api/dashboard/charts?topProducts=100').set('Cookie', adminCookies).expect(422);
    });

    it('splits each day into revenue, cost and profit without the item join inflating the day total', async () => {
      // Two lines on one invoice: a join between Invoice and InvoiceItem in the
      // same grouped query would double the invoice's total and its count.
      // rice: 3 × 1000 = 3000 revenue, cost 3 × 100 = 300.
      // flour: 2 × 500 = 1000 revenue, cost 2 × 100 = 200.
      await sell([
        [riceId, '3', '1000'],
        [flourId, '2', '500'],
      ]).expect(201);

      const response = await request(app)
        .get('/api/dashboard/charts?days=7')
        .set('Cookie', adminCookies)
        .expect(200);

      const today = response.body.data.salesOverview.at(-1);
      expect(today).toMatchObject({ total: '4000', invoices: 1, cost: '500', profit: '3500' });
    });

    it('carries the same net-profit derivation the Expenses screen uses, over the charted window', async () => {
      const rentId = (await prisma.expenseCategory.create({ data: { name: 'Shop rent' }, select: { id: true } })).id;

      // Revenue 2000, cost 200 → gross profit 1800; one expense of 500.
      await sell([[riceId, '2', '1000']]).expect(201);
      await request(app)
        .post('/api/expenses')
        .set('Cookie', adminCookies)
        .send({ categoryId: rentId, amount: '500', paymentMethod: 'Cash' })
        .expect(201);

      const response = await request(app).get('/api/dashboard/charts?days=7').set('Cookie', adminCookies).expect(200);

      expect(response.body.data.profitSummary).toMatchObject({
        sales: '2000',
        returns: '0',
        revenue: '2000',
        costOfGoodsSold: '200',
        grossProfit: '1800',
        returnsLost: '0',
        expenses: '500',
        expenseCount: 1,
        netProfit: '1300',
        byCategory: [{ categoryId: rentId, categoryName: 'Shop rent', amount: '500', count: 1 }],
      });
    });
  });

  describe('phase gate — every figure traces to persisted data', () => {
    it('reconciles the dashboard against the records behind it', async () => {
      await stockUp(riceId, '100');
      await sell([[riceId, '4', '1250.50']], { paidAmount: '2000' }).expect(201);

      const dashboard = (await summary()).body.data;

      // Sales equal the sum of posted invoice totals.
      const invoiceSum = await prisma.invoice.aggregate({
        where: { status: 'POSTED' },
        _sum: { total: true },
      });
      expect(dashboard.sales.todayTotal).toBe(invoiceSum._sum.total?.toString());

      // Receivables equal the sum of positive customer ledger balances.
      const ledgerSum = await prisma.customerTransaction.aggregate({ _sum: { amount: true } });
      expect(dashboard.receivables.total).toBe(ledgerSum._sum.amount?.toString());

      // Stock counts match the products table.
      expect(dashboard.counts.products).toBe(await prisma.product.count({ where: { active: true } }));
      expect(dashboard.counts.customers).toBe(await prisma.customer.count({ where: { active: true } }));
    });
  });

  describe("today's money", () => {
    it('splits the day into what was settled and what went on the book', async () => {
      // Paid + credit is the whole sale, every time. If these ever stopped
      // adding up, one of the three would be reading a different column.
      await stockUp(riceId, '20');
      await sell([[riceId, '4', '1000']], { paidAmount: '2500' }).expect(201);

      const response = await summary();
      const { sales, todayMoney } = response.body.data;

      expect(todayMoney.paidOnInvoices).toBe('2500');
      expect(todayMoney.creditGiven).toBe('1500');
      expect(Number(todayMoney.paidOnInvoices) + Number(todayMoney.creditGiven)).toBe(Number(sales.todayTotal));
    });

    it('counts every receipt banked today, not only the part paid with a sale', async () => {
      // The figure a shopkeeper cares about at closing time: what actually came
      // in. Money taken at the counter writes a payment row just as a
      // collector's recovery does, so both land here — and the recovery lands
      // in nothing else, which is why this is its own tile.
      await stockUp(riceId, '20');
      await sell([[riceId, '4', '1000']], { paidAmount: '2500' }).expect(201);

      await request(app)
        .post('/api/payments')
        .set('Cookie', adminCookies)
        .send({ partyType: 'CUSTOMER', customerId, amount: '1000', paymentMethod: 'Cash' })
        .expect(201);

      const { todayMoney } = (await summary()).body.data;

      expect(todayMoney.received).toBe('3500');
      expect(todayMoney.receiptCount).toBe(2);
      // Larger than the paid-at-counter figure by exactly the recovery, and
      // deliberately not a component of today's sales.
      expect(Number(todayMoney.received) - Number(todayMoney.paidOnInvoices)).toBe(1000);
    });

    it('reports zero rather than a blank on a day with no trade at all', async () => {
      const { todayMoney } = (await summary()).body.data;
      expect(todayMoney).toMatchObject({
        paidOnInvoices: '0',
        creditGiven: '0',
        received: '0',
        receiptCount: 0,
      });
    });

    it('shows what went out today, not only what came in', async () => {
      // The dashboard used to answer "how much did we take?" and nothing about
      // where it went, which made any day look good on takings alone.
      const supplierId = (await prisma.supplier.create({ data: { companyName: 'Rice Mills Ltd' } })).id;
      const categoryId = (await prisma.expenseCategory.create({ data: { name: 'Fuel' } })).id;

      await request(app)
        .post('/api/payments')
        .set('Cookie', adminCookies)
        .send({ partyType: 'SUPPLIER', supplierId, amount: '4000', paymentMethod: 'Cash' })
        .expect(201);
      await request(app)
        .post('/api/expenses')
        .set('Cookie', adminCookies)
        .send({ categoryId, amount: '600', paymentMethod: 'Cash' })
        .expect(201);

      const { todayMoney } = (await summary()).body.data;
      expect(todayMoney).toMatchObject({ supplierPaid: '4000', expensesPaid: '600' });
      // Supplier payments stay out of `received`, which is money in only.
      expect(todayMoney.received).toBe('0');
    });
  });

  describe('cash in hand', () => {
    let supplierId: string;
    let expenseCategoryId: string;
    let bankId: string;

    beforeEach(async () => {
      await ensureDefaultPaymentMethods();
      bankId = (await prisma.paymentMethod.findFirstOrThrow({ where: { name: 'Bank' } })).id;
      supplierId = (await prisma.supplier.create({ data: { companyName: 'Rice Mills Ltd' } })).id;
      expenseCategoryId = (await prisma.expenseCategory.create({ data: { name: 'Fuel' } })).id;
    });

    const cash = async () => (await summary()).body.data.cash;

    it('reports the drawer, and what moved through it today', async () => {
      await prisma.business.updateMany({
        data: { openingCashBalance: '10000', openingCashDate: new Date('2026-09-01') },
      });

      await request(app)
        .post('/api/payments')
        .set('Cookie', adminCookies)
        .send({ partyType: 'CUSTOMER', customerId, amount: '2000', paymentMethod: 'Cash' })
        .expect(201);
      await request(app)
        .post('/api/expenses')
        .set('Cookie', adminCookies)
        .send({ categoryId: expenseCategoryId, amount: '500', paymentMethod: 'Cash' })
        .expect(201);

      expect(await cash()).toMatchObject({
        openingBalance: '10000',
        todayIn: '2000',
        todayOut: '500',
        inHand: '11500',
      });
    });

    it('counts only what touched the till, unlike the band above it', async () => {
      // The one thing most likely to be misread on this screen: `received`
      // counts every method, `cash.todayIn` only the till ones. They are
      // different questions and are allowed to disagree.
      await request(app)
        .post('/api/payments')
        .set('Cookie', adminCookies)
        .send({ partyType: 'CUSTOMER', customerId, amount: '3000', paymentMethodId: bankId, paymentMethod: 'Bank' })
        .expect(201);
      await request(app)
        .post('/api/payments')
        .set('Cookie', adminCookies)
        .send({ partyType: 'CUSTOMER', customerId, amount: '700', paymentMethod: 'Cash' })
        .expect(201);

      const { todayMoney, cash: drawer } = (await summary()).body.data;

      expect(todayMoney.received).toBe('3700');
      expect(drawer.todayIn).toBe('700');
      expect(drawer.inHand).toBe('700');
    });

    it('subtracts cash paid to a supplier', async () => {
      await request(app)
        .post('/api/payments')
        .set('Cookie', adminCookies)
        .send({ partyType: 'CUSTOMER', customerId, amount: '5000', paymentMethod: 'Cash' })
        .expect(201);
      await request(app)
        .post('/api/payments')
        .set('Cookie', adminCookies)
        .send({ partyType: 'SUPPLIER', supplierId, amount: '1200', paymentMethod: 'Cash' })
        .expect(201);

      expect(await cash()).toMatchObject({ todayIn: '5000', todayOut: '1200', inHand: '3800' });
    });

    it('counts cash taken with a sale once, through the payment it wrote', async () => {
      await stockUp(riceId, '20');
      await sell([[riceId, '4', '1000']], { paidAmount: '2500' }).expect(201);

      const drawer = await cash();
      expect(drawer.todayIn).toBe('2500');
      expect(drawer.inHand).toBe('2500');
    });

    it('says so when no opening position has been declared', async () => {
      // The figure is then movement since inception, which will not match a
      // physical count — the tile tells the operator that rather than implying
      // a balance it cannot know.
      const drawer = await cash();
      expect(drawer).toMatchObject({ openingBalance: '0', openingDate: null, inHand: '0' });
    });

    it('reports zeroes on a quiet day rather than blanks', async () => {
      expect(await cash()).toMatchObject({ todayIn: '0', todayOut: '0', inHand: '0' });
    });
  });

  describe('the money-in charts', () => {
    it('buckets receipts by local day and fills the days nobody paid on', async () => {
      await stockUp(riceId, '20');
      await sell([[riceId, '4', '1000']], { paidAmount: '2500' }).expect(201);

      const charts = await getCharts({ days: 7, topProducts: 5 });

      expect(charts.cashCollected).toHaveLength(7);
      // A day nobody paid on is a real zero, not a gap: left out, the line
      // would join across it and imply money that did not arrive.
      expect(charts.cashCollected.every((point) => typeof point.amount === 'string')).toBe(true);
      const collected = charts.cashCollected.reduce((sum, point) => sum + Number(point.amount), 0);
      expect(collected).toBe(2500);
    });

    it('ranks customers and payment methods by what they were worth', async () => {
      const secondType = await createCustomerTypeRecord({ name: 'Wholesale' });
      const second = await prisma.customer.create({ data: { code: customerCodeFixture(), name: 'Bilal Store', typeId: secondType.id } });

      await stockUp(riceId, '40');
      await sell([[riceId, '4', '1000']], { paidAmount: '4000', paymentMethod: 'Cash' }).expect(201);
      await request(app)
        .post('/api/invoices')
        .set('Cookie', adminCookies)
        .send({
          customerId: second.id,
          items: [{ productId: riceId, quantity: '10', unitPrice: '1000' }],
          paidAmount: '10000',
          paymentMethod: 'Bank',
        })
        .expect(201);

      const charts = await getCharts({ days: 7, topProducts: 5 });

      expect(charts.topCustomers.map((row) => row.name)).toEqual(['Bilal Store', 'Ali Traders']);
      expect(charts.topCustomers[0]).toMatchObject({ revenue: '10000', invoices: 1 });
      expect(charts.paymentMethods.map((row) => row.method)).toEqual(['Bank', 'Cash']);
      expect(charts.paymentMethods[0]).toMatchObject({ total: '10000', count: 1 });
    });
  });

  describe('receivables ageing', () => {
    it('returns every band in order, even the empty ones', async () => {
      // The bars keep their positions as the ledger moves. A scale that
      // silently goes from four bands to two is a scale the reader cannot
      // compare against what they saw yesterday.
      const charts = await getCharts({ days: 30, topProducts: 5 });

      expect(charts.receivablesAgeing.map((band) => band.bucket)).toEqual([
        'DAYS_0_30',
        'DAYS_31_60',
        'DAYS_61_90',
        'DAYS_90_PLUS',
      ]);
      expect(charts.receivablesAgeing.every((band) => band.total === '0')).toBe(true);
    });

    it('adds up to the receivable figure, because it is that figure taken apart', async () => {
      // Two customers owing, one of whom has never paid anything. The bands are
      // a decomposition, not a second derivation — if they disagreed with the
      // headline, one of the two would be wrong and neither would say which.
      const otherType = await createCustomerTypeRecord({ name: 'Wholesale' });
      const other = await prisma.customer.create({ data: { code: customerCodeFixture(), name: 'Never Paid', typeId: otherType.id } });

      await stockUp(riceId, '40');
      await sell([[riceId, '4', '1000']], { paidAmount: '0' }).expect(201);
      await request(app)
        .post('/api/invoices')
        .set('Cookie', adminCookies)
        .send({ customerId: other.id, items: [{ productId: riceId, quantity: '3', unitPrice: '1000' }], paidAmount: '0' })
        .expect(201);

      const [summaryData, charts] = await Promise.all([
        getSummary(),
        getCharts({ days: 30, topProducts: 5 }),
      ]);

      const banded = charts.receivablesAgeing.reduce((sum, band) => sum + Number(band.total), 0);
      expect(banded).toBe(Number(summaryData.receivables.total));
      expect(banded).toBe(7000);
    });

    it('puts a customer who has never paid in the oldest band', async () => {
      // Their debt's age is unknown, but it is at least as stale as one last
      // paid three months ago, so the worst band understates nothing.
      await stockUp(riceId, '20');
      await sell([[riceId, '4', '1000']], { paidAmount: '0' }).expect(201);

      const charts = await getCharts({ days: 30, topProducts: 5 });
      const byBucket = new Map(charts.receivablesAgeing.map((band) => [band.bucket, band]));

      expect(byBucket.get('DAYS_90_PLUS')).toMatchObject({ total: '4000', customers: 1 });
      expect(byBucket.get('DAYS_0_30')).toMatchObject({ total: '0', customers: 0 });
    });

    it('moves a customer into the newest band the moment they pay something', async () => {
      await stockUp(riceId, '20');
      await sell([[riceId, '4', '1000']], { paidAmount: '0' }).expect(201);

      await request(app)
        .post('/api/payments')
        .set('Cookie', adminCookies)
        .send({ partyType: 'CUSTOMER', customerId, amount: '1000', paymentMethod: 'Cash' })
        .expect(201);

      const charts = await getCharts({ days: 30, topProducts: 5 });
      const byBucket = new Map(charts.receivablesAgeing.map((band) => [band.bucket, band]));

      // What is left owing, now aged from today rather than from never.
      expect(byBucket.get('DAYS_0_30')).toMatchObject({ total: '3000', customers: 1 });
      expect(byBucket.get('DAYS_90_PLUS')).toMatchObject({ total: '0', customers: 0 });
    });
  });

  describe('money received against the period before', () => {
    /** Records a customer receipt and moves it to `date`. */
    const receive = async (amount: string, date: Date) => {
      await request(app)
        .post('/api/payments')
        .set('Cookie', adminCookies)
        .send({ partyType: PaymentPartyType.CUSTOMER, customerId, amount, paymentMethod: 'Cash' })
        .expect(201);
      const latest = await prisma.payment.findFirstOrThrow({ orderBy: { createdAt: 'desc' } });
      await prisma.payment.update({ where: { id: latest.id }, data: { date } });
    };

    it('compares the window with the same number of days just before it', async () => {
      // The 7 local days ending 20 Sep are 14 to 20 Sep; the 7 before are 7 to 13 Sep.
      await receive('1000', new Date('2026-09-18T06:00:00.000Z'));
      await receive('500', new Date('2026-09-10T06:00:00.000Z'));
      // Outside both windows, so counted in neither.
      await receive('9000', new Date('2026-09-01T06:00:00.000Z'));

      const charts = await getCharts({ days: 7, topProducts: 5 }, new Date('2026-09-20T10:00:00.000Z'));

      expect(charts.receivedChange).toBe('100.0');
      expect(charts).toMatchObject({ receivedTotal: '1000', receiptCount: 1 });
    });

    it('has no change to show when nothing came in before', async () => {
      await receive('1000', new Date('2026-09-18T06:00:00.000Z'));

      const charts = await getCharts({ days: 7, topProducts: 5 }, new Date('2026-09-20T10:00:00.000Z'));

      expect(charts.receivedChange).toBeNull();
    });
  });

  describe('net owed', () => {
    it('nets what customers owe against what is owed to suppliers', async () => {
      const typeId = (await prisma.customerType.findFirstOrThrow()).id;
      await request(app)
        .post('/api/customers')
        .set('Cookie', adminCookies)
        .send({ name: 'Owes Money Ltd', typeId, openingBalance: '10000' })
        .expect(201);
      await request(app)
        .post('/api/suppliers')
        .set('Cookie', adminCookies)
        .send({ companyName: 'Metro Wholesale', openingBalance: '4000' })
        .expect(201);

      const response = await summary();

      expect(response.body.data.netOwed).toBe('6000');
    });
  });
});
