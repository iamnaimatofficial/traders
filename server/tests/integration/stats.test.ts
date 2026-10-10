import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import { InvoiceStatus, PaymentPartyType, Prisma } from '@prisma/client';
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
 * The totals bands above the sales list and the payment log.
 *
 * Two promises are tested, and the second is the one a user would notice:
 *
 *   1. The figures are right.
 *   2. They describe exactly the rows the list under them shows. A card that says
 *      "Rs 3,800 across 4 invoices" beside a table of five rows is a bug no
 *      matter how correct each number is on its own — so every filter below is
 *      checked against the list as well as against hand-worked totals.
 *
 * The test business trades in Asia/Karachi (UTC+5). Timestamps are chosen either
 * side of local midnight, because "today" has to mean the shop's today: a day that
 * starts at 19:00 UTC, not at 00:00.
 */
suite('the totals bands — /api/invoices/stats and /api/payments/stats', () => {
  let app: Express;
  let adminCookies: string[];
  let typeId: string;
  let iqbal: string; // route A
  let gulberg: string; // route B
  let aliId: string; // on Iqbal Town
  let bilalId: string; // on Gulberg
  let walkInId: string; // on no route
  let supplierId: string;
  let adminId: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });

  afterAll(() => prisma.$disconnect());

  // Instants, with the Karachi wall-clock time each stands for.
  const KHI_2ND_NOON = '2026-09-02T07:00:00.000Z'; // 2 Sep 12:00
  const KHI_2ND_LATE = '2026-09-02T18:59:00.000Z'; // 2 Sep 23:59 — last minute of the 2nd
  const KHI_3RD_MIDNIGHT = '2026-09-02T19:00:00.000Z'; // 3 Sep 00:00 — first instant of the 3rd
  const KHI_3RD_EARLY = '2026-09-02T21:00:00.000Z'; // 3 Sep 02:00 — still the 2nd in UTC

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    const admin = await createTestUser({ role: 'administrator' });
    adminId = admin.id;
    adminCookies = await signIn(app, admin);

    typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
    iqbal = (await prisma.recoveryArea.create({ data: { name: 'Iqbal Town', routeDay: 'MONDAY' } })).id;
    gulberg = (await prisma.recoveryArea.create({ data: { name: 'Gulberg', routeDay: 'TUESDAY' } })).id;

    const customer = (name: string, areaId: string | null) =>
      prisma.customer.create({ data: { code: customerCodeFixture(), name, typeId, areaId } }).then((row) => row.id);
    aliId = await customer('Ali Traders', iqbal);
    bilalId = await customer('Bilal Store', gulberg);
    walkInId = await customer('Walk-in Customer', null);

    supplierId = (await prisma.supplier.create({ data: { companyName: 'Metro Wholesale' } })).id;
  });

  const get = (path: string) => request(app).get(path).set('Cookie', adminCookies);

  const money = (value: string | number) => new Prisma.Decimal(value).toString();

  describe('invoices', () => {
    let number = 0;

    const seedInvoice = (input: {
      customerId: string;
      total: string;
      paid: string;
      status?: InvoiceStatus;
      date: string;
    }) =>
      prisma.invoice.create({
        data: {
          invoiceNumber: `NT-${String((number += 1)).padStart(6, '0')}`,
          date: new Date(input.date),
          customerId: input.customerId,
          subtotal: input.total,
          total: input.total,
          paidAmount: input.paid,
          creditAmount: new Prisma.Decimal(input.total).sub(input.paid),
          status: input.status ?? InvoiceStatus.POSTED,
          createdById: adminId,
        },
      });

    beforeEach(async () => {
      number = 0;
      await seedInvoice({ customerId: aliId, total: '1000', paid: '400', date: KHI_2ND_NOON });
      await seedInvoice({ customerId: aliId, total: '500', paid: '500', date: KHI_2ND_LATE });
      await seedInvoice({ customerId: bilalId, total: '2000', paid: '0', date: KHI_3RD_MIDNIGHT });
      await seedInvoice({ customerId: walkInId, total: '300', paid: '300', date: KHI_3RD_EARLY });
      await seedInvoice({
        customerId: aliId,
        total: '900',
        paid: '900',
        status: InvoiceStatus.CANCELLED,
        date: '2026-09-02T08:00:00.000Z',
      });
      await seedInvoice({
        customerId: bilalId,
        total: '700',
        paid: '0',
        status: InvoiceStatus.DRAFT,
        date: '2026-09-02T09:00:00.000Z',
      });
    });

    /** The same filters, asked of the list: what the cards must add up. */
    async function listedPosted(query: string) {
      const response = await get(`/api/invoices?invoiceStatus=POSTED&pageSize=100${query}`).expect(200);
      const rows = response.body.data as { total: string; paidAmount: string; creditAmount: string }[];
      const sum = (key: 'total' | 'paidAmount' | 'creditAmount') =>
        rows.reduce((acc, row) => acc.add(row[key]), new Prisma.Decimal(0)).toString();
      return {
        count: response.body.meta.total as number,
        sales: sum('total'),
        paid: sum('paidAmount'),
        credit: sum('creditAmount'),
      };
    }

    it('sums posted sales and reports cancelled and draft ones beside them, not inside them', async () => {
      const { body } = await get('/api/invoices/stats').expect(200);

      expect(body.data).toEqual({
        sales: '3800',
        invoices: 4,
        paidAtSale: '1200',
        onCredit: '2600',
        average: '950',
        cancelled: { count: 1, value: '900' },
        drafts: { count: 1, value: '700' },
      });
    });

    it('answers an empty selection with zeros and no average, not an error or a NaN', async () => {
      const { body } = await get('/api/invoices/stats?dateFrom=2030-01-01&dateTo=2030-01-01').expect(200);

      expect(body.data).toEqual({
        sales: '0',
        invoices: 0,
        paidAtSale: '0',
        onCredit: '0',
        average: null,
        cancelled: { count: 0, value: '0' },
        drafts: { count: 0, value: '0' },
      });
    });

    it('narrows to one route, by the route the customer is on', async () => {
      const { body } = await get(`/api/invoices/stats?areaId=${iqbal}`).expect(200);

      // Ali's two posted invoices and his cancelled one. Bilal and the walk-in are elsewhere.
      expect(body.data).toMatchObject({
        sales: '1500',
        invoices: 2,
        paidAtSale: '900',
        onCredit: '600',
        average: '750',
        cancelled: { count: 1, value: '900' },
        drafts: { count: 0, value: '0' },
      });
    });

    it('finds what no route covers with `none`', async () => {
      const { body } = await get('/api/invoices/stats?areaId=none').expect(200);

      expect(body.data).toMatchObject({ sales: '300', invoices: 1, average: '300' });
    });

    it('reads a day in the shop’s time zone, not the server’s', async () => {
      // 2 September in Karachi runs 1 Sep 19:00 UTC to 2 Sep 19:00 UTC. The
      // Gulberg and walk-in sales are before dawn on the 3rd *locally* even
      // though they are still the 2nd in UTC — a UTC day would wrongly include them.
      const second = await get('/api/invoices/stats?dateFrom=2026-09-02&dateTo=2026-09-02').expect(200);
      expect(second.body.data).toMatchObject({ sales: '1500', invoices: 2 });

      const third = await get('/api/invoices/stats?dateFrom=2026-09-03&dateTo=2026-09-03').expect(200);
      expect(third.body.data).toMatchObject({ sales: '2300', invoices: 2 });
    });

    it('includes the last minute of the closing day and excludes the next midnight', async () => {
      // 23:59 on the 2nd is in; 00:00 on the 3rd is not. A bound written as
      // `<= dateTo` would put both on the wrong side.
      const { body } = await get('/api/invoices/stats?dateFrom=2026-09-02&dateTo=2026-09-02').expect(200);
      expect(body.data.invoices).toBe(2);

      const list = await get('/api/invoices?invoiceStatus=POSTED&dateFrom=2026-09-02&dateTo=2026-09-02').expect(200);
      expect(list.body.data.map((row: { total: string }) => row.total).sort()).toEqual(['1000', '500']);
    });

    it('does not let the status filter blank the figures it chooses between', async () => {
      // The list can be narrowed to cancelled invoices, but the band reports
      // cancelled beside posted — so it ignores a status the caller passes.
      const { body } = await get('/api/invoices/stats?invoiceStatus=CANCELLED').expect(200);

      expect(body.data.sales).toBe('3800');
      expect(body.data.cancelled.count).toBe(1);
    });

    it.each([
      ['no filters', ''],
      ['a route', '&areaId=ROUTE_IQBAL'],
      ['no route', '&areaId=none'],
      ['a local day', '&dateFrom=2026-09-02&dateTo=2026-09-02'],
      ['a day and a route', '&dateFrom=2026-09-03&dateTo=2026-09-03&areaId=ROUTE_GULBERG'],
      ['a customer', '&customerId=CUSTOMER_ALI'],
      ['a search term', '&search=Walk'],
      ['an open-ended start', '&dateFrom=2026-09-03'],
    ])('adds up exactly the rows the list shows — %s', async (_label, template) => {
      const query = template
        .replace('ROUTE_IQBAL', iqbal)
        .replace('ROUTE_GULBERG', gulberg)
        .replace('CUSTOMER_ALI', aliId);

      const stats = (await get(`/api/invoices/stats?${query.replace(/^&/, '')}`).expect(200)).body.data;
      const listed = await listedPosted(query);

      expect(stats.invoices).toBe(listed.count);
      expect(money(stats.sales)).toBe(listed.sales);
      expect(money(stats.paidAtSale)).toBe(listed.paid);
      expect(money(stats.onCredit)).toBe(listed.credit);
    });

    it('requires a session and a well-formed date', async () => {
      await request(app).get('/api/invoices/stats').expect(401);

      // A full timestamp is refused rather than quietly read as a UTC instant —
      // the whole point of the string is that it is a calendar date.
      await get('/api/invoices/stats?dateFrom=2026-09-02T00:00:00.000Z').expect(422);
      await get('/api/invoices/stats?dateFrom=2/9/2026').expect(422);
      await get('/api/invoices/stats?areaId=not-a-route').expect(422);
    });
  });

  describe('payments', () => {
    const seedPayment = (input: {
      party: 'customer' | 'supplier';
      partyId: string;
      amount: string;
      method: string;
      date: string;
    }) =>
      prisma.payment.create({
        data: {
          partyType: input.party === 'customer' ? PaymentPartyType.CUSTOMER : PaymentPartyType.SUPPLIER,
          ...(input.party === 'customer' ? { customerId: input.partyId } : { supplierId: input.partyId }),
          amount: input.amount,
          paymentMethod: input.method,
          date: new Date(input.date),
          createdById: adminId,
        },
      });

    beforeEach(async () => {
      await seedPayment({ party: 'customer', partyId: aliId, amount: '1000', method: 'Cash', date: KHI_2ND_NOON });
      await seedPayment({
        party: 'customer',
        partyId: aliId,
        amount: '500',
        method: 'Bank',
        date: '2026-09-02T10:00:00.000Z',
      });
      await seedPayment({ party: 'customer', partyId: bilalId, amount: '2000', method: 'Cash', date: KHI_3RD_MIDNIGHT });
      await seedPayment({
        party: 'supplier',
        partyId: supplierId,
        amount: '800',
        method: 'Bank',
        date: '2026-09-02T09:00:00.000Z',
      });
      await seedPayment({ party: 'supplier', partyId: supplierId, amount: '200', method: 'Cash', date: KHI_3RD_EARLY });
    });

    async function listedCollection(query: string) {
      const response = await get(`/api/payments?partyType=CUSTOMER&pageSize=100${query}`).expect(200);
      const rows = response.body.data as { amount: string }[];
      return {
        count: response.body.meta.total as number,
        total: rows.reduce((acc, row) => acc.add(row.amount), new Prisma.Decimal(0)).toString(),
      };
    }

    it('splits what came in from what went out, and nets them', async () => {
      const { body } = await get('/api/payments/stats').expect(200);

      expect(body.data).toEqual({
        collected: '3500',
        receipts: 3,
        averageReceipt: '1166.67',
        largestReceipt: '2000',
        paidOut: '1000',
        payments: 2,
        net: '2500',
        // Cash carried 3,000 of the 3,500 collected; the supplier payments are
        // money out and play no part in which method customers pay by.
        topMethod: { method: 'Cash', total: '3000', count: 2 },
      });
    });

    it('answers an empty selection with zeros and no top method', async () => {
      const { body } = await get('/api/payments/stats?dateFrom=2030-01-01&dateTo=2030-01-01').expect(200);

      expect(body.data).toEqual({
        collected: '0',
        receipts: 0,
        averageReceipt: null,
        largestReceipt: null,
        paidOut: '0',
        payments: 0,
        net: '0',
        topMethod: null,
      });
    });

    it('narrows to one route and leaves out supplier payments, which belong to none', async () => {
      const { body } = await get(`/api/payments/stats?areaId=${iqbal}`).expect(200);

      expect(body.data).toMatchObject({
        collected: '1500',
        receipts: 2,
        paidOut: '0',
        payments: 0,
        net: '1500',
        topMethod: { method: 'Cash', total: '1000', count: 1 },
      });
    });

    it('reads “today” in the shop’s zone — collection for the local 3rd', async () => {
      // The 3rd locally starts at 19:00 UTC on the 2nd: Bilal's 2,000 (00:00) and
      // the 200 supplier payment (02:00) are in it, though both are the 2nd in UTC.
      const { body } = await get('/api/payments/stats?dateFrom=2026-09-03&dateTo=2026-09-03').expect(200);

      expect(body.data).toMatchObject({ collected: '2000', receipts: 1, paidOut: '200', payments: 1 });
    });

    it('reads a route and a day together — Iqbal Town on the 2nd', async () => {
      const { body } = await get(`/api/payments/stats?areaId=${iqbal}&dateFrom=2026-09-02&dateTo=2026-09-02`).expect(200);

      expect(body.data).toMatchObject({ collected: '1500', receipts: 2 });
    });

    it('does not let the party filter blank the figures it chooses between', async () => {
      const { body } = await get('/api/payments/stats?partyType=SUPPLIER').expect(200);

      expect(body.data.collected).toBe('3500');
      expect(body.data.paidOut).toBe('1000');
    });

    it.each([
      ['no filters', ''],
      ['a route', '&areaId=ROUTE_GULBERG'],
      ['no route', '&areaId=none'],
      ['a local day', '&dateFrom=2026-09-02&dateTo=2026-09-02'],
      ['the next local day', '&dateFrom=2026-09-03&dateTo=2026-09-03'],
      ['a customer', '&customerId=CUSTOMER_ALI'],
      ['a search term', '&search=bilal'],
    ])('adds up exactly the receipts the log shows — %s', async (_label, template) => {
      const query = template
        .replace('ROUTE_GULBERG', gulberg)
        .replace('CUSTOMER_ALI', aliId);

      const stats = (await get(`/api/payments/stats?${query.replace(/^&/, '')}`).expect(200)).body.data;
      const listed = await listedCollection(query);

      expect(stats.receipts).toBe(listed.count);
      expect(money(stats.collected)).toBe(listed.total);
    });

    it('keeps counting cash that came in with an invoice that was later cancelled', async () => {
      // Cancellation reverses the ledger but leaves the Payment row, because the
      // money really did arrive and a refund is a separate outgoing payment. The
      // band has to agree with the log it sits above, which still lists it.
      await prisma.payment.deleteMany();

      const categoryId = (await createCategoryRecord({ name: 'Grains' })).id;
      const productId = (await createProductRecord(categoryId, { name: 'Rice', sku: 'RICE-1' })).id;
      await request(app)
        .post('/api/stock/movements')
        .set('Cookie', adminCookies)
        .send({ productId, movementType: 'OPENING', quantity: '50' })
        .expect(201);

      const sale = await request(app)
        .post('/api/invoices')
        .set('Cookie', adminCookies)
        .send({
          customerId: aliId,
          items: [{ productId, quantity: '2', unitPrice: '150' }],
          paidAmount: '300',
          clientRequestId: randomUUID(),
        })
        .expect(201);

      await request(app)
        .post(`/api/invoices/${sale.body.data.invoice.id}/cancel`)
        .set('Cookie', adminCookies)
        .send({})
        .expect(200);

      const stats = (await get('/api/payments/stats').expect(200)).body.data;
      const listed = await listedCollection('');

      expect(stats.collected).toBe('300');
      expect(stats.receipts).toBe(1);
      expect(listed).toEqual({ count: 1, total: '300' });
    });

    it('requires a session and a well-formed date', async () => {
      await request(app).get('/api/payments/stats').expect(401);
      await get('/api/payments/stats?dateTo=tomorrow').expect(422);
      await get('/api/payments/stats?areaId=nope').expect(422);
    });
  });
});
