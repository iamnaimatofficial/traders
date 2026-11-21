import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import { LedgerEntryType, PaymentPartyType } from '@prisma/client';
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

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

suite('/api/payments and /api/credits', () => {
  let app: Express;
  let adminCookies: string[];
  let staffCookies: string[];
  let customerId: string;
  let supplierId: string;
  let typeId: string;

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

    typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;

    // Both parties start with an opening balance, posted through the Phase 2
    // endpoints so the ledger entries are created the way the app creates them.
    const customer = await request(app)
      .post('/api/customers')
      .set('Cookie', staffCookies)
      .send({ name: 'Ali Traders', typeId, openingBalance: '10000' })
      .expect(201);
    customerId = customer.body.data.id;

    const supplier = await request(app)
      .post('/api/suppliers')
      .set('Cookie', adminCookies)
      .send({ companyName: 'Metro Wholesale', openingBalance: '40000' })
      .expect(201);
    supplierId = supplier.body.data.id;
  });

  const pay = (body: Record<string, unknown>, cookies = staffCookies) =>
    request(app).post('/api/payments').set('Cookie', cookies).send(body);

  const customerPayment = (amount: string, extra: Record<string, unknown> = {}) => ({
    partyType: PaymentPartyType.CUSTOMER,
    customerId,
    amount,
    paymentMethod: 'Cash',
    ...extra,
  });

  const supplierPayment = (amount: string, extra: Record<string, unknown> = {}) => ({
    partyType: PaymentPartyType.SUPPLIER,
    supplierId,
    amount,
    paymentMethod: 'Bank',
    ...extra,
  });

  const customerBalance = async () =>
    (await request(app).get(`/api/credits/customers/${customerId}/ledger`).set('Cookie', staffCookies).expect(200)).body
      .data.balance;

  const supplierBalance = async () =>
    (await request(app).get(`/api/credits/suppliers/${supplierId}/ledger`).set('Cookie', adminCookies).expect(200)).body
      .data.balance;

  describe('authorisation', () => {
    it('requires a session', async () => {
      await request(app).get('/api/payments').expect(401);
      await request(app).post('/api/payments').send(customerPayment('100')).expect(401);
      await request(app).get('/api/credits/customers').expect(401);
    });

    it('lets Staff receive a customer payment — an explicit capability', async () => {
      await pay(customerPayment('2500')).expect(201);
    });

    it('refuses to let a role without payments.pay-supplier pay a supplier', async () => {
      const response = await pay(supplierPayment('1000')).expect(403);
      expect(response.body.error.message).toMatch(/permission/i);

      expect(await prisma.payment.count()).toBe(0);
      expect(await supplierBalance()).toBe('40000');
    });

    it('lets Staff read balances and ledgers but not adjust them', async () => {
      await request(app).get('/api/credits/customers').set('Cookie', staffCookies).expect(200);
      await request(app).get(`/api/credits/customers/${customerId}/ledger`).set('Cookie', staffCookies).expect(200);

      await request(app)
        .post(`/api/credits/customers/${customerId}/adjustments`)
        .set('Cookie', staffCookies)
        .send({ direction: 'decrease', amount: '100', reason: 'Write-off' })
        .expect(403);
    });
  });

  describe('customer payments', () => {
    it('writes the payment and its ledger entry together, reducing the balance', async () => {
      const response = await pay(customerPayment('2500', { reference: 'CHQ-4471' })).expect(201);

      expect(response.body.data).toMatchObject({
        balanceBefore: '10000',
        balanceAfter: '7500',
        leavesAdvance: false,
      });
      expect(response.body.data.payment).toMatchObject({
        partyName: 'Ali Traders',
        amount: '2500',
        paymentMethod: 'Cash',
        reference: 'CHQ-4471',
      });

      const entries = await prisma.customerTransaction.findMany({ where: { customerId }, orderBy: { type: 'asc' } });
      expect(entries).toHaveLength(2);

      const payment = entries.find((entry) => entry.type === LedgerEntryType.PAYMENT);
      // Negative: a payment reduces what the customer owes.
      expect(payment?.amount.toString()).toBe('-2500');
      expect(payment?.referenceType).toBe('PAYMENT');
      expect(payment?.referenceId).toBe(response.body.data.payment.id);

      expect(await customerBalance()).toBe('7500');
    });

    it('settles a balance exactly', async () => {
      await pay(customerPayment('10000')).expect(201);
      expect(await customerBalance()).toBe('0');
    });

    it('settles in instalments', async () => {
      await pay(customerPayment('3000')).expect(201);
      await pay(customerPayment('3000')).expect(201);
      const last = await pay(customerPayment('4000')).expect(201);

      expect(last.body.data.balanceAfter).toBe('0');
      expect(await prisma.payment.count()).toBe(3);
    });

    it('accepts an overpayment and reports the advance it creates', async () => {
      // Stated project policy: a payment larger than the balance is accepted and
      // leaves the customer in credit.
      const response = await pay(customerPayment('15000')).expect(201);

      expect(response.body.data).toMatchObject({ balanceAfter: '-5000', leavesAdvance: true });
      expect(await customerBalance()).toBe('-5000');
    });

    it('keeps amounts exact', async () => {
      await pay(customerPayment('0.07')).expect(201);
      expect(await customerBalance()).toBe('9999.93');
    });

    it('rejects a zero, negative or future-dated payment without writing anything', async () => {
      await pay(customerPayment('0')).expect(422);
      await pay(customerPayment('-100')).expect(422);
      await pay(customerPayment('100', { date: new Date(Date.now() + 86_400_000).toISOString() })).expect(422);

      expect(await prisma.payment.count()).toBe(0);
      expect(await prisma.customerTransaction.count({ where: { type: LedgerEntryType.PAYMENT } })).toBe(0);
      expect(await customerBalance()).toBe('10000');
    });

    it('rejects an unknown or inactive customer', async () => {
      await pay({ ...customerPayment('100'), customerId: '99999999-9999-4999-8999-999999999999' }).expect(404);

      await prisma.customer.update({ where: { id: customerId }, data: { active: false } });
      const response = await pay(customerPayment('100')).expect(422);
      expect(response.body.error.details.fieldErrors.customerId).toBeDefined();

      expect(await prisma.payment.count()).toBe(0);
    });

    it('rolls back the payment when its ledger entry cannot be written', async () => {
      const { recordPayment } = await import('../../src/modules/payments/payment.service.js');

      // An actor id with no matching User breaks the ledger row's foreign key
      // after the payment row has already been inserted.
      await expect(
        recordPayment(
          {
            partyType: PaymentPartyType.CUSTOMER,
            customerId,
            amount: '500',
            paymentMethod: 'Cash',
            reference: null,
            notes: null,
          },
          '99999999-9999-4999-8999-999999999999',
        ),
      ).rejects.toThrowError();

      expect(await prisma.payment.count()).toBe(0);
      expect(await customerBalance()).toBe('10000');
    });
  });

  describe('supplier payments', () => {
    it('reduces the payable and records the ledger entry', async () => {
      const response = await pay(supplierPayment('15000'), adminCookies).expect(201);

      expect(response.body.data).toMatchObject({ balanceBefore: '40000', balanceAfter: '25000' });
      expect(response.body.data.payment.partyName).toBe('Metro Wholesale');

      const entry = await prisma.supplierTransaction.findFirstOrThrow({ where: { type: LedgerEntryType.PAYMENT } });
      expect(entry.amount.toString()).toBe('-15000');
      expect(await supplierBalance()).toBe('25000');
    });

    it('rejects an unknown or inactive supplier', async () => {
      await pay({ ...supplierPayment('100'), supplierId: '99999999-9999-4999-8999-999999999999' }, adminCookies).expect(404);

      await prisma.supplier.update({ where: { id: supplierId }, data: { active: false } });
      await pay(supplierPayment('100'), adminCookies).expect(422);
    });
  });

  describe('who received a customer payment', () => {
    const area = async (name: string): Promise<string> =>
      (await prisma.recoveryArea.create({ data: { name, routeDay: 'MONDAY' } })).id;

    /** An order booker working the given rounds. */
    const booker = async (name: string, areaIds: string[] = []) => {
      const user = await createTestUser({ name, role: 'order-booker' });
      for (const areaId of areaIds) await prisma.userRoute.create({ data: { userId: user.id, areaId } });
      return user;
    };

    const receivers = (customer: string | null, cookies = staffCookies) =>
      request(app)
        .get(`/api/payments/receivers${customer ? `?customerId=${customer}` : ''}`)
        .set('Cookie', cookies);

    it('records the booker who collected it, and returns them with the payment and in the log', async () => {
      const imran = await booker('Imran Yousaf');

      const response = await pay(customerPayment('2500', { receivedById: imran.id })).expect(201);

      expect(response.body.data.payment).toMatchObject({ receivedById: imran.id, receivedByName: 'Imran Yousaf' });
      expect((await prisma.payment.findFirstOrThrow()).receivedById).toBe(imran.id);
      const log = await request(app).get('/api/payments').set('Cookie', staffCookies).expect(200);
      expect(log.body.data[0]).toMatchObject({ receivedById: imran.id, receivedByName: 'Imran Yousaf' });
    });

    it('names nobody when none is chosen: money paid at the shop', async () => {
      const response = await pay(customerPayment('2500')).expect(201);

      expect(response.body.data.payment).toMatchObject({ receivedById: null, receivedByName: null });
    });

    it('refuses someone who cannot book orders, an inactive booker or an unknown user, and takes no money', async () => {
      const clerk = await createTestUser({ name: 'Clerk', role: 'staff' });
      const gone = await booker('Gone Booker');
      await prisma.user.update({ where: { id: gone.id }, data: { active: false } });

      for (const receivedById of [clerk.id, gone.id, randomUUID()]) {
        const response = await pay(customerPayment('100', { receivedById })).expect(422);
        expect(response.body.error.details.fieldErrors.receivedById).toBeDefined();
      }

      expect(await prisma.payment.count()).toBe(0);
      expect(await customerBalance()).toBe('10000');
    });

    it('names nobody on a payment to a supplier', async () => {
      const imran = await booker('Imran Yousaf');

      const response = await pay(supplierPayment('100', { receivedById: imran.id }), adminCookies).expect(422);

      expect(response.body.error.details.fieldErrors.receivedById).toBeDefined();
      expect(await prisma.payment.count()).toBe(0);
    });

    it('lists the active users who can book orders, by name, with their rounds', async () => {
      const saddar = await area('Saddar');
      const gulberg = await area('Gulberg');
      const zubair = await booker('Zubair Ahmed', [saddar, gulberg]);
      const imran = await booker('Imran Yousaf');
      const gone = await booker('Gone Booker');
      await prisma.user.update({ where: { id: gone.id }, data: { active: false } });

      const response = await receivers(null).expect(200);

      // The administrator can book orders too, as every permission is theirs; the clerk cannot.
      expect(response.body.data.bookers).toEqual([
        { id: imran.id, name: 'Imran Yousaf', routes: [] },
        { id: expect.any(String), name: 'Test User', routes: [] },
        { id: zubair.id, name: 'Zubair Ahmed', routes: ['Gulberg', 'Saddar'] },
      ]);
      expect(response.body.data.suggestedId).toBeNull();
    });

    it('suggests the booker of the customer’s round, and nobody for a customer on no round', async () => {
      const saddar = await area('Saddar');
      await booker('Imran Yousaf');
      const zubair = await booker('Zubair Ahmed', [saddar]);

      expect((await receivers(customerId).expect(200)).body.data.suggestedId).toBeNull();

      await prisma.customer.update({ where: { id: customerId }, data: { areaId: saddar } });
      expect((await receivers(customerId).expect(200)).body.data.suggestedId).toBe(zubair.id);
    });

    it('on a shared round, suggests the booker recording it, then whoever last booked for the customer, then the first by name', async () => {
      const saddar = await area('Saddar');
      const asim = await booker('Asim Raza', [saddar]);
      const zubair = await booker('Zubair Ahmed', [saddar]);
      await prisma.customer.update({ where: { id: customerId }, data: { areaId: saddar } });

      expect((await receivers(customerId).expect(200)).body.data.suggestedId).toBe(asim.id);

      await prisma.invoice.create({
        data: {
          invoiceNumber: 'NT-000900',
          customerId,
          subtotal: '500',
          total: '500',
          createdById: zubair.id,
          orderBookerId: zubair.id,
        },
      });
      expect((await receivers(customerId).expect(200)).body.data.suggestedId).toBe(zubair.id);

      const asimCookies = await signIn(app, asim);
      expect((await receivers(customerId, asimCookies).expect(200)).body.data.suggestedId).toBe(asim.id);
    });

    it('is for those who receive customer payments', async () => {
      const viewer = await prisma.role.create({
        data: { slug: 'viewer', name: 'Viewer', permissions: { create: [{ permission: 'payments.view' }] } },
      });
      const viewerCookies = await signIn(app, await createTestUser({ roleId: viewer.id }));

      await receivers(customerId, viewerCookies).expect(403);
      await request(app).get('/api/payments/receivers').expect(401);
    });
  });

  describe('duplicate request safety', () => {
    it('returns the payment already recorded instead of taking the money twice', async () => {
      const clientRequestId = randomUUID();
      const body = customerPayment('2500', { clientRequestId });

      const first = await pay(body).expect(201);
      const second = await pay(body).expect(200);

      expect(second.body.data.replayed).toBe(true);
      expect(second.body.data.payment.id).toBe(first.body.data.payment.id);

      expect(await prisma.payment.count()).toBe(1);
      expect(await customerBalance()).toBe('7500');
    });

    it('holds under a genuine double submit', async () => {
      const clientRequestId = randomUUID();
      const body = customerPayment('2500', { clientRequestId });

      const responses = await Promise.all([pay(body), pay(body)]);
      expect(responses.map((response) => response.status).sort()).toEqual([200, 201]);

      expect(await prisma.payment.count()).toBe(1);
      expect(await customerBalance()).toBe('7500');
    });
  });

  describe('the payment log', () => {
    beforeEach(async () => {
      await pay(customerPayment('1000', { reference: 'CHQ-1' })).expect(201);
      await pay(supplierPayment('2000', { reference: 'TRF-9' }), adminCookies).expect(201);
    });

    it('lists both sides together, newest first', async () => {
      const response = await request(app).get('/api/payments').set('Cookie', staffCookies).expect(200);
      expect(response.body.meta.total).toBe(2);
    });

    it('filters by party kind and by the specific party', async () => {
      const customers = await request(app)
        .get(`/api/payments?partyType=${PaymentPartyType.CUSTOMER}`)
        .set('Cookie', staffCookies)
        .expect(200);
      expect(customers.body.data).toHaveLength(1);
      expect(customers.body.data[0].partyName).toBe('Ali Traders');

      const forSupplier = await request(app)
        .get(`/api/payments?supplierId=${supplierId}`)
        .set('Cookie', adminCookies)
        .expect(200);
      expect(forSupplier.body.data).toHaveLength(1);
    });

    it('searches by reference and party name', async () => {
      const byReference = await request(app).get('/api/payments?search=CHQ-1').set('Cookie', staffCookies).expect(200);
      expect(byReference.body.data).toHaveLength(1);

      const byName = await request(app).get('/api/payments?search=metro').set('Cookie', adminCookies).expect(200);
      expect(byName.body.data[0].partyName).toBe('Metro Wholesale');
    });

    it('includes the payment taken with an invoice', async () => {
      const categoryId = (await createCategoryRecord({ name: 'Grains' })).id;
      const productId = (await createProductRecord(categoryId, { sku: 'RICE-5KG' })).id;
      await request(app)
        .post('/api/stock/movements')
        .set('Cookie', adminCookies)
        .send({ productId, movementType: 'OPENING', quantity: '10' })
        .expect(201);

      await request(app)
        .post('/api/invoices')
        .set('Cookie', staffCookies)
        .send({ customerId, items: [{ productId, quantity: '1', unitPrice: '500' }], paidAmount: '500' })
        .expect(201);

      const response = await request(app).get('/api/payments').set('Cookie', staffCookies).expect(200);
      expect(response.body.meta.total).toBe(3);
    });
  });

  describe('outstanding lists', () => {
    it('aggregates balances and summarises the whole book', async () => {
      await request(app)
        .post('/api/customers')
        .set('Cookie', staffCookies)
        .send({ name: 'Settled Ltd', typeId })
        .expect(201);

      const response = await request(app).get('/api/credits/customers').set('Cookie', staffCookies).expect(200);

      // Only the customer who owes something appears under the default filter.
      expect(response.body.data).toHaveLength(1);
      expect(response.body.data[0]).toMatchObject({ name: 'Ali Traders', balance: '10000' });
      expect(response.body.meta.summary).toMatchObject({ totalOutstanding: '10000', partiesOwing: 1 });
    });

    it('separates parties who owe, are settled, and hold an advance', async () => {
      await request(app).post('/api/customers').set('Cookie', staffCookies).send({ name: 'Settled Ltd', typeId }).expect(201);
      await pay(customerPayment('15000')).expect(201);

      const owing = await request(app).get('/api/credits/customers?balance=owing').set('Cookie', staffCookies).expect(200);
      expect(owing.body.data).toHaveLength(0);

      const settled = await request(app).get('/api/credits/customers?balance=settled').set('Cookie', staffCookies).expect(200);
      expect(settled.body.data[0].name).toBe('Settled Ltd');

      const advance = await request(app).get('/api/credits/customers?balance=advance').set('Cookie', staffCookies).expect(200);
      expect(advance.body.data[0]).toMatchObject({ name: 'Ali Traders', balance: '-5000' });
      expect(advance.body.meta.summary).toMatchObject({ totalAdvance: '5000', partiesInAdvance: 1 });
    });

    it('lists supplier payables the same way', async () => {
      const response = await request(app).get('/api/credits/suppliers').set('Cookie', adminCookies).expect(200);
      expect(response.body.data[0]).toMatchObject({ name: 'Metro Wholesale', balance: '40000' });
      expect(response.body.meta.summary.totalOutstanding).toBe('40000');
    });

    it('searches and paginates', async () => {
      await request(app)
        .post('/api/customers')
        .set('Cookie', staffCookies)
        .send({ name: 'Bilal Store', typeId, openingBalance: '500' })
        .expect(201);

      const search = await request(app).get('/api/credits/customers?search=bilal').set('Cookie', staffCookies).expect(200);
      expect(search.body.data).toHaveLength(1);

      const paged = await request(app).get('/api/credits/customers?pageSize=1').set('Cookie', staffCookies).expect(200);
      expect(paged.body.data).toHaveLength(1);
      expect(paged.body.meta).toMatchObject({ total: 2, pageCount: 2 });
      // Ordered by balance, largest first.
      expect(paged.body.data[0].name).toBe('Ali Traders');
    });
  });

  describe('ledgers', () => {
    it('shows a running balance that is correct on any page', async () => {
      await pay(customerPayment('1000')).expect(201);
      await pay(customerPayment('2000')).expect(201);
      await pay(customerPayment('3000')).expect(201);

      const response = await request(app)
        .get(`/api/credits/customers/${customerId}/ledger`)
        .set('Cookie', staffCookies)
        .expect(200);

      // Newest first: 10000 − 1000 − 2000 − 3000.
      expect(response.body.data.entries.map((entry: { runningBalance: string }) => entry.runningBalance)).toEqual([
        '4000',
        '7000',
        '9000',
        '10000',
      ]);
      expect(response.body.data.balance).toBe('4000');

      // The running balance on a later page still counts from the beginning,
      // not from the top of the page.
      const secondPage = await request(app)
        .get(`/api/credits/customers/${customerId}/ledger?page=2&pageSize=2`)
        .set('Cookie', staffCookies)
        .expect(200);
      expect(secondPage.body.data.entries.map((entry: { runningBalance: string }) => entry.runningBalance)).toEqual([
        '9000',
        '10000',
      ]);
    });

    it('confirms the stored opening balance matches its ledger entry', async () => {
      const response = await request(app)
        .get(`/api/credits/customers/${customerId}/ledger`)
        .set('Cookie', staffCookies)
        .expect(200);

      expect(response.body.data).toMatchObject({
        storedOpeningBalance: '10000',
        ledgerOpeningBalance: '10000',
        reconciles: true,
      });
    });

    it('reports a mismatch rather than hiding it', async () => {
      await prisma.customer.update({ where: { id: customerId }, data: { openingBalance: '999' } });

      const response = await request(app)
        .get(`/api/credits/customers/${customerId}/ledger`)
        .set('Cookie', staffCookies)
        .expect(200);

      expect(response.body.data).toMatchObject({ storedOpeningBalance: '999', reconciles: false });
    });

    it('links a ledger entry back to the invoice that produced it', async () => {
      const categoryId = (await createCategoryRecord({ name: 'Grains' })).id;
      const productId = (await createProductRecord(categoryId, { sku: 'RICE-5KG' })).id;
      await request(app)
        .post('/api/stock/movements')
        .set('Cookie', adminCookies)
        .send({ productId, movementType: 'OPENING', quantity: '10' })
        .expect(201);
      await request(app)
        .post('/api/invoices')
        .set('Cookie', staffCookies)
        .send({ customerId, items: [{ productId, quantity: '2', unitPrice: '250' }] })
        .expect(201);

      const response = await request(app)
        .get(`/api/credits/customers/${customerId}/ledger`)
        .set('Cookie', staffCookies)
        .expect(200);

      const invoiceEntry = response.body.data.entries.find(
        (entry: { type: string }) => entry.type === LedgerEntryType.INVOICE,
      );
      expect(invoiceEntry).toMatchObject({ amount: '500', invoiceNumber: 'NT-000001' });
      expect(await customerBalance()).toBe('10500');
    });

    it('rejects an unknown or malformed party', async () => {
      await request(app)
        .get('/api/credits/customers/99999999-9999-4999-8999-999999999999/ledger')
        .set('Cookie', staffCookies)
        .expect(404);
      await request(app).get('/api/credits/customers/not-a-uuid/ledger').set('Cookie', staffCookies).expect(422);
    });
  });

  describe('manual adjustments', () => {
    const adjustCustomer = (body: Record<string, unknown>) =>
      request(app).post(`/api/credits/customers/${customerId}/adjustments`).set('Cookie', adminCookies).send(body);

    const adjustSupplier = (body: Record<string, unknown>) =>
      request(app).post(`/api/credits/suppliers/${supplierId}/adjustments`).set('Cookie', adminCookies).send(body);

    it('puts a charge on a supplier account — the MVP substitute for a purchase', async () => {
      // The plan excludes a purchase module and forbids fabricating purchase
      // documents, so a bill is recorded as an explicit, explained adjustment.
      const response = await adjustSupplier({
        direction: 'increase',
        amount: '25000',
        reason: 'Goods received on credit, delivery note 8841',
      }).expect(201);

      expect(response.body.data).toMatchObject({ type: LedgerEntryType.ADJUSTMENT, amount: '25000' });
      expect(response.body.data.notes).toMatch(/delivery note 8841/);
      expect(await supplierBalance()).toBe('65000');
    });

    it('writes off part of a customer balance', async () => {
      await adjustCustomer({ direction: 'decrease', amount: '1000', reason: 'Goodwill write-off' }).expect(201);
      expect(await customerBalance()).toBe('9000');
    });

    it('records the reason on the entry so the ledger explains itself', async () => {
      await adjustCustomer({ direction: 'increase', amount: '250', reason: 'Delivery charge', notes: 'Agreed by phone' }).expect(201);

      const entry = await prisma.customerTransaction.findFirstOrThrow({ where: { type: LedgerEntryType.ADJUSTMENT } });
      expect(entry.notes).toBe('Delivery charge — Agreed by phone');
      expect(entry.referenceType).toBe('ADJUSTMENT');
    });

    it('refuses an adjustment with no reason and one on an inactive party', async () => {
      await adjustCustomer({ direction: 'decrease', amount: '100' }).expect(422);

      await prisma.customer.update({ where: { id: customerId }, data: { active: false } });
      await adjustCustomer({ direction: 'decrease', amount: '100', reason: 'Write-off' }).expect(422);

      expect(await prisma.customerTransaction.count({ where: { type: LedgerEntryType.ADJUSTMENT } })).toBe(0);
    });
  });

  describe('phase gate — balances reproduce from history', () => {
    it('reconciles a full customer lifecycle', async () => {
      const categoryId = (await createCategoryRecord({ name: 'Grains' })).id;
      const productId = (await createProductRecord(categoryId, { sku: 'RICE-5KG' })).id;
      await request(app)
        .post('/api/stock/movements')
        .set('Cookie', adminCookies)
        .send({ productId, movementType: 'OPENING', quantity: '100' })
        .expect(201);

      // Opening 10,000; a 5,000 credit sale; a 2,000 payment; a 500 write-off.
      await request(app)
        .post('/api/invoices')
        .set('Cookie', staffCookies)
        .send({ customerId, items: [{ productId, quantity: '10', unitPrice: '500' }] })
        .expect(201);
      await pay(customerPayment('2000')).expect(201);
      await request(app)
        .post(`/api/credits/customers/${customerId}/adjustments`)
        .set('Cookie', adminCookies)
        .send({ direction: 'decrease', amount: '500', reason: 'Damaged goods allowance' })
        .expect(201);

      // 10000 + 5000 − 2000 − 500 = 12500
      expect(await customerBalance()).toBe('12500');

      const aggregate = await prisma.customerTransaction.aggregate({ where: { customerId }, _sum: { amount: true } });
      expect(aggregate._sum.amount?.toString()).toBe('12500');

      const outstanding = await request(app).get('/api/credits/customers').set('Cookie', staffCookies).expect(200);
      expect(outstanding.body.data[0].balance).toBe('12500');
      expect(outstanding.body.meta.summary.totalOutstanding).toBe('12500');
    });

    it('reconciles a full supplier lifecycle', async () => {
      await request(app)
        .post(`/api/credits/suppliers/${supplierId}/adjustments`)
        .set('Cookie', adminCookies)
        .send({ direction: 'increase', amount: '30000', reason: 'Stock received on credit' })
        .expect(201);
      await pay(supplierPayment('50000'), adminCookies).expect(201);

      // 40000 + 30000 − 50000 = 20000
      expect(await supplierBalance()).toBe('20000');

      const aggregate = await prisma.supplierTransaction.aggregate({ where: { supplierId }, _sum: { amount: true } });
      expect(aggregate._sum.amount?.toString()).toBe('20000');
    });
  });
});
