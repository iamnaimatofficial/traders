import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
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
import { createCategoryRecord, createCustomerTypeRecord, createProductRecord } from '../helpers/master-data.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

const CASH_REFUSAL = 'Cash does not go into a bank account.';
const INACTIVE_REFUSAL = 'Choose an active bank account.';

/**
 * Which bank account a payment went through, on every path that writes a Payment.
 *
 * There are three: receiving from a customer or paying a supplier (`/api/payments`),
 * and the paid amount taken on a sale, which is written by the invoice service —
 * once when a sale is posted outright and once when a saved draft is posted. They
 * share one rule (`resolveBankAccount`), and each test here pins a branch of it on
 * the path most likely to forget it.
 */
suite('payments and bank accounts', () => {
  let app: Express;
  let adminCookies: string[];
  let customerId: string;
  let supplierId: string;
  let productId: string;
  let cashId: string;
  let bankId: string;
  let meezanId: string;
  let hblId: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });

  afterAll(() => prisma.$disconnect());

  /** Creates an account through the API, the way an administrator would. */
  const makeAccount = async (bankName: string, accountNumber: string): Promise<string> => {
    const response = await request(app)
      .post('/api/bank-accounts')
      .set('Cookie', adminCookies)
      .send({ bankName, accountTitle: 'Naimat Traders', accountNumber })
      .expect(201);
    return response.body.data.id as string;
  };

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    adminCookies = await signIn(app, await createTestUser({ name: 'Owner', role: 'administrator' }));

    await ensureDefaultPaymentMethods();
    const methods = await prisma.paymentMethod.findMany({ select: { id: true, name: true } });
    cashId = methods.find((method) => method.name === 'Cash')!.id;
    bankId = methods.find((method) => method.name === 'Bank')!.id;

    const typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
    customerId = (
      await request(app)
        .post('/api/customers')
        .set('Cookie', adminCookies)
        .send({ name: 'Ali Traders', typeId })
        .expect(201)
    ).body.data.id;
    supplierId = (
      await request(app)
        .post('/api/suppliers')
        .set('Cookie', adminCookies)
        .send({ companyName: 'Metro Wholesale' })
        .expect(201)
    ).body.data.id;

    const categoryId = (await createCategoryRecord({ name: 'Grains' })).id;
    productId = (await createProductRecord(categoryId, { name: 'Basmati Rice 5kg', sku: 'RICE-5KG' })).id;
    await request(app)
      .post('/api/stock/movements')
      .set('Cookie', adminCookies)
      .send({ productId, movementType: 'OPENING', quantity: '100' })
      .expect(201);

    // The first account created becomes the default.
    meezanId = await makeAccount('Meezan Bank', '0101');
    hblId = await makeAccount('HBL', '0202');
  });

  const receive = (body: Record<string, unknown>) =>
    request(app)
      .post('/api/payments')
      .set('Cookie', adminCookies)
      .send({ partyType: 'CUSTOMER', customerId, amount: '500', ...body });

  const payOut = (body: Record<string, unknown>) =>
    request(app)
      .post('/api/payments')
      .set('Cookie', adminCookies)
      .send({ partyType: 'SUPPLIER', supplierId, amount: '700', ...body });

  const sell = (body: Record<string, unknown>) =>
    request(app)
      .post('/api/invoices')
      .set('Cookie', adminCookies)
      .send({ customerId, items: [{ productId, quantity: '10', unitPrice: '100' }], ...body });

  /** Takes the shop's default bank account away, leaving none. */
  const removeDefault = async () => {
    await prisma.bankAccount.updateMany({ data: { isDefault: false, active: false } });
  };

  describe('receiving from a customer or paying a supplier', () => {
    it('stores the chosen account and its label on a bank payment', async () => {
      const response = await receive({ paymentMethod: 'Bank', paymentMethodId: bankId, bankAccountId: hblId }).expect(201);

      expect(response.body.data.payment).toMatchObject({
        paymentMethodId: bankId,
        bankAccountId: hblId,
        bankAccountLabel: 'HBL · 0202',
      });
      // The view and the row agree: the label is what was written, not recomputed on read.
      const stored = await prisma.payment.findUniqueOrThrow({ where: { id: response.body.data.payment.id } });
      expect(stored).toMatchObject({ bankAccountId: hblId, bankAccountLabel: 'HBL · 0202' });
    });

    it('falls back to the default account when a bank payment names none', async () => {
      const response = await receive({ paymentMethod: 'Bank', paymentMethodId: bankId }).expect(201);

      expect(response.body.data.payment).toMatchObject({
        bankAccountId: meezanId,
        bankAccountLabel: 'Meezan Bank · 0101',
      });
    });

    it('saves a bank payment without an account when there is no default', async () => {
      // The shop must never have a payment refused because no account is set up.
      await removeDefault();

      const response = await receive({ paymentMethod: 'Bank', paymentMethodId: bankId }).expect(201);

      expect(response.body.data.payment).toMatchObject({ bankAccountId: null, bankAccountLabel: null });
    });

    it('treats a method that matches nothing as not cash and uses the default', async () => {
      const response = await receive({ paymentMethod: 'Cheque' }).expect(201);

      expect(response.body.data.payment).toMatchObject({
        paymentMethod: 'Cheque',
        paymentMethodId: null,
        bankAccountId: meezanId,
        bankAccountLabel: 'Meezan Bank · 0101',
      });
    });

    it('refuses an account on a cash payment', async () => {
      const response = await receive({ paymentMethod: 'Cash', paymentMethodId: cashId, bankAccountId: hblId }).expect(422);

      expect(response.body.error.details.fieldErrors.bankAccountId).toEqual([CASH_REFUSAL]);
      expect(await prisma.payment.count()).toBe(0);
    });

    it('refuses an account on a cash payment named only by its text', async () => {
      // "cash" with no method id still resolves to the Cash row by name.
      const response = await receive({ paymentMethod: 'cash', bankAccountId: hblId }).expect(422);

      expect(response.body.error.details.fieldErrors.bankAccountId).toEqual([CASH_REFUSAL]);
    });

    it('saves a cash payment with no account', async () => {
      const response = await receive({ paymentMethod: 'Cash', paymentMethodId: cashId }).expect(201);

      // The default exists, and still is not applied: cash never touches a bank.
      expect(response.body.data.payment).toMatchObject({ bankAccountId: null, bankAccountLabel: null });
    });

    it('refuses an inactive account', async () => {
      await request(app)
        .patch(`/api/bank-accounts/${hblId}`)
        .set('Cookie', adminCookies)
        .send({ active: false })
        .expect(200);

      const response = await receive({ paymentMethod: 'Bank', paymentMethodId: bankId, bankAccountId: hblId }).expect(422);

      expect(response.body.error.details.fieldErrors.bankAccountId).toEqual([INACTIVE_REFUSAL]);
      expect(await prisma.payment.count()).toBe(0);
    });

    it('refuses an account that does not exist', async () => {
      const response = await receive({
        paymentMethod: 'Bank',
        paymentMethodId: bankId,
        bankAccountId: randomUUID(),
      }).expect(422);

      expect(response.body.error.details.fieldErrors.bankAccountId).toEqual([INACTIVE_REFUSAL]);
    });

    it('refuses an account id that is not a uuid', async () => {
      const response = await receive({ paymentMethod: 'Bank', bankAccountId: 'not-a-uuid' }).expect(422);

      expect(response.body.error.details.fieldErrors.bankAccountId).toEqual([INACTIVE_REFUSAL]);
    });

    it('links supplier payments the same way', async () => {
      const chosen = await payOut({ paymentMethod: 'Bank', paymentMethodId: bankId, bankAccountId: hblId }).expect(201);
      expect(chosen.body.data.payment).toMatchObject({ bankAccountId: hblId, bankAccountLabel: 'HBL · 0202' });

      const defaulted = await payOut({ paymentMethod: 'Bank', paymentMethodId: bankId }).expect(201);
      expect(defaulted.body.data.payment).toMatchObject({
        bankAccountId: meezanId,
        bankAccountLabel: 'Meezan Bank · 0101',
      });

      const cash = await payOut({ paymentMethod: 'Cash', paymentMethodId: cashId, bankAccountId: hblId }).expect(422);
      expect(cash.body.error.details.fieldErrors.bankAccountId).toEqual([CASH_REFUSAL]);
    });

    it('reports the account on the payment log too', async () => {
      await receive({ paymentMethod: 'Bank', paymentMethodId: bankId, bankAccountId: hblId }).expect(201);

      const response = await request(app).get('/api/payments').set('Cookie', adminCookies).expect(200);

      expect(response.body.data[0]).toMatchObject({ bankAccountId: hblId, bankAccountLabel: 'HBL · 0202' });
    });
  });

  describe('money taken on a sale', () => {
    it('applies the rules to money taken on a sale', async () => {
      const response = await sell({
        paidAmount: '500',
        paymentMethod: 'Bank',
        bankAccountId: hblId,
        clientRequestId: randomUUID(),
      }).expect(201);

      const payment = await prisma.payment.findFirstOrThrow({
        where: { reference: response.body.data.invoice.invoiceNumber },
      });
      expect(payment).toMatchObject({ bankAccountId: hblId, bankAccountLabel: 'HBL · 0202', paymentMethodId: bankId });
    });

    it('uses the default account when a bank sale names none', async () => {
      await sell({ paidAmount: '500', paymentMethod: 'Bank' }).expect(201);

      const payment = await prisma.payment.findFirstOrThrow();
      expect(payment).toMatchObject({ bankAccountId: meezanId, bankAccountLabel: 'Meezan Bank · 0101' });
    });

    it('refuses an account on a cash sale and rolls the whole sale back', async () => {
      const response = await sell({ paidAmount: '500', paymentMethod: 'Cash', bankAccountId: hblId }).expect(422);

      expect(response.body.error.details.fieldErrors.bankAccountId).toEqual([CASH_REFUSAL]);
      // The refusal comes from inside the sale's transaction, so nothing of the sale survives it.
      expect(await prisma.invoice.count()).toBe(0);
      expect(await prisma.payment.count()).toBe(0);
    });

    it('leaves a cash sale with no account', async () => {
      await sell({ paidAmount: '500', paymentMethod: 'Cash' }).expect(201);

      const payment = await prisma.payment.findFirstOrThrow();
      expect(payment).toMatchObject({ paymentMethodId: cashId, bankAccountId: null, bankAccountLabel: null });
    });

    it('applies the default to money taken when a draft is posted', async () => {
      // A draft carries no account, and the method it will be paid by is the
      // business setting at the moment of posting.
      await prisma.business.updateMany({ data: { defaultPaymentMethod: 'Bank' } });

      const draft = await sell({ draft: true, paidAmount: '500' }).expect(201);
      await request(app)
        .post(`/api/invoices/${draft.body.data.invoice.id}/post`)
        .set('Cookie', adminCookies)
        .send({})
        .expect(200);

      const payment = await prisma.payment.findFirstOrThrow();
      expect(payment).toMatchObject({
        paymentMethodId: bankId,
        bankAccountId: meezanId,
        bankAccountLabel: 'Meezan Bank · 0101',
      });
    });

    it('leaves a draft posted with the cash default without an account', async () => {
      const draft = await sell({ draft: true, paidAmount: '500' }).expect(201);
      await request(app)
        .post(`/api/invoices/${draft.body.data.invoice.id}/post`)
        .set('Cookie', adminCookies)
        .send({})
        .expect(200);

      const payment = await prisma.payment.findFirstOrThrow();
      expect(payment).toMatchObject({ paymentMethodId: cashId, bankAccountId: null, bankAccountLabel: null });
    });

    it('replays an offline sale idempotently without a second payment', async () => {
      const body = { paidAmount: '500', paymentMethod: 'Bank', bankAccountId: hblId, clientRequestId: randomUUID() };

      const first = await sell(body).expect(201);
      const second = await sell(body).expect(200);

      expect(second.body.data.replayed).toBe(true);
      expect(second.body.data.invoice.id).toBe(first.body.data.invoice.id);

      const payments = await prisma.payment.findMany();
      expect(payments).toHaveLength(1);
      expect(payments[0]).toMatchObject({ bankAccountId: hblId, bankAccountLabel: 'HBL · 0202' });
    });
  });

  describe('renaming an account', () => {
    it('keeps the old label on existing payments when an account is renamed', async () => {
      const created = await receive({ paymentMethod: 'Bank', paymentMethodId: bankId, bankAccountId: hblId }).expect(201);
      const paymentId = created.body.data.payment.id as string;

      await request(app)
        .patch(`/api/bank-accounts/${hblId}`)
        .set('Cookie', adminCookies)
        .send({ bankName: 'Habib Bank Limited', accountNumber: '0909' })
        .expect(200);

      // The payment still says what the account was called when the money moved.
      const stored = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
      expect(stored).toMatchObject({ bankAccountId: hblId, bankAccountLabel: 'HBL · 0202' });

      const viewed = await request(app).get(`/api/payments/${paymentId}`).set('Cookie', adminCookies).expect(200);
      expect(viewed.body.data).toMatchObject({ bankAccountId: hblId, bankAccountLabel: 'HBL · 0202' });

      // A payment made after the rename carries the new name.
      const later = await receive({ paymentMethod: 'Bank', paymentMethodId: bankId, bankAccountId: hblId }).expect(201);
      expect(later.body.data.payment.bankAccountLabel).toBe('Habib Bank Limited · 0909');
    });
  });
});
