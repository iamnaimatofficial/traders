import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { cashBook, cashPosition } from '../../src/modules/cash/cash.service.js';
import { getExpenseSummary } from '../../src/modules/expenses/expense.service.js';
import { getCustomerBalance } from '../../src/modules/invoices/invoice.service.js';
import { ensureDefaultPaymentMethods } from '../../src/modules/payment-methods/payment-method.service.js';
import { buildStatement } from '../../src/modules/documents/ledger-document.service.js';
import { getRecoveryStatuses } from '../../src/modules/recovery/status.store.js';
import { getCurrentStock } from '../../src/modules/stock/stock.service.js';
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
  createProductUnitRecord,
  customerCodeFixture,
} from '../helpers/master-data.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/**
 * Goods coming back from a customer.
 *
 * A return touches four things at once: the shelf, the customer's balance, the drawer and
 * the profit. What is checked is that each moves by exactly the return, once, and that a
 * bill can never give back more than it sold.
 */
suite('/api/sales-returns', () => {
  let app: Express;
  let admin: string[];
  let staff: string[];
  let customerId: string;
  let otherCustomerId: string;
  let teaId: string;
  let riceId: string;
  let cartonId: string;
  let invoice: { id: string; invoiceNumber: string; items: { id: string; productId: string }[] };

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });
  afterAll(() => prisma.$disconnect());

  const sell = async (body: object) =>
    (await request(app).post('/api/invoices').set('Cookie', staff).send(body).expect(201)).body.data.invoice;

  /**
   * NT-000001 for Rs 10,500: 10 pkt of tea at 125, 4 bags of rice at 2,500 less 5%, and
   * 250 off the whole bill. Rs 5,000 was paid in cash, so 5,500 is owed.
   */
  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    await ensureDefaultPaymentMethods();
    admin = await signIn(app, await createTestUser({ role: 'administrator' }));
    staff = await signIn(app, await createTestUser({ role: 'staff', name: 'Bilal Ahmed' }));

    const typeId = (await createCustomerTypeRecord()).id;
    const customer = (name: string) =>
      prisma.customer.create({ data: { code: customerCodeFixture(), name, typeId }, select: { id: true } });
    customerId = (await customer('Bismillah Traders')).id;
    otherCustomerId = (await customer('Al-Madina Store')).id;

    const categoryId = (await createCategoryRecord()).id;
    teaId = (
      await createProductRecord(categoryId, { name: 'Tapal Tea', sku: 'TEA', unit: 'pkt', purchasePrice: '100', sellingPrice: '125', currentStock: '200' })
    ).id;
    cartonId = (await createProductUnitRecord(teaId, 'ctn', { conversion: '24', sellingPrice: '2900' })).unitId;
    riceId = (
      await createProductRecord(categoryId, { name: 'Basmati Rice', sku: 'RICE', unit: 'bag', purchasePrice: '2100', sellingPrice: '2500', currentStock: '50' })
    ).id;

    invoice = await sell({
      customerId,
      items: [
        { productId: teaId, quantity: '10', unitPrice: '125' },
        { productId: riceId, quantity: '4', unitPrice: '2500', discountType: 'PERCENT', discountValue: '5' },
      ],
      discount: '250',
      paidAmount: '5000',
    });
  });

  const line = (overrides: object = {}) => ({ productId: teaId, quantity: '2', reason: 'DID_NOT_SELL', restock: true, ...overrides });
  const post = (body: object, cookies = staff) =>
    request(app)
      .post('/api/sales-returns')
      .set('Cookie', cookies)
      .send({ customerId, clientRequestId: randomUUID(), ...body });
  const cancel = (id: string, cookies = admin) =>
    request(app).post(`/api/sales-returns/${id}/cancel`).set('Cookie', cookies).send({ reason: 'Wrong customer' });
  const billItem = (productId: string) => invoice.items.find((item) => item.productId === productId)!.id;
  const balance = async () => (await getCustomerBalance(customerId)).toString();
  const inHand = async () => (await cashPosition()).inHand;
  const profit = () => getExpenseSummary({});
  const bill = async () =>
    (await request(app).get(`/api/sales-returns/bills/${invoice.id}`).set('Cookie', staff).expect(200)).body.data;

  describe('saving', () => {
    it('puts goods back, lowers the balance and numbers the note', async () => {
      // 125 less the bill discount's share (250 of 10,750) is 122.09.
      const res = await post({ items: [line()], total: '244.18' }).expect(201);
      expect(res.body.data).toMatchObject({
        returnNumber: 'RN-000001',
        status: 'POSTED',
        total: '244.18',
        cashPaid: '0',
        offBalance: '244.18',
        previousBalance: '5500',
        newBalance: '5255.82',
        createdByName: 'Bilal Ahmed',
      });
      expect(res.body.data.items[0]).toMatchObject({ unitPrice: '122.09', quantity: '2', unitName: 'pkt', invoiceNumber: null });
      expect(await getCurrentStock(teaId)).toBe('192');
      expect(await balance()).toBe('5255.82');
      expect(await inHand()).toBe('5000');
    });

    it('takes a loss off the balance without putting it on the shelf', async () => {
      await post({ items: [line({ reason: 'DAMAGED', restock: false })], total: '244.18' }).expect(201);
      expect(await getCurrentStock(teaId)).toBe('190');
      expect(await balance()).toBe('5255.82');
    });

    it('gives cash from the drawer and the rest off the balance', async () => {
      const res = await post({ items: [line({ unitPrice: '125' })], total: '250', cashPaid: '100' }).expect(201);
      expect(res.body.data).toMatchObject({ cashPaid: '100', offBalance: '150' });
      expect(await inHand()).toBe('4900');
      expect(await balance()).toBe('5350');

      const book = await cashBook();
      expect(book.movements.find((row) => row.kind === 'RETURN')).toMatchObject({
        amount: '100',
        party: 'Bismillah Traders',
        reference: 'RN-000001',
      });
    });

    it('leaves the ledger alone when all of it is cash', async () => {
      await post({ items: [line({ unitPrice: '125' })], total: '250', cashPaid: '250' }).expect(201);
      expect(await balance()).toBe('5500');
      expect(await prisma.customerTransaction.count({ where: { type: 'RETURN' } })).toBe(0);
    });

    it('converts the last price paid into any unit, and stock into base units', async () => {
      await sell({ customerId, items: [{ productId: teaId, quantity: '20', unitPrice: '125' }] });
      await prisma.invoice.updateMany({ where: { invoiceNumber: 'NT-000002' }, data: { date: new Date('2020-01-01') } });
      // 122.0930… a packet for 24 packets.
      const res = await post({ items: [line({ unitId: cartonId, quantity: '1' })], total: '2930.23' }).expect(201);
      expect(res.body.data.items[0]).toMatchObject({ unitPrice: '2930.23', unitName: 'ctn', conversion: '24' });
      expect(await getCurrentStock(teaId)).toBe('194');
    });

    it('is one return when the same save is sent twice', async () => {
      const body = { items: [line()], total: '244.18', clientRequestId: randomUUID() };
      const first = await post(body).expect(201);
      const second = await post(body).expect(200);
      expect(second.body.data.id).toBe(first.body.data.id);
      expect(await balance()).toBe('5255.82');
      expect(await getCurrentStock(teaId)).toBe('192');
    });

    it('is one return when the same save arrives twice at once', async () => {
      const body = { items: [line()], total: '244.18', clientRequestId: randomUUID() };
      const answers = await Promise.all([post(body), post(body)]);
      expect(answers.map((res) => res.status).sort()).toEqual([200, 201]);
      expect(await prisma.salesReturn.count()).toBe(1);
      expect(await getCurrentStock(teaId)).toBe('192');
    });
  });

  describe('goods never sold to that customer', () => {
    const refused = async (body: object) => {
      const res = await post(body).expect(422);
      return res.body.error.message as string;
    };

    it('refuses a product they never bought, and changes nothing', async () => {
      const message = await refused({ customerId: otherCustomerId, items: [line()], total: '250' });
      expect(message).toBe('Tapal Tea was never sold to Al-Madina Store, so it cannot be returned.');
      expect(await prisma.salesReturn.count()).toBe(0);
      expect(await getCurrentStock(teaId)).toBe('190');
    });

    it('refuses more than they bought, in any unit or across lines', async () => {
      expect(await refused({ items: [line({ quantity: '11' })], total: '1342.99' })).toBe(
        'Only 10 pkt of Tapal Tea was sold to Bismillah Traders and not returned yet.',
      );
      await refused({ items: [line({ unitId: cartonId, quantity: '1' })], total: '2930.23' });
      await refused({ items: [line({ quantity: '6' }), line({ quantity: '5', reason: 'DAMAGED', restock: false })], total: '1342.99' });
      // A bill's line and a loose one draw on the same ten.
      await refused({ items: [line({ quantity: '6', invoiceItemId: billItem(teaId) }), line({ quantity: '5' })], total: '1342.99' });
      expect(await prisma.salesReturn.count()).toBe(0);
    });

    it('matches goods brought back without a bill to the newest sales that still have some', async () => {
      await prisma.invoice.updateMany({ data: { date: new Date('2026-01-10') } });
      const later = await sell({ customerId, items: [{ productId: teaId, quantity: '3', unitPrice: '125' }] });
      // The bill's own two are set aside first, whatever order the lines come in.
      await post({ items: [line({ quantity: '5', unitPrice: '100' }), line({ invoiceItemId: billItem(teaId) })], total: '744.18' }).expect(201);

      const sources = await prisma.salesReturnSource.findMany({
        orderBy: [{ returnItem: { position: 'asc' } }, { baseQuantity: 'desc' }],
        select: { baseQuantity: true, amount: true, invoiceItem: { select: { invoice: { select: { invoiceNumber: true } } } } },
      });
      expect(sources.map((row) => [row.invoiceItem.invoice.invoiceNumber, row.baseQuantity.toString(), row.amount.toString()])).toEqual([
        [later.invoiceNumber, '3', '300'],
        ['NT-000001', '2', '200'],
        ['NT-000001', '2', '244.18'],
      ]);
      // 10 sold, 2 from the bill and 2 without it.
      expect((await bill()).items.find((item: { productId: string }) => item.productId === teaId)).toMatchObject({ left: '6' });
    });

    it('keeps a bill from being cancelled once its goods came back without it', async () => {
      const saved = await post({ items: [line({ quantity: '10' })], total: '1220.90' }).expect(201);
      const cancelBill = () => request(app).post(`/api/invoices/${invoice.id}/cancel`).set('Cookie', admin).send({});

      const res = await cancelBill().expect(409);
      expect(res.body.error.message).toMatch(/RN-000001.*Cancel them first/);
      expect(await getCurrentStock(teaId)).toBe('200');

      await cancel(saved.body.data.id).expect(200);
      await cancelBill().expect(200);
      expect(await getCurrentStock(teaId)).toBe('200');
      expect(await balance()).toBe('0');
    });

    it('never does both when a return and the cancelling of its bill arrive together', async () => {
      const [back, cancelled] = await Promise.all([
        post({ items: [line({ quantity: '10' })], total: '1220.90' }),
        request(app).post(`/api/invoices/${invoice.id}/cancel`).set('Cookie', admin).send({}),
      ]);
      expect([back.status === 201, cancelled.status === 200].filter(Boolean)).toHaveLength(1);
      expect(await getCurrentStock(teaId)).toBe('200');
    });

    it('counts what came back before, with a bill or without', async () => {
      const saved = await post({ items: [line({ quantity: '6' })], total: '732.54' }).expect(201);
      expect(await refused({ items: [line({ quantity: '5' })], total: '610.45' })).toMatch(/^Only 4 pkt/);
      expect(await refused({ items: [line({ quantity: '5', invoiceItemId: billItem(teaId) })], total: '610.45' })).toMatch(/^Only 4 pkt/);
      await post({ items: [line({ quantity: '4' })], total: '488.36' }).expect(201);
      expect(await refused({ items: [line({ quantity: '1' })], total: '122.09' })).toBe(
        'All the Tapal Tea sold to Bismillah Traders has already been returned.',
      );
      // A cancelled return never happened.
      await cancel(saved.body.data.id).expect(200);
      await post({ items: [line({ quantity: '6' })], total: '732.54' }).expect(201);
    });

    it('does not count a cancelled bill as a sale', async () => {
      await request(app).post(`/api/invoices/${invoice.id}/cancel`).set('Cookie', admin).send({}).expect(200);
      expect(await refused({ items: [line()], total: '250' })).toMatch(/never sold/);
    });

    it('lets one through when two returns of the last of it race', async () => {
      const body = { items: [line({ quantity: '10' })], total: '1220.90' };
      const answers = await Promise.all([post(body), post(body)]);
      expect(answers.map((res) => res.status).sort()).toEqual([201, 422]);
    });
  });

  describe('refusing', () => {
    it('refuses a total that is not what the server works out', async () => {
      const res = await post({ items: [line()], total: '250' }).expect(409);
      expect(res.body.error.message).toMatch(/244\.18/);
      expect(await prisma.salesReturn.count()).toBe(0);
    });

    it('refuses more cash than the return is worth, or than is in the drawer', async () => {
      const worth = await post({ items: [line({ unitPrice: '125' })], total: '250', cashPaid: '251' }).expect(422);
      expect(worth.body.error.message).toMatch(/only worth/i);
      await sell({ customerId, items: [{ productId: teaId, quantity: '40', unitPrice: '125' }] });
      const drawer = await post({ items: [line({ quantity: '50', unitPrice: '125' })], total: '6250', cashPaid: '5001' }).expect(422);
      expect(drawer.body.error.message).toMatch(/only .*5,000.* cash in hand/i);
      expect(await prisma.salesReturn.count()).toBe(0);
    });

    it('needs items, a reason, and a note when the reason is Other', async () => {
      await post({ items: [], total: '0' }).expect(422);
      await post({ items: [line({ reason: undefined })], total: '244.18' }).expect(422);
      await post({ items: [line({ quantity: '0' })], total: '0' }).expect(422);
      await post({ items: [line({ reason: 'OTHER' })], total: '244.18' }).expect(422);
      await post({ items: [line({ reason: 'OTHER' })], total: '244.18', notes: 'Shop closed' }).expect(201);
    });
  });

  describe('from a bill', () => {
    it('gives back exactly what was paid when all of it returns', async () => {
      const view = await bill();
      expect(view.items.map((item: { left: string }) => item.left)).toEqual(['4', '10']);
      const res = await post({
        items: [
          line({ quantity: '10', invoiceItemId: billItem(teaId) }),
          line({ productId: riceId, quantity: '4', invoiceItemId: billItem(riceId) }),
        ],
        total: '10500',
      }).expect(201);
      expect(res.body.data.items.map((item: { invoiceNumber: string }) => item.invoiceNumber)).toEqual(['NT-000001', 'NT-000001']);
      expect(await balance()).toBe('-5000');
      expect((await profit()).netProfit).toBe('0');
    });

    it('gives back exactly what was paid when it returns in parts', async () => {
      const part = (quantity: string, total: string) =>
        post({ items: [line({ quantity, invoiceItemId: billItem(teaId) })], total }).expect(201);
      await part('3', '366.27');
      await part('3', '366.27');
      const left = (await bill()).items.find((item: { productId: string }) => item.productId === teaId);
      expect(left).toMatchObject({ sold: '10', left: '4' });
      // Of 1,220.93 paid for the tea, 732.54 has gone back.
      await part('4', '488.39');
    });

    it('never gives back more than it sold, in any unit or across lines', async () => {
      const item = { invoiceItemId: billItem(teaId) };
      const over = await post({ items: [line({ quantity: '11', ...item })], total: '1342.99' }).expect(422);
      expect(over.body.error.message).toMatch(/10 pkt/);
      await post({ items: [line({ quantity: '1', unitId: cartonId, ...item })], total: '2930.23' }).expect(422);
      await post({ items: [line({ quantity: '6', ...item }), line({ quantity: '5', ...item, reason: 'DAMAGED', restock: false })], total: '1342.99' }).expect(422);
      expect(await prisma.salesReturn.count()).toBe(0);
    });

    it('never gives back more than it sold when two returns race', async () => {
      const body = { items: [line({ quantity: '6', invoiceItemId: billItem(teaId) })], total: '732.54' };
      const answers = await Promise.all([post(body), post(body)]);
      expect(answers.map((res) => res.status).sort()).toEqual([201, 422]);
    });

    it('refuses a line of another customer’s bill, or of another product', async () => {
      await post({ customerId: otherCustomerId, items: [line({ invoiceItemId: billItem(teaId) })], total: '244.18' }).expect(422);
      await post({ items: [line({ invoiceItemId: billItem(riceId) })], total: '244.18' }).expect(422);
    });

    it('keeps the bill from being cancelled until its returns are', async () => {
      const saved = await post({ items: [line({ invoiceItemId: billItem(teaId) })], total: '244.18' }).expect(201);
      const cancelBill = () => request(app).post(`/api/invoices/${invoice.id}/cancel`).set('Cookie', admin).send({});
      const refused = await cancelBill().expect(409);
      expect(refused.body.error.message).toMatch(/RN-000001/);

      await cancel(saved.body.data.id).expect(200);
      await cancelBill().expect(200);
      expect(await getCurrentStock(teaId)).toBe('200');
      expect(await balance()).toBe('0');
      await post({ items: [line({ invoiceItemId: billItem(teaId) })], total: '244.18' }).expect(409);
    });

    it('shows its returns on the invoice', async () => {
      await post({ items: [line({ invoiceItemId: billItem(teaId) }), line({ quantity: '1' })], total: '366.27' }).expect(201);
      const res = await request(app).get(`/api/invoices/${invoice.id}`).set('Cookie', staff).expect(200);
      // The loose packet too: this is the only bill it can have come from.
      expect(res.body.data.returns).toEqual([
        expect.objectContaining({ returnNumber: 'RN-000001', amount: '366.27', reasons: ['DID_NOT_SELL'] }),
      ]);
      expect(res.body.data.items.find((item: { productId: string }) => item.productId === teaId).returnedQuantity).toBe('3');
    });

    it('finds bills by customer, number and product, and says which have nothing left', async () => {
      const find = async (query: object) =>
        (await request(app).get('/api/sales-returns/bills').query(query).set('Cookie', staff).expect(200)).body.data;
      expect(await find({ customerId, search: 'basmati' })).toEqual([
        expect.objectContaining({ invoiceNumber: 'NT-000001', customerName: 'Bismillah Traders', total: '10500', returnable: true }),
      ]);
      expect(await find({ customerId: otherCustomerId })).toEqual([]);
      await post({
        items: [
          line({ quantity: '10', invoiceItemId: billItem(teaId) }),
          line({ productId: riceId, quantity: '4', invoiceItemId: billItem(riceId) }),
        ],
        total: '10500',
      }).expect(201);
      expect((await find({ search: '000001' }))[0].returnable).toBe(false);
    });
  });

  describe('what a customer bought', () => {
    const bought = async (cookies = staff) =>
      (await request(app).get(`/api/sales-returns/customers/${customerId}/bought`).set('Cookie', cookies).expect(200)).body.data;

    it('gives the last price in every unit, and how much is still out', async () => {
      await post({ items: [line({ quantity: '3' })], total: '366.27' }).expect(201);
      await sell({ customerId, items: [{ productId: teaId, unitId: cartonId, quantity: '1', unitPrice: '2880' }], discount: '0' });
      const tea = (await bought()).products.find((row: { productId: string }) => row.productId === teaId);
      const base = await prisma.product.findUniqueOrThrow({ where: { id: teaId }, select: { baseUnitId: true } });
      expect(tea).toMatchObject({
        bought: '34',
        returned: '3',
        invoiceNumber: 'NT-000002',
        prices: { [base.baseUnitId]: '120', [cartonId]: '2880' },
      });
    });

    it('sends costs only to those who may see them', async () => {
      const role = await prisma.role.findUniqueOrThrow({ where: { slug: 'staff' } });
      const cost = async () => (await bought()).products.find((row: { productId: string }) => row.productId === teaId).cost;
      expect(await cost()).toBe('100');
      await prisma.rolePermission.deleteMany({ where: { roleId: role.id, permission: 'costs.view' } });
      staff = await signIn(app, await createTestUser({ role: 'staff' }));
      expect(await cost()).toBeUndefined();
    });
  });

  describe('cancelling', () => {
    it('puts stock, balance, cash and profit back', async () => {
      const before = await profit();
      const saved = await post({ items: [line({ unitPrice: '125' }), line({ unitPrice: '125', reason: 'EXPIRED', restock: false })], total: '500', cashPaid: '200' }).expect(201);
      const res = await cancel(saved.body.data.id).expect(200);
      expect(res.body.data).toMatchObject({ status: 'CANCELLED', cancelReason: 'Wrong customer' });
      expect(await getCurrentStock(teaId)).toBe('190');
      expect(await balance()).toBe('5500');
      expect(await inHand()).toBe('5000');
      expect(await profit()).toEqual(before);
      await cancel(saved.body.data.id).expect(409);
    });

    it('is refused once the goods have been sold again', async () => {
      const saved = await post({ items: [line()], total: '244.18' }).expect(201);
      await sell({ customerId, items: [{ productId: teaId, quantity: '192', unitPrice: '125' }] });
      await cancel(saved.body.data.id).expect(409);
      expect((await prisma.salesReturn.findFirstOrThrow()).status).toBe('POSTED');
    });

    it('needs a reason, and the administrator', async () => {
      const saved = await post({ items: [line()], total: '244.18' }).expect(201);
      await cancel(saved.body.data.id, staff).expect(403);
      await request(app).post(`/api/sales-returns/${saved.body.data.id}/cancel`).set('Cookie', admin).send({}).expect(422);
    });

    it('is undone once when pressed twice at once', async () => {
      const saved = await post({ items: [line()], total: '244.18' }).expect(201);
      const answers = await Promise.all([cancel(saved.body.data.id), cancel(saved.body.data.id)]);
      expect(answers.map((res) => res.status).sort()).toEqual([200, 409]);
      expect(await balance()).toBe('5500');
    });
  });

  describe('the figures', () => {
    const get = async (path: string, query: object = {}) =>
      (await request(app).get(path).query(query).set('Cookie', admin).expect(200)).body.data;
    /** Rs 250 back on the shelf and Rs 250 written off; each cost 200. */
    const bringBack = () =>
      post({ items: [line({ unitPrice: '125' }), line({ unitPrice: '125', reason: 'DAMAGED', restock: false })], total: '500' }).expect(201);

    it('takes returns off sales and profit, and counts the loss once', async () => {
      expect(await profit()).toMatchObject({ sales: '10500', returns: '0', revenue: '10500', costOfGoodsSold: '9400', grossProfit: '1100', returnsLost: '0', netProfit: '1100' });
      await bringBack();
      expect(await profit()).toMatchObject({
        sales: '10500',
        returns: '500',
        revenue: '10000',
        costOfGoodsSold: '9000',
        grossProfit: '1000',
        returnsLost: '200',
        netProfit: '800',
      });
    });

    it('says the same on the dashboard, its charts and the reports', async () => {
      await bringBack();
      const summary = await get('/api/dashboard/summary');
      expect(summary.profit.today).toMatchObject({ sales: '10500', returns: '500', revenue: '10000', grossProfit: '1000', returnsLost: '200', netProfit: '800', grossMargin: '10.0' });
      expect(summary.profitTrend.at(-1).grossProfit).toBe('1000');
      // Today's sales stay what was sold: they are split into paid and credit.
      expect(summary.sales.todayTotal).toBe('10500');

      const charts = await get('/api/dashboard/charts');
      expect(charts.salesOverview.at(-1)).toMatchObject({ total: '10000', cost: '9000', profit: '1000', invoices: 1 });
      const insight = await get('/api/dashboard/sales');
      expect(insight.months.at(-1)).toMatchObject({ sales: '10000', grossProfit: '1000' });
      // By line, before the 250 off the whole bill.
      expect(insight.categories[0]).toMatchObject({ sales: '10250', grossProfit: '1250' });

      const statement = await get('/api/reports/profit-summary');
      expect(statement.rows.map((row: { line: string; amount: string }) => [row.line.trim(), row.amount])).toEqual([
        ['Sales revenue', '10500'],
        ['Less returns', '-500'],
        ['Net sales', '10000'],
        ['Cost of goods sold', '-9000'],
        ['Gross profit', '1000'],
        ['Returned goods lost', '-200'],
        ['Total expenses', '0'],
        ['Net profit', '800'],
      ]);

      const byProduct = await get('/api/reports/profit');
      const total = byProduct.rows.reduce((sum: number, row: { grossProfit: string }) => sum + Number(row.grossProfit), 0);
      expect(total).toBe(1000);
      expect(byProduct.rows.find((row: { sku: string }) => row.sku === 'TEA')).toMatchObject({ quantity: '6', revenue: '750', cost: '600', grossProfit: '150' });
    });

    it('shows a return of older goods as less than nothing sold, not as two minus signs', async () => {
      await prisma.invoice.updateMany({ data: { date: new Date('2020-05-05T10:00:00Z') } });
      await bringBack();
      const statement = await get('/api/reports/profit-summary', { dateFrom: '2021-01-01' });
      expect(statement.rows.find((row: { line: string }) => row.line === 'Cost of goods sold').amount).toBe('400');
      expect(statement.rows.find((row: { line: string }) => row.line === 'Net profit').amount).toBe('-300');
    });

    it('names the return on the ledger and the statement', async () => {
      const saved = await bringBack();
      await cancel(saved.body.data.id).expect(200);
      const ledger = await get(`/api/credits/customers/${customerId}/ledger`);
      expect(ledger.entries.slice(0, 2)).toEqual([
        expect.objectContaining({ type: 'REVERSAL', returnNumber: 'RN-000001', amount: '500' }),
        expect.objectContaining({ type: 'RETURN', returnNumber: 'RN-000001', amount: '-500' }),
      ]);
      const statement = await buildStatement('customer', customerId, {});
      expect(statement.entries.slice(-2).map((entry) => [entry.description, entry.reference])).toEqual([
        ['Goods returned', 'RN-000001'],
        ['Reversal (cancelled return)', 'RN-000001'],
      ]);
    });

    it('leaves the age of a debt alone when a return is cancelled', async () => {
      await prisma.customerTransaction.updateMany({ data: { createdAt: new Date(Date.now() - 40 * 86_400_000) } });
      const before = (await getRecoveryStatuses({ customerIds: [customerId] })).get(customerId);
      const saved = await bringBack();
      await cancel(saved.body.data.id).expect(200);
      expect((await getRecoveryStatuses({ customerIds: [customerId] })).get(customerId)).toEqual(before);
    });
  });

  describe('the list', () => {
    beforeEach(async () => {
      await sell({ customerId: otherCustomerId, items: [{ productId: riceId, quantity: '1', unitPrice: '2500' }] });
      await post({ items: [line({ unitPrice: '125' })], total: '250', cashPaid: '50' }).expect(201);
      await post({ customerId: otherCustomerId, items: [line({ productId: riceId, quantity: '1', reason: 'DAMAGED', restock: false })], total: '2500' }).expect(201);
    });
    const get = async (path: string, query: object = {}) =>
      (await request(app).get(`/api/sales-returns${path}`).query(query).set('Cookie', staff).expect(200)).body;

    it('finds returns by number, customer, product and reason', async () => {
      const numbers = async (query: object) => (await get('', query)).data.map((row: { returnNumber: string }) => row.returnNumber);
      expect(await numbers({})).toEqual(['RN-000002', 'RN-000001']);
      expect(await numbers({ search: 'madina' })).toEqual(['RN-000002']);
      expect(await numbers({ search: 'tapal' })).toEqual(['RN-000001']);
      expect(await numbers({ search: 'RN-000001' })).toEqual(['RN-000001']);
      expect(await numbers({ reason: 'DAMAGED' })).toEqual(['RN-000002']);
    });

    it('adds them up, leaving cancelled ones out', async () => {
      const { data } = await get('/stats');
      expect(data).toMatchObject({
        total: '2750',
        count: 2,
        restocked: '250',
        lostAtCost: '2100',
        cashPaid: '50',
        offBalance: '2700',
        byReason: [
          { reason: 'DAMAGED', amount: '2500' },
          { reason: 'DID_NOT_SELL', amount: '250' },
        ],
        byProduct: [
          { productId: riceId, name: 'Basmati Rice', amount: '2500' },
          { productId: teaId, name: 'Tapal Tea', amount: '250' },
        ],
      });
      const [latest] = (await get('')).data;
      await cancel(latest.id).expect(200);
      expect((await get('/stats')).data).toMatchObject({ total: '250', count: 1, lostAtCost: '0' });
    });

    it('prints the note on both papers', async () => {
      const [latest] = (await get('')).data;
      for (const paper of ['pdf', 'slip']) {
        const res = await request(app).get(`/api/sales-returns/${latest.id}/${paper}`).set('Cookie', staff).expect(200);
        expect(res.headers['content-type']).toBe('application/pdf');
        expect(res.headers['content-disposition']).toContain('return-RN-000002');
      }
    });

    it('is closed to an order booker', async () => {
      const booker = await signIn(app, await createTestUser({ role: 'order-booker' }));
      await request(app).get('/api/sales-returns').set('Cookie', booker).expect(403);
      await post({ items: [line()], total: '244.18' }, booker).expect(403);
    });
  });
});
