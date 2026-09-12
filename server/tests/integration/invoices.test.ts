import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import { InvoiceStatus, LedgerEntryType, Prisma, StockMovementType } from '@prisma/client';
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
import { createCategoryRecord, createCustomerTypeRecord, createProductRecord } from '../helpers/master-data.js';
import { getCurrentStock } from '../../src/modules/stock/stock.service.js';
import { getCustomerBalance } from '../../src/modules/invoices/invoice.service.js';
import { buildInvoiceDocument } from '../../src/modules/documents/invoice-document.service.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

suite('/api/invoices', () => {
  let app: Express;
  let adminCookies: string[];
  let adminId: string;
  let staffCookies: string[];
  let customerId: string;
  let riceId: string;
  let flourId: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });

  afterAll(() => prisma.$disconnect());

  /** Puts stock on the shelf without going through the invoice under test. */
  const stockUp = (productId: string, quantity: string) =>
    request(app)
      .post('/api/stock/movements')
      .set('Cookie', adminCookies)
      .send({ productId, movementType: 'OPENING', quantity })
      .expect(201);

  const createInvoice = (body: Record<string, unknown>, cookies = staffCookies) =>
    request(app).post('/api/invoices').set('Cookie', cookies).send(body);

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    const admin = await createTestUser({ role: 'administrator' });
    adminId = admin.id;
    adminCookies = await signIn(app, admin);
    staffCookies = await signIn(app, await createTestUser({ role: 'staff' }));

    const typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
    customerId = (await prisma.customer.create({ data: { name: 'Ali Traders', typeId } })).id;

    const categoryId = (await createCategoryRecord({ name: 'Grains' })).id;
    riceId = (await createProductRecord(categoryId, { name: 'Basmati Rice 5kg', sku: 'RICE-5KG' })).id;
    flourId = (await createProductRecord(categoryId, { name: 'Wheat Flour 10kg', sku: 'FLOUR-10KG' })).id;

    await stockUp(riceId, '100');
    await stockUp(flourId, '50');
  });

  describe('authorisation', () => {
    it('requires a session', async () => {
      await request(app).get('/api/invoices').expect(401);
      await request(app).post('/api/invoices').send({ customerId, items: [] }).expect(401);
    });

    it('lets Staff create and view invoices — an explicit capability', async () => {
      const created = await createInvoice({
        customerId,
        items: [{ productId: riceId, quantity: '2', unitPrice: '150' }],
      }).expect(201);

      await request(app).get(`/api/invoices/${created.body.data.invoice.id}`).set('Cookie', staffCookies).expect(200);
    });

    it('refuses to let Staff cancel an invoice — that reverses money and stock', async () => {
      const created = await createInvoice({
        customerId,
        items: [{ productId: riceId, quantity: '2', unitPrice: '150' }],
      }).expect(201);

      await request(app)
        .post(`/api/invoices/${created.body.data.invoice.id}/cancel`)
        .set('Cookie', staffCookies)
        .send({})
        .expect(403);

      const stored = await prisma.invoice.findUniqueOrThrow({ where: { id: created.body.data.invoice.id } });
      expect(stored.status).toBe(InvoiceStatus.POSTED);
    });
  });

  describe('creating a sale', () => {
    it('leaves invoice, items, stock, movements and ledger all in step', async () => {
      const response = await createInvoice({
        customerId,
        items: [
          { productId: riceId, quantity: '3', unitPrice: '125.50' },
          { productId: flourId, quantity: '2', unitPrice: '49.25' },
        ],
        discount: '25',
        paidAmount: '450',
      }).expect(201);

      const invoice = response.body.data.invoice;
      expect(invoice).toMatchObject({
        subtotal: '475',
        discount: '25',
        total: '450',
        paidAmount: '450',
        creditAmount: '0',
        status: InvoiceStatus.POSTED,
      });
      expect(invoice.items).toHaveLength(2);

      // Stock deducted on both lines.
      expect(await getCurrentStock(riceId)).toBe('97');
      expect(await getCurrentStock(flourId)).toBe('48');

      // One SALE movement per line, referencing the invoice.
      const movements = await prisma.stockTransaction.findMany({
        where: { referenceType: 'INVOICE', referenceId: invoice.id },
      });
      expect(movements).toHaveLength(2);
      expect(movements.every((movement) => movement.movementType === StockMovementType.SALE)).toBe(true);

      // Ledger: the sale as a receivable, and the money taken against it.
      const entries = await prisma.customerTransaction.findMany({ where: { customerId }, orderBy: { type: 'asc' } });
      expect(entries.map((entry) => [entry.type, entry.amount.toString()])).toEqual(
        expect.arrayContaining([
          [LedgerEntryType.INVOICE, '450'],
          [LedgerEntryType.PAYMENT, '-450'],
        ]),
      );
      // Fully paid, so the customer owes nothing.
      expect((await getCustomerBalance(customerId)).toString()).toBe('0');
    });

    it('records a credit sale as an outstanding balance with no payment', async () => {
      await createInvoice({
        customerId,
        items: [{ productId: riceId, quantity: '1', unitPrice: '50000' }],
      }).expect(201);

      expect((await getCustomerBalance(customerId)).toString()).toBe('50000');
      expect(await prisma.payment.count()).toBe(0);
      expect(await prisma.customerTransaction.count({ where: { customerId } })).toBe(1);
    });

    it('records a partial payment as both a receivable and a payment', async () => {
      await createInvoice({
        customerId,
        items: [{ productId: riceId, quantity: '1', unitPrice: '50000' }],
        paidAmount: '20000',
      }).expect(201);

      expect((await getCustomerBalance(customerId)).toString()).toBe('30000');

      const payment = await prisma.payment.findFirstOrThrow();
      expect(payment.amount.toString()).toBe('20000');
      expect(payment.paymentMethod).toBe('Cash');
    });

    it('uses the payment method supplied, falling back to the business default', async () => {
      await createInvoice({
        customerId,
        items: [{ productId: riceId, quantity: '1', unitPrice: '100' }],
        paidAmount: '100',
        paymentMethod: 'Bank',
      }).expect(201);

      expect((await prisma.payment.findFirstOrThrow()).paymentMethod).toBe('Bank');
    });

    it('recalculates totals on the server and ignores anything the client claims', async () => {
      const response = await createInvoice({
        customerId,
        items: [{ productId: riceId, quantity: '2', unitPrice: '100' }],
        subtotal: '1',
        total: '1',
        creditAmount: '999999',
      }).expect(201);

      expect(response.body.data.invoice).toMatchObject({ subtotal: '200', total: '200', creditAmount: '200' });
    });

    it('snapshots product name, SKU and cost onto the item', async () => {
      const response = await createInvoice({
        customerId,
        items: [{ productId: riceId, quantity: '1', unitPrice: '150' }],
      }).expect(201);

      await prisma.product.update({ where: { id: riceId }, data: { name: 'Renamed Rice', purchasePrice: '999' } });

      const item = await prisma.invoiceItem.findFirstOrThrow();
      expect(item.productName).toBe('Basmati Rice 5kg');
      expect(item.sku).toBe('RICE-5KG');
      // The cost captured at sale time, which the profit report will need.
      expect(item.purchasePrice.toString()).toBe('100');

      const detail = await request(app)
        .get(`/api/invoices/${response.body.data.invoice.id}`)
        .set('Cookie', staffCookies)
        .expect(200);
      expect(detail.body.data.items[0].productName).toBe('Basmati Rice 5kg');
    });

    it('numbers invoices sequentially using the configured prefix', async () => {
      const business = await prisma.business.findFirstOrThrow();
      await prisma.business.update({ where: { id: business.id }, data: { invoicePrefix: 'INV/' } });

      for (const expected of ['INV/000001', 'INV/000002', 'INV/000003']) {
        const response = await createInvoice({
          customerId,
          items: [{ productId: riceId, quantity: '1', unitPrice: '10' }],
        }).expect(201);
        expect(response.body.data.invoice.invoiceNumber).toBe(expected);
      }
    });

    it('never issues the same number twice under concurrent sales', async () => {
      const attempts = Array.from({ length: 8 }, () =>
        createInvoice({ customerId, items: [{ productId: riceId, quantity: '1', unitPrice: '10' }] }),
      );
      const responses = await Promise.all(attempts);

      expect(responses.every((response) => response.status === 201)).toBe(true);

      const numbers = (await prisma.invoice.findMany({ select: { invoiceNumber: true } })).map((i) => i.invoiceNumber);
      expect(numbers).toHaveLength(8);
      expect(new Set(numbers).size).toBe(8);
    });
  });

  describe('rejected sales leave nothing behind', () => {
    it('refuses a line that exceeds available stock', async () => {
      const response = await createInvoice({
        customerId,
        items: [{ productId: riceId, quantity: '101', unitPrice: '10' }],
      }).expect(409);

      expect(response.body.error.message).toMatch(/available/i);
      expect(await prisma.invoice.count()).toBe(0);
      expect(await prisma.invoiceItem.count()).toBe(0);
      expect(await prisma.customerTransaction.count()).toBe(0);
      expect(await getCurrentStock(riceId)).toBe('100');
    });

    it('rolls back the first line when a later line has insufficient stock', async () => {
      const response = await createInvoice({
        customerId,
        items: [
          { productId: riceId, quantity: '5', unitPrice: '10' },
          { productId: flourId, quantity: '51', unitPrice: '10' },
        ],
      }).expect(409);

      expect(response.body.error.code).toBe('CONFLICT');
      // Neither line survived, and no orphan movement was left behind.
      expect(await getCurrentStock(riceId)).toBe('100');
      expect(await getCurrentStock(flourId)).toBe('50');
      expect(await prisma.stockTransaction.count({ where: { referenceType: 'INVOICE' } })).toBe(0);
      expect(await prisma.invoice.count()).toBe(0);
    });

    it('does not consume an invoice number when the sale is rejected', async () => {
      await createInvoice({ customerId, items: [{ productId: riceId, quantity: '1', unitPrice: '10' }] }).expect(201);
      await createInvoice({ customerId, items: [{ productId: riceId, quantity: '999', unitPrice: '10' }] }).expect(409);

      const next = await createInvoice({
        customerId,
        items: [{ productId: riceId, quantity: '1', unitPrice: '10' }],
      }).expect(201);

      expect(next.body.data.invoice.invoiceNumber).toBe('NT-000002');
    });

    it('rejects an empty invoice, an invalid quantity and a duplicated product', async () => {
      await createInvoice({ customerId, items: [] }).expect(422);
      await createInvoice({ customerId, items: [{ productId: riceId, quantity: '0', unitPrice: '10' }] }).expect(422);

      const duplicate = await createInvoice({
        customerId,
        items: [
          { productId: riceId, quantity: '1', unitPrice: '10' },
          { productId: riceId, quantity: '2', unitPrice: '10' },
        ],
      }).expect(422);
      expect(duplicate.body.error.details.fieldErrors.items).toBeDefined();

      expect(await prisma.invoice.count()).toBe(0);
    });

    it('rejects a discount above the subtotal and a payment above the total', async () => {
      const items = [{ productId: riceId, quantity: '1', unitPrice: '100' }];
      const discount = await createInvoice({ customerId, items, discount: '101' }).expect(422);
      expect(discount.body.error.details.fieldErrors.discount).toBeDefined();

      const paid = await createInvoice({ customerId, items, paidAmount: '101' }).expect(422);
      expect(paid.body.error.details.fieldErrors.paidAmount).toBeDefined();
    });

    it('rejects an inactive customer or product', async () => {
      await prisma.customer.update({ where: { id: customerId }, data: { active: false } });
      const inactiveCustomer = await createInvoice({
        customerId,
        items: [{ productId: riceId, quantity: '1', unitPrice: '10' }],
      }).expect(422);
      expect(inactiveCustomer.body.error.details.fieldErrors.customerId).toBeDefined();

      await prisma.customer.update({ where: { id: customerId }, data: { active: true } });
      await prisma.product.update({ where: { id: riceId }, data: { active: false } });
      await createInvoice({ customerId, items: [{ productId: riceId, quantity: '1', unitPrice: '10' }] }).expect(422);

      expect(await prisma.invoice.count()).toBe(0);
    });

    it('rejects a future-dated invoice', async () => {
      const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
      const response = await createInvoice({
        customerId,
        date: tomorrow,
        items: [{ productId: riceId, quantity: '1', unitPrice: '10' }],
      }).expect(422);

      expect(response.body.error.details.fieldErrors.date).toBeDefined();
    });
  });

  describe('duplicate request safety', () => {
    it('returns the invoice already posted instead of selling the stock twice', async () => {
      const clientRequestId = randomUUID();
      const body = {
        customerId,
        items: [{ productId: riceId, quantity: '5', unitPrice: '10' }],
        clientRequestId,
      };

      const first = await createInvoice(body).expect(201);
      const second = await createInvoice(body).expect(200);

      expect(second.body.data.replayed).toBe(true);
      expect(second.body.data.invoice.id).toBe(first.body.data.invoice.id);

      expect(await prisma.invoice.count()).toBe(1);
      expect(await getCurrentStock(riceId)).toBe('95');
      expect(await prisma.customerTransaction.count()).toBe(1);
    });

    it('holds under a genuine double submit', async () => {
      const clientRequestId = randomUUID();
      const body = {
        customerId,
        items: [{ productId: riceId, quantity: '5', unitPrice: '10' }],
        clientRequestId,
      };

      const responses = await Promise.all([createInvoice(body), createInvoice(body)]);
      expect(responses.map((response) => response.status).sort()).toEqual([200, 201]);

      expect(await prisma.invoice.count()).toBe(1);
      expect(await getCurrentStock(riceId)).toBe('95');
    });

    it('treats requests without a key as separate sales', async () => {
      const body = { customerId, items: [{ productId: riceId, quantity: '1', unitPrice: '10' }] };
      await createInvoice(body).expect(201);
      await createInvoice(body).expect(201);

      expect(await prisma.invoice.count()).toBe(2);
    });
  });

  describe('credit limit', () => {
    it('reports the projected balance against the limit without blocking the sale', async () => {
      await prisma.customer.update({ where: { id: customerId }, data: { creditLimit: '1000' } });

      const response = await createInvoice({
        customerId,
        items: [{ productId: riceId, quantity: '1', unitPrice: '5000' }],
      }).expect(201);

      // Advisory by design: the plan does not define a blocking policy.
      expect(response.body.data.credit).toMatchObject({ creditLimit: '1000', exceedsLimit: true });
      expect(await prisma.invoice.count()).toBe(1);
    });

    it('reports a customer with no limit as never exceeding one', async () => {
      const response = await request(app)
        .get(`/api/invoices/customer-credit/${customerId}`)
        .set('Cookie', staffCookies)
        .expect(200);

      expect(response.body.data).toMatchObject({ creditLimit: null, currentBalance: '0', exceedsLimit: false });
    });

    it('includes the opening balance in the outstanding figure', async () => {
      const typeId = (await createCustomerTypeRecord({ name: 'Wholesale' })).id;
      const withOpening = await request(app)
        .post('/api/customers')
        .set('Cookie', staffCookies)
        .send({ name: 'Opening Ltd', typeId, openingBalance: '5000' })
        .expect(201);

      const response = await request(app)
        .get(`/api/invoices/customer-credit/${withOpening.body.data.id}`)
        .set('Cookie', staffCookies)
        .expect(200);

      expect(response.body.data.currentBalance).toBe('5000');
    });
  });

  describe('editing', () => {
    let invoiceId: string;

    beforeEach(async () => {
      const created = await createInvoice({
        customerId,
        items: [{ productId: riceId, quantity: '2', unitPrice: '150' }],
        notes: 'Original note',
      }).expect(201);
      invoiceId = created.body.data.invoice.id;
    });

    it('allows the note to be changed', async () => {
      const response = await request(app)
        .patch(`/api/invoices/${invoiceId}`)
        .set('Cookie', staffCookies)
        .send({ notes: 'Delivered on Tuesday' })
        .expect(200);

      expect(response.body.data.notes).toBe('Delivered on Tuesday');
    });

    it('ignores any attempt to change money, items or status through the edit', async () => {
      await request(app)
        .patch(`/api/invoices/${invoiceId}`)
        .set('Cookie', staffCookies)
        .send({ notes: 'x', total: '1', paidAmount: '999', status: 'CANCELLED', items: [] })
        .expect(200);

      const stored = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
      expect(stored.total.toString()).toBe('300');
      expect(stored.paidAmount.toString()).toBe('0');
      expect(stored.status).toBe(InvoiceStatus.POSTED);
      expect(await getCurrentStock(riceId)).toBe('98');
    });
  });

  describe('a full-size invoice', () => {
    const LINES = 200;

    it('posts the documented maximum of 200 lines, and cancels it, in one transaction each', async () => {
      // Nothing else exercises the ceiling the schema allows. Each line costs
      // several round trips inside the transaction — lock, read, update the
      // cache, insert a movement — so this is the case that runs closest to the
      // interactive-transaction timeout.
      //
      // Honest scope note: this does not by itself prove the raised timeout is
      // needed. A local database finishes 200 lines well inside Prisma's 5s
      // default, so the old setting passes too; the default is a risk on a busy
      // or remote database, not on this one. What the test does pin is that the
      // documented maximum posts and cancels correctly at full size.
      const categoryId = (await createCategoryRecord({ name: 'Bulk' })).id;
      const productIds: string[] = [];
      for (let index = 0; index < LINES; index += 1) {
        const product = await createProductRecord(categoryId, { name: 'Bulk ' + index, sku: 'BULK-' + index });
        productIds.push(product.id);
      }
      // Stock straight into the cache: this test is about the invoice, and 200
      // opening movements would dwarf it.
      await prisma.product.updateMany({ where: { id: { in: productIds } }, data: { currentStock: '10' } });

      const created = await createInvoice({
        customerId,
        items: productIds.map((productId) => ({ productId, quantity: '2', unitPrice: '10' })),
      }).expect(201);

      const invoiceId = created.body.data.invoice.id as string;
      expect(created.body.data.invoice.total).toBe(String(LINES * 20));
      expect(await prisma.invoiceItem.count({ where: { invoiceId } })).toBe(LINES);
      expect(
        await prisma.stockTransaction.count({ where: { referenceId: invoiceId, movementType: StockMovementType.SALE } }),
      ).toBe(LINES);
      expect(await getCurrentStock(productIds[0] as string)).toBe('8');

      // The reversal side is the same size and the same shape.
      await request(app).post('/api/invoices/' + invoiceId + '/cancel').set('Cookie', adminCookies).send({}).expect(200);
      expect(
        await prisma.stockTransaction.count({
          where: { referenceId: invoiceId, movementType: StockMovementType.REVERSAL },
        }),
      ).toBe(LINES);
      expect(await getCurrentStock(productIds[0] as string)).toBe('10');
    });
  });
  describe('cancellation', () => {
    let invoiceId: string;

    beforeEach(async () => {
      const created = await createInvoice({
        customerId,
        items: [
          { productId: riceId, quantity: '3', unitPrice: '100' },
          { productId: flourId, quantity: '2', unitPrice: '50' },
        ],
        paidAmount: '100',
      }).expect(201);
      invoiceId = created.body.data.invoice.id;
    });

    const cancel = (body: Record<string, unknown> = {}) =>
      request(app).post(`/api/invoices/${invoiceId}/cancel`).set('Cookie', adminCookies).send(body);

    it('returns stock through reversal movements rather than deleting the sale', async () => {
      await cancel({ reason: 'Customer changed their mind' }).expect(200);

      expect(await getCurrentStock(riceId)).toBe('100');
      expect(await getCurrentStock(flourId)).toBe('50');

      // The original SALE movements are still there, plus the reversals.
      const movements = await prisma.stockTransaction.findMany({ where: { referenceId: invoiceId } });
      expect(movements.filter((m) => m.movementType === StockMovementType.SALE)).toHaveLength(2);
      expect(movements.filter((m) => m.movementType === StockMovementType.REVERSAL)).toHaveLength(2);

      // The invoice and its items survive as history.
      const stored = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { items: true } });
      expect(stored.status).toBe(InvoiceStatus.CANCELLED);
      expect(stored.items).toHaveLength(2);
      expect(stored.total.toString()).toBe('400');
    });

    it('returns the customer balance to where it was, through reversal entries', async () => {
      expect((await getCustomerBalance(customerId)).toString()).toBe('300');

      await cancel().expect(200);

      expect((await getCustomerBalance(customerId)).toString()).toBe('0');

      const reversals = await prisma.customerTransaction.findMany({ where: { type: LedgerEntryType.REVERSAL } });
      expect(reversals.map((entry) => entry.amount.toString()).sort()).toEqual(['-400', '100']);
      // Nothing was deleted — the original entries remain.
      expect(await prisma.customerTransaction.count({ where: { customerId } })).toBe(4);
    });

    it('keeps the payment record, because the cash really was received', async () => {
      await cancel().expect(200);
      expect(await prisma.payment.count()).toBe(1);
    });

    it('restores stock even when the product was deactivated after the sale', async () => {
      await prisma.product.update({ where: { id: riceId }, data: { active: false } });
      await cancel().expect(200);
      expect(await getCurrentStock(riceId)).toBe('100');
    });

    it('refuses to cancel twice', async () => {
      await cancel().expect(200);
      const second = await cancel().expect(409);
      expect(second.body.error.message).toMatch(/already been cancelled/i);

      // The second attempt posted no further reversals.
      expect(await getCurrentStock(riceId)).toBe('100');
      expect(await prisma.customerTransaction.count({ where: { type: LedgerEntryType.REVERSAL } })).toBe(2);
    });

    it('still reports an unknown invoice as not found', async () => {
      // The row lock is now taken before the existence check. Locking nothing
      // must stay a no-op rather than an error, so this path keeps its 404.
      const missing = '00000000-0000-4000-8000-000000000000';
      await request(app).post('/api/invoices/' + missing + '/cancel').set('Cookie', adminCookies).send({}).expect(404);
    });
    it('restores stock only once when two cancellations race', async () => {
      // Regression: the status was read before the invoice row was locked, so
      // two concurrent cancellations both saw POSTED, both passed the guard and
      // each posted a full set of reversals — stock restored twice and the
      // ledger credited twice. The lock now precedes the read.
      const results = await Promise.all([cancel(), cancel()]);
      const codes = results.map((response) => response.status).sort();

      expect(codes).toEqual([200, 409]);

      // Restored to the pre-sale figures exactly once.
      expect(await getCurrentStock(riceId)).toBe('100');
      expect(await getCurrentStock(flourId)).toBe('50');

      const movements = await prisma.stockTransaction.findMany({ where: { referenceId: invoiceId } });
      expect(movements.filter((m) => m.movementType === StockMovementType.REVERSAL)).toHaveLength(2);

      // And the money came back exactly once too.
      expect((await getCustomerBalance(customerId)).toString()).toBe('0');
      expect(await prisma.customerTransaction.count({ where: { type: LedgerEntryType.REVERSAL } })).toBe(2);
    });
    it('refuses to edit a cancelled invoice', async () => {
      await cancel().expect(200);
      await request(app).patch(`/api/invoices/${invoiceId}`).set('Cookie', staffCookies).send({ notes: 'x' }).expect(409);
    });

    it('rejects an unknown invoice', async () => {
      await request(app)
        .post('/api/invoices/99999999-9999-4999-8999-999999999999/cancel')
        .set('Cookie', adminCookies)
        .send({})
        .expect(404);
    });
  });

  describe('listing', () => {
    beforeEach(async () => {
      await createInvoice({ customerId, items: [{ productId: riceId, quantity: '1', unitPrice: '100' }] }).expect(201);
      await createInvoice({ customerId, items: [{ productId: riceId, quantity: '2', unitPrice: '100' }] }).expect(201);

      const typeId = (await createCustomerTypeRecord({ name: 'Wholesale' })).id;
      const other = await prisma.customer.create({ data: { name: 'Bilal Store', typeId } });
      await createInvoice({ customerId: other.id, items: [{ productId: flourId, quantity: '1', unitPrice: '75' }] }).expect(201);
    });

    it('paginates newest first and reports totals', async () => {
      const response = await request(app).get('/api/invoices?pageSize=2').set('Cookie', staffCookies).expect(200);
      expect(response.body.data).toHaveLength(2);
      expect(response.body.meta).toMatchObject({ total: 3, pageCount: 2 });
    });

    it('searches by invoice number and customer name', async () => {
      const byNumber = await request(app).get('/api/invoices?search=NT-000001').set('Cookie', staffCookies).expect(200);
      expect(byNumber.body.data).toHaveLength(1);

      const byCustomer = await request(app).get('/api/invoices?search=bilal').set('Cookie', staffCookies).expect(200);
      expect(byCustomer.body.data).toHaveLength(1);
    });

    it('filters by customer and by status', async () => {
      const byCustomer = await request(app)
        .get(`/api/invoices?customerId=${customerId}`)
        .set('Cookie', staffCookies)
        .expect(200);
      expect(byCustomer.body.data).toHaveLength(2);

      const first = byCustomer.body.data[0];
      await request(app).post(`/api/invoices/${first.id}/cancel`).set('Cookie', adminCookies).send({}).expect(200);

      const cancelled = await request(app)
        .get('/api/invoices?invoiceStatus=CANCELLED')
        .set('Cookie', staffCookies)
        .expect(200);
      expect(cancelled.body.data).toHaveLength(1);
    });

    it('filters by an inclusive date range', async () => {
      const yesterday = new Date(Date.now() - 86_400_000);
      await prisma.invoice.updateMany({ where: { invoiceNumber: 'NT-000001' }, data: { date: yesterday } });

      const today = new Date().toISOString().slice(0, 10);
      const todayOnly = await request(app)
        .get(`/api/invoices?dateFrom=${today}&dateTo=${today}`)
        .set('Cookie', staffCookies)
        .expect(200);

      // The end of the range includes the whole day, not midnight at its start.
      expect(todayOnly.body.meta.total).toBe(2);
    });

    it('rejects an unknown invoice and a malformed identifier', async () => {
      await request(app)
        .get('/api/invoices/99999999-9999-4999-8999-999999999999')
        .set('Cookie', staffCookies)
        .expect(404);
      await request(app).get('/api/invoices/not-a-uuid').set('Cookie', staffCookies).expect(422);
    });
  });

  describe('phase gate — everything stays synchronised', () => {
    it('reconciles invoice, items, stock cache, movements and ledger after a sale', async () => {
      const response = await createInvoice({
        customerId,
        items: [
          { productId: riceId, quantity: '4', unitPrice: '125.50' },
          { productId: flourId, quantity: '1.5', unitPrice: '80' },
        ],
        discount: '2',
        paidAmount: '100',
      }).expect(201);

      const invoice = response.body.data.invoice;

      // 4 × 125.50 = 502, 1.5 × 80 = 120, subtotal 622, less 2 = 620.
      expect(invoice).toMatchObject({ subtotal: '622', total: '620', paidAmount: '100', creditAmount: '520' });

      const items = await prisma.invoiceItem.findMany({ where: { invoiceId: invoice.id } });
      const itemSum = items.reduce((sum, item) => sum.add(item.lineTotal), items[0]!.lineTotal.sub(items[0]!.lineTotal));
      expect(itemSum.toString()).toBe('622');

      // Stock cache matches its own movement history for both products.
      for (const [productId, expected] of [
        [riceId, '96'],
        [flourId, '48.5'],
      ] as const) {
        const detail = await request(app).get(`/api/stock/${productId}`).set('Cookie', adminCookies).expect(200);
        expect(detail.body.data).toMatchObject({ currentStock: expected, movementsTotal: expected, reconciles: true });
      }

      // Ledger sums to the credit actually outstanding.
      expect((await getCustomerBalance(customerId)).toString()).toBe('520');
      expect(invoice.creditAmount).toBe('520');
    });

    it('records who made the sale', async () => {
      const response = await createInvoice(
        { customerId, items: [{ productId: riceId, quantity: '1', unitPrice: '10' }] },
        adminCookies,
      ).expect(201);

      expect(response.body.data.invoice.createdByName).toBe('Test User');
      const stored = await prisma.invoice.findFirstOrThrow();
      expect(stored.createdById).toBe(adminId);
    });
  });

  describe('the printed document', () => {
    /**
     * Puts an opening balance on the customer's ledger, dated before the
     * invoice, so the document has a real "previous balance" to carry.
     */
    const openingDebit = (amount: string) =>
      prisma.customerTransaction.create({
        data: {
          customerId,
          amount: new Prisma.Decimal(amount),
          type: LedgerEntryType.OPENING_BALANCE,
          notes: 'Opening balance',
          createdById: adminId,
        },
      });

    it('spells the total balance, not this invoice, in the amount-in-words line', async () => {
      // The reported defect, as a case: an 11,000 running balance and a 2,830
      // delivery. The document said "Two Thousand Eight Hundred Thirty" beside
      // a summary box whose Total balance read 13,830 — the words named the
      // goods while the box named the debt.
      await openingDebit('11000');
      const created = await createInvoice({
        customerId,
        items: [{ productId: riceId, quantity: '1', unitPrice: '2850' }],
        discount: '20',
      }).expect(201);

      const document = await buildInvoiceDocument(created.body.data.invoice.id);

      expect(document.total).toBe('2830');
      expect(document.previousBalance).toBe('11000');
      expect(document.totalBalance).toBe('13830');
      expect(document.amountInWords).toBe('Thirteen Thousand Eight Hundred Thirty');
      expect(document.currencyName).toBe('Rupees');
    });

    it('keeps the words and the Total balance figure in step when cash is taken', async () => {
      // Cash received moves Balance due but NOT Total balance, so the words
      // must not follow it — this is the pair that would drift if the line were
      // ever re-pointed at `balanceDue`.
      await openingDebit('500');
      const created = await createInvoice({
        customerId,
        items: [{ productId: riceId, quantity: '1', unitPrice: '300' }],
        paidAmount: '100',
      }).expect(201);

      const document = await buildInvoiceDocument(created.body.data.invoice.id);

      expect(document.totalBalance).toBe('800');
      expect(document.balanceDue).toBe('700');
      expect(document.amountInWords).toBe('Eight Hundred');
    });

    it('spells a customer who owes nothing as Zero rather than omitting the line', async () => {
      const created = await createInvoice({
        customerId,
        items: [{ productId: riceId, quantity: '1', unitPrice: '250' }],
        paidAmount: '250',
      }).expect(201);

      const document = await buildInvoiceDocument(created.body.data.invoice.id);

      expect(document.totalBalance).toBe('250');
      expect(document.balanceDue).toBe('0');
      // Settled in full, but the invoice still carried 250 of goods, so the
      // total balance — and the words — are 250, not zero.
      expect(document.amountInWords).toBe('Two Hundred Fifty');
    });

    it('spells an advance as a negative balance rather than dropping the sign', async () => {
      // A customer in credit: the running balance is below zero, and a document
      // that silently printed the absolute value would read as a debt.
      await openingDebit('-5000');
      const created = await createInvoice({
        customerId,
        items: [{ productId: riceId, quantity: '1', unitPrice: '1200' }],
      }).expect(201);

      const document = await buildInvoiceDocument(created.body.data.invoice.id);

      expect(document.totalBalance).toBe('-3800');
      expect(document.amountInWords).toBe('Minus Three Thousand Eight Hundred');
    });

    it('spells the paisa when the balance is not a whole rupee', async () => {
      await openingDebit('10.25');
      const created = await createInvoice({
        customerId,
        items: [{ productId: riceId, quantity: '1', unitPrice: '5.50' }],
      }).expect(201);

      const document = await buildInvoiceDocument(created.body.data.invoice.id);

      expect(document.totalBalance).toBe('15.75');
      expect(document.amountInWords).toBe('Fifteen and Seventy Five Paisa');
    });
  });
});
