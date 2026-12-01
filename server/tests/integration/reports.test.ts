import type { Express } from 'express';
import request from 'supertest';
import { headingRow, loadSheet, textAbove } from '../helpers/spreadsheet.js';
import { formatByType } from '../../src/modules/documents/format.js';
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

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/**
 * Reports — Phase 7.
 *
 * The phase gate is that a report agrees with the data behind it for the same
 * filter range, and that an exported document agrees with the report. So these
 * tests rarely assert a hard-coded number: they compare a report against the
 * screen endpoint that owns the same figure, and compare a spreadsheet against
 * the report it was generated from. A shared bug would have to corrupt both
 * derivations identically to pass.
 */

/** UTC+5, no daylight saving — the fixture zone. */
const KARACHI = 'Asia/Karachi';

interface ReportBody {
  key: string;
  title: string;
  columns: { key: string; header: string; format: string; total?: boolean; direction?: 'in' | 'out' }[];
  rows: Record<string, string | number | null>[];
  totals: Record<string, string>;
  ordered?: boolean;
  rangeLabel: string;
  timezone: string;
  truncated: boolean;
}

suite('/api/reports', () => {
  let app: Express;
  let adminCookies: string[];
  let staffCookies: string[];
  let adminId: string;
  let customerId: string;
  let otherCustomerId: string;
  let supplierId: string;
  let riceId: string;
  let flourId: string;
  let categoryId: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });

  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    await prisma.business.updateMany({ data: { timezone: KARACHI, currency: 'PKR', lowStockThreshold: '5' } });

    const admin = await createTestUser({ role: 'administrator' });
    adminId = admin.id;
    adminCookies = await signIn(app, admin);
    staffCookies = await signIn(app, await createTestUser({ role: 'staff' }));

    const typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
    customerId = (await prisma.customer.create({ data: { code: customerCodeFixture(), name: 'Ali Traders', phone: '+92 300 1', typeId } })).id;
    otherCustomerId = (await prisma.customer.create({ data: { code: customerCodeFixture(), name: 'Bilal Stores', typeId } })).id;
    supplierId = (await prisma.supplier.create({ data: { companyName: 'Punjab Mills', contactPerson: 'Usman' } })).id;

    categoryId = (await createCategoryRecord({ name: 'Grains' })).id;
    riceId = (
      await createProductRecord(categoryId, {
        name: 'Basmati Rice 5kg',
        sku: 'RICE-5KG',
        purchasePrice: '2000',
        sellingPrice: '2500',
      })
    ).id;
    flourId = (
      await createProductRecord(categoryId, {
        name: 'Wheat Flour 10kg',
        sku: 'FLOUR-10KG',
        purchasePrice: '800',
        sellingPrice: '1000',
        minimumStock: '10',
      })
    ).id;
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
      })
      .expect(201);

  const report = async (key: string, query = ''): Promise<ReportBody> => {
    const response = await request(app)
      .get(`/api/reports/${key}${query ? `?${query}` : ''}`)
      .set('Cookie', adminCookies)
      .expect(200);
    return response.body.data as ReportBody;
  };

  /**
   * Fetches a generated document.
   *
   * `responseType('blob')` is required: supertest has no parser for a PDF or a
   * spreadsheet and leaves such a body as an empty object, so every assertion
   * about the bytes would silently be checking `{}`.
   */
  const download = (url: string, cookies: string[] = adminCookies) =>
    request(app).get(url).set('Cookie', cookies).responseType('blob');

  /** Sums a numeric column across the returned rows, as a plain number. */
  const columnSum = (body: ReportBody, key: string): number =>
    body.rows.reduce((total, row) => total + Number(row[key] ?? 0), 0);

  describe('the catalogue', () => {
    it('requires a session', async () => {
      await request(app).get('/api/reports').expect(401);
      await request(app).get('/api/reports/sales-daily').expect(401);
    });

    it('is readable by Staff — every report is a view of a screen Staff can open', async () => {
      await request(app).get('/api/reports').set('Cookie', staffCookies).expect(200);
      await request(app).get('/api/reports/stock-current').set('Cookie', staffCookies).expect(200);
    });

    it('lists the fixed set of reports, each with a group and a description', async () => {
      const response = await request(app).get('/api/reports').set('Cookie', adminCookies).expect(200);

      const keys = response.body.data.map((entry: { key: string }) => entry.key);
      expect(keys).toEqual([
        'sales-daily',
        'sales-monthly',
        'sales-by-customer',
        'sales-by-product',
        'order-booker-performance',
        'stock-current',
        'stock-low',
        'stock-movement',
        'purchases',
        'credit-customers',
        'credit-suppliers',
        'profit',
        'expenses',
        'cash-book',
        'cash-daily',
        'profit-summary',
      ]);

      for (const entry of response.body.data) {
        expect(entry.title).toBeTruthy();
        expect(entry.description).toBeTruthy();
        expect(entry.group).toBeTruthy();
      }
    });

    it('rejects a report key that does not exist rather than returning an empty table', async () => {
      const response = await request(app)
        .get('/api/reports/everything-ever')
        .set('Cookie', adminCookies)
        .expect(422);

      expect(response.body.error.details.fieldErrors.report.join(` `)).toMatch(/unknown report/i);
    });

    it('rejects a malformed date instead of silently ignoring the filter', async () => {
      await request(app).get('/api/reports/sales-daily?dateFrom=01-09-2026').set('Cookie', adminCookies).expect(422);
    });

    it('rejects a row limit beyond the ceiling', async () => {
      await request(app).get('/api/reports/sales-daily?limit=50000').set('Cookie', adminCookies).expect(422);
    });
  });

  describe('an empty system', () => {
    it('returns an empty table with its column definitions and zero totals', async () => {
      const body = await report('sales-daily');

      expect(body.rows).toEqual([]);
      expect(body.columns.length).toBeGreaterThan(0);
      expect(body.totals.total).toBe('0');
      expect(body.rangeLabel).toBe('All time');
      expect(body.timezone).toBe(KARACHI);
      expect(body.truncated).toBe(false);
    });
  });

  describe('sales reports', () => {
    beforeEach(async () => {
      await stockUp(riceId, '500');
      await stockUp(flourId, '500');
      await sell([[riceId, '3', '2500']], { paidAmount: '5000' });
      await sell([
        [riceId, '2', '2500'],
        [flourId, '4', '1000'],
      ]);
    });

    it('reconciles daily sales with the invoices behind them', async () => {
      const invoices = await request(app).get('/api/invoices?pageSize=100').set('Cookie', adminCookies).expect(200);
      const expected = invoices.body.data.reduce(
        (total: number, invoice: { total: string }) => total + Number(invoice.total),
        0,
      );

      const body = await report('sales-daily');

      expect(Number(body.totals.total)).toBe(expected);
      expect(Number(body.totals.invoices)).toBe(invoices.body.data.length);
      // Paid and credit must account for the whole total, with nothing missing.
      expect(Number(body.totals.paid) + Number(body.totals.credit)).toBe(expected);
    });

    it('groups by the local day, so a late-evening sale is not pushed to tomorrow', async () => {
      // 2026-06-10T19:30:00Z is 2026-06-11 00:30 in Karachi. Grouped in UTC this
      // sale would land on the 10th and the day's takings would be wrong.
      const late = await sell([[riceId, '1', '2500']]);
      await prisma.invoice.update({
        where: { id: late.body.data.invoice.id },
        data: { date: new Date('2026-06-10T19:30:00Z') },
      });

      const body = await report('sales-daily', 'dateFrom=2026-06-11&dateTo=2026-06-11');

      expect(body.rows).toHaveLength(1);
      expect(body.rows[0]!.date).toBe('2026-06-11');
      expect(Number(body.totals.total)).toBe(2500);

      // And the UTC day it would have been filed under holds nothing.
      const previous = await report('sales-daily', 'dateFrom=2026-06-10&dateTo=2026-06-10');
      expect(previous.rows).toEqual([]);
    });

    it('includes the closing day of a range, not everything up to its midnight', async () => {
      const evening = await sell([[riceId, '1', '2500']]);
      await prisma.invoice.update({
        where: { id: evening.body.data.invoice.id },
        // 18:45 in Karachi on the 15th — inside the day, late in it.
        data: { date: new Date('2026-06-15T13:45:00Z') },
      });

      const body = await report('sales-daily', 'dateFrom=2026-06-01&dateTo=2026-06-15');
      expect(Number(body.totals.total)).toBe(2500);
    });

    it('excludes a cancelled invoice, because the sale did not happen', async () => {
      const before = await report('sales-daily');
      const cancelled = await sell([[riceId, '1', '2500']]);

      await request(app)
        .post(`/api/invoices/${cancelled.body.data.invoice.id}/cancel`)
        .set('Cookie', adminCookies)
        .send({ reason: 'Customer changed their mind' })
        .expect(200);

      const after = await report('sales-daily');
      expect(after.totals.total).toBe(before.totals.total);
    });

    it('reconciles sales by customer with each customer’s own invoices', async () => {
      const body = await report('sales-by-customer');

      expect(body.rows).toHaveLength(1);
      expect(body.rows[0]!.customer).toBe('Ali Traders');

      const invoices = await request(app)
        .get(`/api/invoices?customerId=${customerId}&pageSize=100`)
        .set('Cookie', adminCookies)
        .expect(200);

      const expected = invoices.body.data.reduce(
        (total: number, invoice: { total: string }) => total + Number(invoice.total),
        0,
      );
      expect(Number(body.rows[0]!.total)).toBe(expected);
      expect(Number(body.rows[0]!.invoices)).toBe(invoices.body.data.length);
    });

    it('filters sales by customer to the customer asked for', async () => {
      const body = await report('sales-by-customer', `customerId=${otherCustomerId}`);
      expect(body.rows).toEqual([]);
    });

    it('searches by customer name', async () => {
      expect((await report('sales-by-customer', 'search=Ali')).rows).toHaveLength(1);
      expect((await report('sales-by-customer', 'search=Nobody')).rows).toEqual([]);
    });

    describe('recovery', () => {
      // The fixture above sells 16,500 to Ali: 5,000 paid at the counter and
      // 11,500 left on credit. A recovery is money handed over later against
      // that credit — a standalone receipt, not part of any sale.
      const recover = (amount: string) =>
        request(app)
          .post('/api/payments')
          .set('Cookie', adminCookies)
          .send({ partyType: 'CUSTOMER', customerId, amount, paymentMethod: 'Cash' })
          .expect(201);

      /** Moves the most recent payment to another day, as a collector's round would have. */
      const backdate = async (when: string) => {
        const payment = await prisma.payment.findFirstOrThrow({ orderBy: { createdAt: 'desc' } });
        await prisma.payment.update({ where: { id: payment.id }, data: { date: new Date(when) } });
      };

      it('shows the credit collected beside the day’s sales, without adding it to them', async () => {
        const before = await report('sales-daily');
        await recover('3000');
        const after = await report('sales-daily');

        expect(after.totals.recovered).toBe('3000');
        // That money was counted as a sale when it was invoiced. Folding it into
        // Total would count the same rupee twice, and a shop selling on credit
        // would see its sales rise every time a customer paid an old bill.
        expect(after.totals.total).toBe(before.totals.total);
        expect(after.totals.paid).toBe(before.totals.paid);
        expect(after.totals.credit).toBe(before.totals.credit);
      });

      it('does not count money taken at the counter with a sale as recovery', async () => {
        // The 5,000 paid with the first invoice writes a Payment row of its own.
        // It is already in `Paid`, so counting it here would count the till twice.
        const body = await report('sales-daily');

        expect(Number(body.totals.paid)).toBe(5_000);
        expect(body.totals.recovered).toBe('0');
      });

      it('keeps a day that had recovery and no sales', async () => {
        // A collector's Sunday round, a shop closed to customers: exactly the day
        // this column exists for, and one a join starting from the invoices
        // would silently drop.
        await recover('3000');
        await backdate('2026-05-05T09:00:00Z');

        const body = await report('sales-daily', 'dateFrom=2026-05-05&dateTo=2026-05-05');

        expect(body.rows).toHaveLength(1);
        expect(body.rows[0]).toMatchObject({ date: '2026-05-05', invoices: 0, total: '0', recovered: '3000' });
      });

      it('files recovery under the local day, as it does for sales', async () => {
        // 19:30 UTC is half past midnight the next morning in Karachi.
        await recover('1000');
        await backdate('2026-06-10T19:30:00Z');

        const body = await report('sales-daily', 'dateFrom=2026-06-11&dateTo=2026-06-11');
        expect(body.rows[0]).toMatchObject({ date: '2026-06-11', recovered: '1000' });

        const previous = await report('sales-daily', 'dateFrom=2026-06-10&dateTo=2026-06-10');
        expect(previous.rows).toEqual([]);
      });

      it('totals recovery by month, including a month with no sales', async () => {
        await recover('3000');
        await backdate('2026-05-05T09:00:00Z');

        const body = await report('sales-monthly', 'dateFrom=2026-05-01&dateTo=2026-05-31');

        expect(body.rows).toHaveLength(1);
        expect(body.rows[0]).toMatchObject({ month: '2026-05', total: '0', recovered: '3000' });
      });

      it('shows what each customer paid back of their earlier credit', async () => {
        await recover('3000');

        const body = await report('sales-by-customer');

        expect(body.rows[0]).toMatchObject({ customer: 'Ali Traders', recovered: '3000' });
        expect(body.totals.recovered).toBe('3000');
      });

      it('lists a customer who paid back credit this period and bought nothing in it', async () => {
        await recover('3000');
        await backdate('2026-05-05T09:00:00Z');

        const body = await report('sales-by-customer', 'dateFrom=2026-05-05&dateTo=2026-05-05');

        expect(body.rows).toHaveLength(1);
        expect(body.rows[0]).toMatchObject({ customer: 'Ali Traders', invoices: 0, total: '0', recovered: '3000' });
      });

      it('applies the customer filter and the search to recovery as well as to sales', async () => {
        await recover('3000');

        expect((await report('sales-by-customer', `customerId=${otherCustomerId}`)).rows).toEqual([]);
        expect((await report('sales-by-customer', 'search=Nobody')).rows).toEqual([]);
        expect((await report('sales-by-customer', 'search=Ali')).rows).toHaveLength(1);
      });

      it('agrees with the order booker report, which counts the same money', async () => {
        // Two reports, one definition of recovery. If they ever disagree, one of
        // them has started counting something the other does not.
        await recover('3000');
        await recover('500');

        const daily = await report('sales-daily');
        const bookers = await report('order-booker-performance');

        expect(daily.totals.recovered).toBe('3500');
        expect(bookers.totals.recovered).toBe(daily.totals.recovered);
      });
    });

    it('reconciles sales by product with the stock that left the shelf', async () => {
      const body = await report('sales-by-product');
      const rice = body.rows.find((row) => row.sku === 'RICE-5KG');

      // Five bags were sold across the two invoices; the stock report must have
      // moved by the same five.
      expect(Number(rice?.quantity)).toBe(5);
      expect(Number(rice?.revenue)).toBe(12_500);

      const levels = await request(app).get('/api/stock?pageSize=100').set('Cookie', adminCookies).expect(200);
      const riceLevel = levels.body.data.find((row: { sku: string }) => row.sku === 'RICE-5KG');
      expect(Number(riceLevel.currentStock)).toBe(500 - 5);
    });

    it('sums by product to the same figure the daily report reports', async () => {
      const byProduct = await report('sales-by-product');
      const daily = await report('sales-daily');

      // Line revenue sums to the invoice subtotal, so the difference is exactly
      // the discount — here, none.
      expect(Number(byProduct.totals.revenue)).toBe(Number(daily.totals.subtotal));
    });

    it('groups monthly sales into one row per calendar month', async () => {
      const body = await report('sales-monthly');
      expect(body.rows).toHaveLength(1);
      expect(String(body.rows[0]!.month)).toMatch(/^\d{4}-\d{2}$/);

      const daily = await report('sales-daily');
      expect(Number(body.totals.total)).toBe(Number(daily.totals.total));
    });
  });

  describe('stock reports', () => {
    beforeEach(async () => {
      await stockUp(riceId, '40');
      await stockUp(flourId, '4');
    });

    it('reconciles current stock with the stock screen', async () => {
      const body = await report('stock-current');
      const levels = await request(app).get('/api/stock?pageSize=100').set('Cookie', adminCookies).expect(200);

      expect(body.rows).toHaveLength(levels.body.data.length);

      for (const row of body.rows) {
        const level = levels.body.data.find((entry: { sku: string }) => entry.sku === row.sku);
        expect(Number(row.currentStock)).toBe(Number(level.currentStock));
      }
    });

    it('values stock at cost, product by product', async () => {
      const body = await report('stock-current');
      const rice = body.rows.find((row) => row.sku === 'RICE-5KG');

      expect(Number(rice?.stockValue)).toBe(40 * 2000);
      expect(Number(body.totals.stockValue)).toBe(40 * 2000 + 4 * 800);
    });

    it('lists only products at or below their threshold, and says by how much', async () => {
      const body = await report('stock-low');

      // Flour has its own minimum of 10 and sits at 4; rice at 40 is above the
      // business fallback of 5, so only flour belongs here.
      expect(body.rows).toHaveLength(1);
      expect(body.rows[0]!.sku).toBe('FLOUR-10KG');
      expect(Number(body.rows[0]!.threshold)).toBe(10);
      expect(Number(body.rows[0]!.shortfall)).toBe(6);
      expect(body.rows[0]!.status).toBe('Low stock');
    });

    it('agrees with the stock screen about which products are low', async () => {
      const body = await report('stock-low');
      const levels = await request(app)
        .get('/api/stock?stockStatus=LOW_STOCK&pageSize=100')
        .set('Cookie', adminCookies)
        .expect(200);

      expect(body.rows.map((row) => row.sku).sort()).toEqual(
        levels.body.data.map((row: { sku: string }) => row.sku).sort(),
      );
    });

    it('reports a product at zero as out of stock', async () => {
      const empty = await createProductRecord(categoryId, { name: 'Sugar 1kg', sku: 'SUGAR-1KG' });
      const body = await report('stock-low');

      const row = body.rows.find((entry) => entry.sku === 'SUGAR-1KG');
      expect(row?.status).toBe('Out of stock');
      expect(empty.id).toBeTruthy();
    });

    it('reconciles the movement log with the movements endpoint', async () => {
      await sell([[riceId, '2', '2500']]);

      const body = await report('stock-movement');
      const movements = await request(app)
        .get('/api/stock/movements?pageSize=100')
        .set('Cookie', adminCookies)
        .expect(200);

      expect(body.rows).toHaveLength(movements.body.meta.total);

      // Everything in minus everything out is the stock now on hand.
      const net = columnSum(body, 'inQuantity') - columnSum(body, 'outQuantity');
      const levels = await request(app).get('/api/stock?pageSize=100').set('Cookie', adminCookies).expect(200);
      const onHand = levels.body.data.reduce(
        (total: number, row: { currentStock: string }) => total + Number(row.currentStock),
        0,
      );
      expect(net).toBe(onHand);
    });

    it('filters the movement log by product', async () => {
      const body = await report('stock-movement', `productId=${flourId}`);
      expect(body.rows).toHaveLength(1);
      expect(body.rows[0]!.sku).toBe('FLOUR-10KG');
    });

    it('filters stock reports by category', async () => {
      const otherCategory = await createCategoryRecord({ name: 'Spices' });
      await createProductRecord(otherCategory.id, { name: 'Turmeric 200g', sku: 'TURM-200G' });

      const all = await report('stock-current');
      const grains = await report('stock-current', `categoryId=${categoryId}`);

      expect(all.rows).toHaveLength(3);
      expect(grains.rows).toHaveLength(2);
    });
  });

  describe('credit reports', () => {
    beforeEach(async () => {
      await stockUp(riceId, '100');
      await sell([[riceId, '4', '2500']], { paidAmount: '4000' });

      await request(app)
        .post(`/api/credits/suppliers/${supplierId}/adjustments`)
        .set('Cookie', adminCookies)
        .send({ direction: 'increase', amount: '15000', reason: 'Opening balance for goods received' })
        .expect(201);
    });

    it('reconciles customer outstanding with the credit screen', async () => {
      const body = await report('credit-customers');
      // `balance=all` because the report lists every non-zero balance, an
      // advance included; the screen defaults to those who owe.
      const outstanding = await request(app)
        .get('/api/credits/customers?balance=all&pageSize=100')
        .set('Cookie', adminCookies)
        .expect(200);

      expect(body.rows).toHaveLength(
        outstanding.body.data.filter((entry: { balance: string }) => Number(entry.balance) !== 0).length,
      );
      expect(Number(body.totals.balance)).toBe(Number(outstanding.body.meta.summary.totalOutstanding));

      const row = body.rows.find((entry) => entry.customer === 'Ali Traders');
      const screen = outstanding.body.data.find((entry: { name: string }) => entry.name === 'Ali Traders');
      expect(Number(row?.balance)).toBe(Number(screen.balance));
      expect(Number(row?.balance)).toBe(10_000 - 4_000);
    });

    it('omits a customer who owes nothing', async () => {
      const body = await report('credit-customers');
      expect(body.rows.some((row) => row.customer === 'Bilal Stores')).toBe(false);
    });

    it('reconciles supplier outstanding with the supplier ledger', async () => {
      const body = await report('credit-suppliers');
      const outstanding = await request(app)
        .get('/api/credits/suppliers?pageSize=100')
        .set('Cookie', adminCookies)
        .expect(200);

      expect(body.rows).toHaveLength(1);
      expect(body.rows[0]!.supplier).toBe('Punjab Mills');

      const screen = outstanding.body.data[0];
      expect(Number(body.rows[0]!.balance)).toBe(Number(screen.balance));
      expect(Number(body.totals.balance)).toBe(15_000);
    });

    it('falls to zero rows once a payment settles the balance', async () => {
      await request(app)
        .post('/api/payments')
        .set('Cookie', adminCookies)
        .send({ partyType: 'CUSTOMER', customerId, amount: '6000', paymentMethod: 'Cash' })
        .expect(201);

      const body = await report('credit-customers');
      expect(body.rows.some((row) => row.customer === 'Ali Traders')).toBe(false);
    });
  });

  describe('the profit report', () => {
    beforeEach(async () => {
      await stockUp(riceId, '100');
      await sell([[riceId, '3', '2500']]);
    });

    it('derives gross profit from the cost captured on the invoice line', async () => {
      const body = await report('profit');
      const rice = body.rows.find((row) => row.sku === 'RICE-5KG');

      expect(Number(rice?.revenue)).toBe(7_500);
      expect(Number(rice?.cost)).toBe(6_000);
      expect(Number(rice?.grossProfit)).toBe(1_500);
      expect(Number(body.totals.grossProfit)).toBe(1_500);
    });

    it('does not rewrite history when the product’s cost later changes', async () => {
      const before = await report('profit');

      await prisma.product.update({ where: { id: riceId }, data: { purchasePrice: '2400' } });

      const after = await report('profit');
      // The sale was made at the old cost; a report that used today's cost would
      // quietly restate every past month's profit.
      expect(after.totals.grossProfit).toBe(before.totals.grossProfit);
    });

    it('costs a sale made after the rate is edited at the new rate, and leaves the earlier sale alone', async () => {
      // Edited through the endpoint the product screen uses, not written to the
      // table: the question is what an owner who changes a rate actually sees.
      await request(app)
        .patch(`/api/products/${riceId}`)
        .set('Cookie', adminCookies)
        .send({ purchasePrice: '2400' })
        .expect(200);

      await sell([[riceId, '2', '2500']]);

      const profit = await report('profit');
      const rice = profit.rows.find((row) => row.sku === 'RICE-5KG');

      // Earlier sale: 3 bags that cost 2,000. Later sale: 2 bags that cost 2,400.
      expect(Number(rice?.cost)).toBe(3 * 2_000 + 2 * 2_400);
      expect(Number(rice?.grossProfit)).toBe(3 * (2_500 - 2_000) + 2 * (2_500 - 2_400));

      // And the profit and loss statement, built a different way, agrees.
      const statement = await report('profit-summary');
      const line = (name: string) => Number(statement.rows.find((row) => row.line === name)?.amount);
      expect(line('Cost of goods sold')).toBe(-(3 * 2_000 + 2 * 2_400));
    });

    describe('a discount given on a whole invoice', () => {
      // The fixture sells 3 bags (7,500). This adds 2 more (5,000) with 300 off
      // the invoice as a whole, so its total is 4,700 while its line is 5,000.
      const sellDiscounted = () => sell([[riceId, '2', '2500']], { discount: '300' });
      const statementGrossProfit = async (query = '') =>
        Number((await report('profit-summary', query)).rows.find((row) => row.line === 'Gross profit')?.amount);

      it('shows the profit report and the statement the same gross profit', async () => {
        await sellDiscounted();

        const profit = await report('profit');

        // Lines: 12,500 sold for 10,000 of cost. Invoices: 12,200 after the 300.
        // The two reports used to differ by exactly that 300 — on one shop's real
        // books, by 10,700 — with nothing on either screen to say why.
        expect(Number(profit.totals.grossProfit)).toBe(2_200);
        expect(Number(profit.totals.grossProfit)).toBe(await statementGrossProfit());
        expect(Number(profit.totals.revenue)).toBe(12_200);
      });

      it('shows the discount as a line of its own, last, and leaves every product exactly as it was', async () => {
        await sellDiscounted();

        const profit = await report('profit');
        const rice = profit.rows.find((row) => row.sku === 'RICE-5KG');
        const discounts = profit.rows.at(-1);

        // The product's own figures are the lines — nothing has been apportioned.
        expect(Number(rice?.revenue)).toBe(12_500);
        expect(Number(rice?.grossProfit)).toBe(2_500);

        expect(discounts).toMatchObject({ product: 'Invoice discounts (not assigned to a product)', sku: null });
        expect(Number(discounts?.revenue)).toBe(-300);
        expect(Number(discounts?.grossProfit)).toBe(-300);
      });

      it('adds no line when nothing was discounted', async () => {
        const profit = await report('profit');

        expect(profit.rows.some((row) => String(row.product).startsWith('Invoice discounts'))).toBe(false);
        expect(Number(profit.totals.grossProfit)).toBe(await statementGrossProfit());
      });

      it('leaves the line out when the report is narrowed, because a discount belongs to an invoice and not to one product', async () => {
        await sellDiscounted();

        for (const narrowing of [`productId=${riceId}`, `categoryId=${categoryId}`, 'search=Rice']) {
          const profit = await report('profit', narrowing);
          expect(profit.rows.some((row) => String(row.product).startsWith('Invoice discounts'))).toBe(false);
        }
      });

      it('does not count the discount on a sale that was cancelled', async () => {
        const discounted = await sellDiscounted();
        await request(app)
          .post(`/api/invoices/${discounted.body.data.invoice.id}/cancel`)
          .set('Cookie', adminCookies)
          .send({ reason: 'Returned' })
          .expect(200);

        const profit = await report('profit');

        expect(profit.rows.some((row) => String(row.product).startsWith('Invoice discounts'))).toBe(false);
        expect(Number(profit.totals.grossProfit)).toBe(await statementGrossProfit());
      });

      it('respects the date range, for the discount as for everything else', async () => {
        const discounted = await sellDiscounted();
        await prisma.invoice.update({
          where: { id: discounted.body.data.invoice.id },
          data: { date: new Date('2026-05-05T09:00:00Z') },
        });

        const inRange = await report('profit', 'dateFrom=2026-05-05&dateTo=2026-05-05');
        expect(Number(inRange.rows.at(-1)?.revenue)).toBe(-300);
        expect(Number(inRange.totals.grossProfit)).toBe(await statementGrossProfit('dateFrom=2026-05-05&dateTo=2026-05-05'));

        // A day with no sales has no discounts to show.
        const outside = await report('profit', 'dateFrom=2026-05-06&dateTo=2026-05-06');
        expect(outside.rows.some((row) => String(row.product).startsWith('Invoice discounts'))).toBe(false);
      });
    });

    it('agrees with the sales-by-product report on revenue', async () => {
      const profit = await report('profit');
      const byProduct = await report('sales-by-product');

      expect(Number(profit.totals.revenue)).toBe(Number(byProduct.totals.revenue));
      expect(Number(profit.totals.quantity)).toBe(Number(byProduct.totals.quantity));
    });

    it('excludes a cancelled sale from profit', async () => {
      const extra = await sell([[riceId, '2', '2500']]);
      await request(app)
        .post(`/api/invoices/${extra.body.data.invoice.id}/cancel`)
        .set('Cookie', adminCookies)
        .send({ reason: 'Returned' })
        .expect(200);

      const body = await report('profit');
      expect(Number(body.totals.grossProfit)).toBe(1_500);
    });
  });

  describe('the cash reports', () => {
    let expenseCategoryId: string;
    let bankId: string;

    beforeEach(async () => {
      await ensureDefaultPaymentMethods();
      bankId = (await prisma.paymentMethod.findFirstOrThrow({ where: { name: 'Bank' } })).id;
      expenseCategoryId = (await prisma.expenseCategory.create({ data: { name: 'Fuel' } })).id;
    });

    const receive = (amount: string, extra: Record<string, unknown> = {}) =>
      request(app)
        .post('/api/payments')
        .set('Cookie', adminCookies)
        .send({ partyType: 'CUSTOMER', customerId, amount, paymentMethod: 'Cash', ...extra })
        .expect(201);

    const spend = (amount: string, extra: Record<string, unknown> = {}) =>
      request(app)
        .post('/api/expenses')
        .set('Cookie', adminCookies)
        .send({ categoryId: expenseCategoryId, amount, paymentMethod: 'Cash', ...extra })
        .expect(201);

    describe('cash book', () => {
      it('brackets the movements with an opening and a closing balance', async () => {
        await prisma.business.updateMany({
          data: { openingCashBalance: '10000', openingCashDate: new Date('2026-09-01') },
        });
        await receive('2000');
        await spend('500');

        const body = await report('cash-book');
        const types = body.rows.map((row) => row.type);

        expect(types[0]).toBe('Opening balance');
        expect(types[types.length - 1]).toBe('Closing balance');
        expect(body.rows[0]?.balance).toBe('10000');
        expect(body.rows[body.rows.length - 1]?.balance).toBe('11500');
      });

      it('runs the balance forward through each movement', async () => {
        await receive('800');
        await spend('300');

        const body = await report('cash-book');
        const movements = body.rows.filter((row) => row.type !== 'Opening balance' && row.type !== 'Closing balance');

        expect(movements.map((row) => [row.type, row.in, row.out, row.balance])).toEqual([
          ['Receipt', '800', null, '800'],
          ['Expense', null, '300', '500'],
        ]);
      });

      it('names who the money came from or went to', async () => {
        await receive('500');
        await request(app)
          .post('/api/payments')
          .set('Cookie', adminCookies)
          .send({ partyType: 'SUPPLIER', supplierId, amount: '200', paymentMethod: 'Cash' })
          .expect(201);
        await spend('100');

        const body = await report('cash-book');
        const parties = body.rows.map((row) => row.party).filter(Boolean);

        expect(parties).toContain('Ali Traders');
        expect(parties).toContain('Punjab Mills');
        expect(parties).toContain('Fuel');
      });

      it('leaves out money that never touched the till', async () => {
        await receive('900', { paymentMethodId: bankId, paymentMethod: 'Bank' });
        await receive('100');

        const body = await report('cash-book');
        const movements = body.rows.filter((row) => row.type === 'Receipt');

        expect(movements).toHaveLength(1);
        expect(movements[0]?.in).toBe('100');
      });

      it('keeps each row’s real balance when a search narrows the sheet', async () => {
        // The balance has to be computed over the whole series: a row's balance
        // is what the drawer actually held at that moment, not a re-run over
        // whatever survived the filter.
        await receive('1000');
        await spend('400');

        const all = await report('cash-book');
        const expenseBalance = all.rows.find((row) => row.type === 'Expense')?.balance;

        const filtered = await report('cash-book', 'search=Fuel');
        const movements = filtered.rows.filter((row) => row.type === 'Expense');

        expect(movements).toHaveLength(1);
        expect(movements[0]?.balance).toBe(expenseBalance);
        expect(filtered.rows.some((row) => row.type === 'Receipt')).toBe(false);
      });

      it('declares that its row order is the report, so nothing offers to re-sort it', async () => {
        // Every row carries the balance after it, and the opening and closing
        // rows bracket the list. Re-ordering by another column leaves every
        // figure correct and the sheet unreadable, so the screen is told not to
        // offer it.
        await receive('100');

        const book = await report('cash-book');
        const summary = await report('cash-daily');

        expect(book.ordered).toBe(true);
        // A day in the summary stands on its own, so that one may be sorted.
        expect(summary.ordered).toBe(false);
      });

      it('reports only the balances on a period with no cash movement', async () => {
        await prisma.business.updateMany({
          data: { openingCashBalance: '7500', openingCashDate: new Date('2026-09-01') },
        });

        const body = await report('cash-book');
        expect(body.rows).toHaveLength(2);
        expect(body.rows.map((row) => row.balance)).toEqual(['7500', '7500']);
      });
    });

    describe('daily cash summary', () => {
      it('gives one row per day, newest first, carrying the balance across', async () => {
        await prisma.business.updateMany({
          data: { openingCashBalance: '5000', openingCashDate: new Date('2026-09-01') },
        });
        await receive('600');

        const today = new Date().toLocaleDateString('en-CA', { timeZone: KARACHI });
        const body = await report('cash-daily', `dateFrom=2026-09-20&dateTo=${today}`);

        expect(body.rows[0]?.date).toBe(today);
        expect(body.rows[0]).toMatchObject({ in: '600', out: '0', closing: '5600' });
        // Quiet days are present rather than skipped — a gap would read as
        // missing data, and the balance still has to carry across them.
        expect(body.rows.length).toBeGreaterThan(1);
        expect(body.rows.every((row) => row.opening !== null && row.closing !== null)).toBe(true);
      });

      it('names its columns in full and says which way each flow ran', async () => {
        // "In" and "Out" are a single character apart, and the PDF has no
        // tooltip to explain them. The direction is declared beside the column
        // so a screen can mark the two apart by something other than colour;
        // the exports ignore it, which is why the wording has to carry on its
        // own as well.
        const body = await report('cash-daily');
        const columns = Object.fromEntries(body.columns.map((column) => [column.key, column]));

        expect(columns.opening?.header).toBe('Opening cash');
        expect(columns.closing?.header).toBe('Closing cash');
        expect(columns.in).toMatchObject({ header: 'Cash received', direction: 'in' });
        expect(columns.out).toMatchObject({ header: 'Cash paid out', direction: 'out' });
      });

      it('totals only the movement columns, not the balances', async () => {
        // Summing opening or closing down a column would be meaningless — they
        // are positions, not flows.
        await receive('300');

        const body = await report('cash-daily');
        const totalled = body.columns.filter((column) => column.total).map((column) => column.key);

        expect(totalled).toEqual(['in', 'out']);
      });
    });

    it('offers both under a Cash heading in the catalogue', async () => {
      const catalogue = await request(app).get('/api/reports').set('Cookie', adminCookies).expect(200);
      const cash = (catalogue.body.data as { key: string; group: string }[]).filter((row) => row.group === 'Cash');

      expect(cash.map((row) => row.key).sort()).toEqual(['cash-book', 'cash-daily']);
    });

    it('exports both to PDF and Excel with no per-report work', async () => {
      await receive('450');

      for (const key of ['cash-book', 'cash-daily']) {
        for (const format of ['pdf', 'xlsx']) {
          // `download` sets responseType('blob'); without it supertest has no
          // parser for these bodies and leaves them as {}, so every assertion
          // about the bytes would silently be checking an empty object.
          const response = await download(`/api/reports/${key}/export?format=${format}`).expect(200);
          expect(response.body.length).toBeGreaterThan(800);
        }
      }
    });
  });

  describe('totals', () => {
    beforeEach(async () => {
      await stockUp(riceId, '100');
      await sell([[riceId, '3', '2500']]);
      await sell([[riceId, '1', '2500']], { customerId: otherCustomerId });
    });

    it('sums exactly the rows returned, for every report that declares a total', async () => {
      const catalogue = await request(app).get('/api/reports').set('Cookie', adminCookies).expect(200);

      for (const entry of catalogue.body.data as { key: string }[]) {
        const body = await report(entry.key);
        for (const column of body.columns.filter((candidate) => candidate.total)) {
          expect(Number(body.totals[column.key]), `${entry.key}.${column.key}`).toBeCloseTo(
            columnSum(body, column.key),
            2,
          );
        }
      }
    });
  });

  describe('exports', () => {
    beforeEach(async () => {
      await stockUp(riceId, '100');
      await sell([[riceId, '3', '2500']], { paidAmount: '2000' });
      await sell([[riceId, '2', '2500']], { customerId: otherCustomerId });
    });

    it('requires a session', async () => {
      await request(app).get('/api/reports/sales-daily/export?format=xlsx').expect(401);
    });

    it('rejects a format that is neither xlsx nor pdf', async () => {
      await request(app)
        .get('/api/reports/sales-daily/export?format=csv')
        .set('Cookie', adminCookies)
        .expect(422);
    });

    it('sends a PDF as a download, named after the report and the day', async () => {
      const response = await download('/api/reports/sales-by-customer/export?format=pdf').expect(200);

      expect(response.headers['content-type']).toBe('application/pdf');
      expect(response.headers['content-disposition']).toMatch(
        /^attachment; filename="sales-by-customer-\d{4}-\d{2}-\d{2}\.pdf"/,
      );
      expect(response.headers['cache-control']).toBe('no-store');
      expect(Buffer.from(response.body).subarray(0, 5).toString('latin1')).toBe('%PDF-');
    });

    it('sends the same PDF inline when it is going to be printed', async () => {
      const response = await download('/api/reports/sales-by-customer/export?format=pdf&inline=true').expect(200);

      expect(response.headers['content-disposition']).toMatch(/^inline; /);
      expect(Buffer.from(response.body).subarray(0, 5).toString('latin1')).toBe('%PDF-');
    });

    it('sends a spreadsheet as an attachment', async () => {
      const response = await download('/api/reports/sales-by-customer/export?format=xlsx').expect(200);

      expect(response.headers['content-type']).toBe(
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      expect(response.headers['content-disposition']).toMatch(/^attachment; filename="sales-by-customer-/);
      // A .xlsx is a zip; anything else here is a renderer that failed quietly.
      expect(Buffer.from(response.body).subarray(0, 2).toString('latin1')).toBe('PK');
    });

    /**
     * The phase gate, stated directly: the numbers in the exported file are the
     * numbers in the report, for the same filters.
     */
    it('exports exactly the figures the report returned for the same filters', async () => {
      const query = 'search=Ali';
      const body = await report('sales-by-customer', query);

      const response = await download(`/api/reports/sales-by-customer/export?format=xlsx&${query}`).expect(200);

      const sheet = await loadSheet(Buffer.from(response.body));

      // The headings sit beneath the letterhead, where the panes are frozen; the data follows.
      const heading = headingRow(sheet);
      body.columns.forEach((column, index) => {
        expect(sheet.getRow(heading).getCell(index + 1).value).toBe(column.header);
      });

      expect(body.rows).toHaveLength(1);
      body.rows.forEach((row, rowIndex) => {
        body.columns.forEach((column, columnIndex) => {
          const cell = sheet.getRow(heading + 1 + rowIndex).getCell(columnIndex + 1);
          const expected = row[column.key];

          if (expected === null || expected === undefined) {
            expect(cell.value, column.key).toBeNull();
          } else if (column.format === 'money' || column.format === 'quantity' || column.format === 'number') {
            expect(Number(cell.value), column.key).toBeCloseTo(Number(expected), 2);
          } else if (column.format === 'datetime' || column.format === 'date') {
            // A sheet has no time zone, so it holds the time as the shop's clock shows it.
            expect(formatByType((cell.value as Date).toISOString(), column.format, 'UTC'), column.key).toBe(
              formatByType(expected, column.format, body.timezone),
            );
          } else {
            expect(String(cell.value), column.key).toBe(String(expected));
          }
        });
      });

      const totalsRow = sheet.getRow(heading + 1 + body.rows.length);
      body.columns.forEach((column, index) => {
        const total = body.totals[column.key];
        if (total !== undefined) {
          expect(Number(totalsRow.getCell(index + 1).value), column.key).toBeCloseTo(Number(total), 2);
        }
      });
    });

    it('applies the date filter to the export as well as the table', async () => {
      // A range in the past holds nothing, so the export must be the empty
      // report — not the unfiltered one.
      const empty = await report('sales-by-customer', 'dateFrom=2020-01-01&dateTo=2020-01-31');
      expect(empty.rows).toEqual([]);

      const response = await download(
        '/api/reports/sales-by-customer/export?format=xlsx&dateFrom=2020-01-01&dateTo=2020-01-31',
      ).expect(200);

      const sheet = await loadSheet(Buffer.from(response.body));

      // With no data rows, the row under the headings is the totals row — reading
      // zero, not the unfiltered figures.
      const totals = headingRow(sheet) + 1;
      expect(sheet.getRow(totals).getCell(1).value).toBe('Total');
      expect(Number(sheet.getRow(totals).getCell(4).value)).toBe(0);
      expect(sheet.getRow(totals + 1).getCell(1).value).toBeNull();
      expect(textAbove(sheet)).toContain('2020-01-01 to 2020-01-31');
    });

    it('exports every report in both formats', async () => {
      const catalogue = await request(app).get('/api/reports').set('Cookie', adminCookies).expect(200);

      for (const entry of catalogue.body.data as { key: string }[]) {
        for (const format of ['pdf', 'xlsx']) {
          const response = await download(`/api/reports/${entry.key}/export?format=${format}`).expect(200);

          const magic = Buffer.from(response.body).subarray(0, format === 'pdf' ? 5 : 2).toString('latin1');
          expect(magic, `${entry.key}.${format}`).toBe(format === 'pdf' ? '%PDF-' : 'PK');
        }
      }
    }, 60_000);
  });

  describe('the invoice document', () => {
    let invoiceId: string;
    let invoiceNumber: string;

    beforeEach(async () => {
      await stockUp(riceId, '100');
      const sale = await sell([[riceId, '3', '2500']], { paidAmount: '2000', notes: 'Deliver on Tuesday' });
      invoiceId = sale.body.data.invoice.id;
      invoiceNumber = sale.body.data.invoice.invoiceNumber;
    });

    it('requires a session', async () => {
      await request(app).get(`/api/invoices/${invoiceId}/pdf`).expect(401);
    });

    it('is printable by Staff, who raise the sales', async () => {
      await request(app).get(`/api/invoices/${invoiceId}/pdf`).set('Cookie', staffCookies).expect(200);
    });

    it('renders a PDF named after the invoice', async () => {
      const response = await download(`/api/invoices/${invoiceId}/pdf`).expect(200);

      expect(response.headers['content-type']).toBe('application/pdf');
      expect(response.headers['content-disposition']).toContain(`filename="invoice-${invoiceNumber}.pdf"`);
      expect(Number(response.headers['content-length'])).toBe(response.body.length);
      expect(Buffer.from(response.body).subarray(0, 5).toString('latin1')).toBe('%PDF-');
    });

    it('returns 404 for an invoice that does not exist', async () => {
      await request(app)
        .get('/api/invoices/11111111-1111-4111-8111-111111111111/pdf')
        .set('Cookie', adminCookies)
        .expect(404);
    });

    it('rejects an identifier that is not a UUID', async () => {
      await request(app).get('/api/invoices/not-a-uuid/pdf').set('Cookie', adminCookies).expect(422);
    });

    it('renders a cancelled invoice too, so the record can still be reprinted', async () => {
      await request(app)
        .post(`/api/invoices/${invoiceId}/cancel`)
        .set('Cookie', adminCookies)
        .send({ reason: 'Returned' })
        .expect(200);

      const response = await download(`/api/invoices/${invoiceId}/pdf`).expect(200);

      expect(Buffer.from(response.body).subarray(0, 5).toString('latin1')).toBe('%PDF-');
    });

    it('renders with a stored logo', async () => {
      const PNG = Buffer.from(
        '89504e470d0a1a0a0000000d49484452000000010000000108020000009077' +
          '53de0000000c49444154789c631016530100008d004e36db73f3' +
          '0000000049454e44ae426082',
        'hex',
      );

      await request(app)
        .post('/api/business/logo')
        .set('Cookie', adminCookies)
        .attach('logo', PNG, { filename: 'logo.png', contentType: 'image/png' })
        .expect(200);

      const response = await download(`/api/invoices/${invoiceId}/pdf`).expect(200);

      expect(Buffer.from(response.body).subarray(0, 5).toString('latin1')).toBe('%PDF-');
    });

    it('does not depend on the user who raised the sale still being active', async () => {
      await prisma.user.update({ where: { id: adminId }, data: { active: false } });

      // Signed in as Staff, because deactivating the admin revokes its session.
      await request(app).get(`/api/invoices/${invoiceId}/pdf`).set('Cookie', staffCookies).expect(200);
    });
  });
});
