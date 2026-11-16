import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { ensureDefaultPaymentMethods } from '../../src/modules/payment-methods/payment-method.service.js';
import { PERMISSIONS } from '../../src/modules/roles/permissions.js';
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
  let adminId: string;
  let customerId: string;
  let supplierId: string;
  let productId: string;
  let cashId: string;
  let bankId: string;
  let jazzCashId: string;
  let otherId: string;
  let meezanId: string;
  let hblId: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });

  afterAll(() => prisma.$disconnect());

  /** Creates an account through the API, the way an administrator would. */
  const makeAccount = async (bankName: string, accountNumber: string, paymentMethodId = bankId): Promise<string> => {
    const response = await request(app)
      .post('/api/bank-accounts')
      .set('Cookie', adminCookies)
      .send({ paymentMethodId, bankName, accountTitle: 'Naimat Traders', accountNumber })
      .expect(201);
    return response.body.data.id as string;
  };

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    const admin = await createTestUser({ name: 'Owner', role: 'administrator' });
    adminId = admin.id;
    adminCookies = await signIn(app, admin);

    await ensureDefaultPaymentMethods();
    const methods = await prisma.paymentMethod.findMany({ select: { id: true, name: true } });
    cashId = methods.find((method) => method.name === 'Cash')!.id;
    bankId = methods.find((method) => method.name === 'Bank')!.id;
    jazzCashId = methods.find((method) => method.name === 'JazzCash')!.id;
    otherId = methods.find((method) => method.name === 'Other')!.id;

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

    it("sends a wallet payment that names no account to that wallet, not the default bank account", async () => {
      const jazzCash = await makeAccount('JazzCash', '0300-1112223', jazzCashId);

      const response = await receive({ paymentMethod: 'JazzCash', paymentMethodId: jazzCashId }).expect(201);

      expect(response.body.data.payment).toMatchObject({
        bankAccountId: jazzCash,
        bankAccountLabel: 'JazzCash · 0300-1112223',
      });
    });

    it("prefers the default among a method's own accounts, and skips its inactive ones", async () => {
      // HBL sorts before Meezan Bank by name, so only the default rule picks Meezan.
      // The older JazzCash wallet would come first by age, so only skipping the
      // inactive one picks the newer.
      const jazzOld = await makeAccount('JazzCash', '0300-0000001', jazzCashId);
      const jazzNew = await makeAccount('JazzCash', '0300-0000002', jazzCashId);
      await request(app)
        .patch(`/api/bank-accounts/${jazzOld}`)
        .set('Cookie', adminCookies)
        .send({ active: false })
        .expect(200);

      const bank = await receive({ paymentMethod: 'Bank', paymentMethodId: bankId }).expect(201);
      expect(bank.body.data.payment.bankAccountId).toBe(meezanId);

      const wallet = await receive({ paymentMethod: 'JazzCash', paymentMethodId: jazzCashId }).expect(201);
      expect(wallet.body.data.payment.bankAccountId).toBe(jazzNew);
    });

    it('uses the default account for a method with no accounts of its own', async () => {
      await makeAccount('JazzCash', '0300-1112223', jazzCashId);

      const response = await receive({ paymentMethod: 'Other', paymentMethodId: otherId }).expect(201);

      expect(response.body.data.payment.bankAccountId).toBe(meezanId);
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

  describe('received and paid out per account', () => {
    // The shop's zone is Asia/Karachi (UTC+5, no daylight saving), so a local
    // time is written with its offset and the test reads like the shop's clock.
    const DAY = '2026-03-10';
    const at = (local: string) => `${local}+05:00`;

    const summary = (query: Record<string, string> = {}, cookies = adminCookies) =>
      request(app).get('/api/bank-accounts/summary').query(query).set('Cookie', cookies);

    const accountPayments = (id: string, query: Record<string, string | number> = {}, cookies = adminCookies) =>
      request(app).get(`/api/bank-accounts/${id}/payments`).query(query).set('Cookie', cookies);

    /** The summary row for one account, or the Not recorded row when `id` is null. */
    const rowFor = <Row extends { account: { id: string } | null }>(rows: Row[], id: string | null): Row | undefined =>
      rows.find((row) => (row.account?.id ?? null) === id);

    /** A payment taken before bank accounts existed: it carries no account at all. */
    const legacyPayment = (data: {
      partyType?: 'CUSTOMER' | 'SUPPLIER';
      amount: string;
      date: string;
      paymentMethod: string;
      paymentMethodId: string | null;
    }) =>
      prisma.payment.create({
        data: {
          partyType: data.partyType ?? 'CUSTOMER',
          ...((data.partyType ?? 'CUSTOMER') === 'CUSTOMER' ? { customerId } : { supplierId }),
          amount: data.amount,
          date: data.date,
          paymentMethod: data.paymentMethod,
          paymentMethodId: data.paymentMethodId,
          createdById: adminId,
        },
      });

    it('totals received and paid out per account for a date range', async () => {
      await receive({ paymentMethod: 'Bank', paymentMethodId: bankId, bankAccountId: hblId, amount: '1000', date: at(`${DAY}T10:00:00`) }).expect(201);
      await receive({ paymentMethod: 'Bank', paymentMethodId: bankId, bankAccountId: hblId, amount: '500', date: at(`${DAY}T15:00:00`) }).expect(201);
      await payOut({ paymentMethod: 'Bank', paymentMethodId: bankId, bankAccountId: hblId, amount: '300', date: at(`${DAY}T16:00:00`) }).expect(201);
      // Another account, and another day: neither belongs in HBL's figures for this range.
      await receive({ paymentMethod: 'Bank', paymentMethodId: bankId, bankAccountId: meezanId, amount: '999', date: at('2026-03-12T10:00:00') }).expect(201);

      const response = await summary({ dateFrom: DAY, dateTo: DAY }).expect(200);
      const rows = response.body.data as { account: { id: string } | null }[];

      expect(rowFor(rows, hblId)).toMatchObject({
        account: { id: hblId, bankName: 'HBL', accountNumber: '0202' },
        receivedCount: 2,
        receivedTotal: '1500.00',
        paidOutCount: 1,
        paidOutTotal: '300.00',
      });
      // An active account with nothing in the range is still listed, at zero.
      expect(rowFor(rows, meezanId)).toMatchObject({
        receivedCount: 0,
        receivedTotal: '0.00',
        paidOutCount: 0,
        paidOutTotal: '0.00',
      });
      // Nothing without an account was recorded, so there is no Not recorded row.
      expect(rowFor(rows, null)).toBeUndefined();
      // Default account first, like the account list.
      expect(rows.map((row) => row.account?.id)).toEqual([meezanId, hblId]);
    });

    it('shows received and paid out only — never a balance', async () => {
      await receive({ paymentMethod: 'Bank', paymentMethodId: bankId, bankAccountId: hblId }).expect(201);

      const response = await summary().expect(200);

      expect(Object.keys(rowFor(response.body.data, hblId)!).sort()).toEqual(
        ['account', 'paidOutCount', 'paidOutTotal', 'receivedCount', 'receivedTotal'].sort(),
      );
    });

    it('includes the range edges in shop time', async () => {
      const inside = (local: string) =>
        receive({ paymentMethod: 'Bank', paymentMethodId: bankId, bankAccountId: hblId, amount: '100', date: at(local) }).expect(201);

      await inside(`${DAY}T23:30:00`); // the last evening of dateTo: counted
      await inside('2026-03-11T00:10:00'); // ten minutes into the next day: not counted
      await inside(`${DAY}T00:10:00`); // the first minutes of dateFrom: counted
      await inside('2026-03-09T23:50:00'); // the evening before dateFrom: not counted

      const response = await summary({ dateFrom: DAY, dateTo: DAY }).expect(200);

      expect(rowFor(response.body.data, hblId)).toMatchObject({ receivedCount: 2, receivedTotal: '200.00' });
    });

    it('shows a Not recorded row only for non-cash payments without an account', async () => {
      await legacyPayment({ amount: '250', date: at(`${DAY}T11:00:00`), paymentMethod: 'Bank', paymentMethodId: bankId });
      await legacyPayment({ amount: '900', date: at(`${DAY}T12:00:00`), paymentMethod: 'Cash', paymentMethodId: cashId });

      const response = await summary({ dateFrom: DAY, dateTo: DAY }).expect(200);
      const notRecorded = rowFor(response.body.data, null);

      expect(notRecorded).toEqual({
        account: null,
        receivedCount: 1,
        receivedTotal: '250.00',
        paidOutCount: 0,
        paidOutTotal: '0.00',
      });
    });

    it('counts a payment by a method that matched nothing as not recorded, in either direction', async () => {
      await legacyPayment({ amount: '120', date: at(`${DAY}T11:00:00`), paymentMethod: 'Cheque', paymentMethodId: null });
      await legacyPayment({
        partyType: 'SUPPLIER',
        amount: '80',
        date: at(`${DAY}T12:00:00`),
        paymentMethod: 'Cheque',
        paymentMethodId: null,
      });

      const response = await summary({ dateFrom: DAY, dateTo: DAY }).expect(200);

      expect(rowFor(response.body.data, null)).toMatchObject({
        receivedCount: 1,
        receivedTotal: '120.00',
        paidOutCount: 1,
        paidOutTotal: '80.00',
      });
    });

    it('does not count an older payment whose method text names a cash method', async () => {
      // Recorded before methods were linked: no method id, only the text. The cash
      // book treats it as cash by name, so it cannot be a gap in the bank books.
      await legacyPayment({ amount: '640', date: at(`${DAY}T11:00:00`), paymentMethod: 'cash', paymentMethodId: null });
      await legacyPayment({
        partyType: 'SUPPLIER',
        amount: '410',
        date: at(`${DAY}T12:00:00`),
        paymentMethod: 'CASH',
        paymentMethodId: null,
      });
      // The control: text that names no cash method is still not recorded.
      const cheque = await legacyPayment({ amount: '120', date: at(`${DAY}T13:00:00`), paymentMethod: 'Cheque', paymentMethodId: null });

      const response = await summary({ dateFrom: DAY, dateTo: DAY }).expect(200);
      expect(rowFor(response.body.data, null)).toEqual({
        account: null,
        receivedCount: 1,
        receivedTotal: '120.00',
        paidOutCount: 0,
        paidOutTotal: '0.00',
      });

      const none = await accountPayments('none', { dateFrom: DAY, dateTo: DAY }).expect(200);
      expect(none.body.data.map((row: { id: string }) => row.id)).toEqual([cheque.id]);
      expect(none.body.meta.total).toBe(1);
    });

    it('reports the same payments in a row as the list behind it', async () => {
      const bank = { paymentMethod: 'Bank', paymentMethodId: bankId };
      await receive({ ...bank, bankAccountId: hblId, amount: '1000', date: at(`${DAY}T10:00:00`) }).expect(201);
      await receive({ ...bank, bankAccountId: hblId, amount: '500', date: at(`${DAY}T15:00:00`) }).expect(201);
      await payOut({ ...bank, bankAccountId: hblId, amount: '300', date: at(`${DAY}T16:00:00`) }).expect(201);
      // Outside the range, on the same account.
      await receive({ ...bank, bankAccountId: hblId, amount: '70', date: at('2026-03-12T10:00:00') }).expect(201);
      // Not recorded in both directions, plus the two kinds that must stay out of it.
      await legacyPayment({ amount: '250', date: at(`${DAY}T11:00:00`), paymentMethod: 'Bank', paymentMethodId: bankId });
      await legacyPayment({ amount: '120', date: at(`${DAY}T12:00:00`), paymentMethod: 'Cheque', paymentMethodId: null });
      await legacyPayment({ partyType: 'SUPPLIER', amount: '80', date: at(`${DAY}T12:30:00`), paymentMethod: 'Cheque', paymentMethodId: null });
      await legacyPayment({ amount: '640', date: at(`${DAY}T13:00:00`), paymentMethod: 'cash', paymentMethodId: null });
      await legacyPayment({ amount: '900', date: at(`${DAY}T14:00:00`), paymentMethod: 'Cash', paymentMethodId: cashId });

      const range = { dateFrom: DAY, dateTo: DAY };
      const rows = (await summary(range).expect(200)).body.data as {
        account: { id: string } | null;
        receivedCount: number;
        paidOutCount: number;
      }[];

      for (const [id, expected] of [
        [hblId, 3],
        ['none', 3],
      ] as const) {
        const row = rowFor(rows, id === 'none' ? null : id)!;
        const list = await accountPayments(id, range).expect(200);

        expect(row.receivedCount + row.paidOutCount).toBe(expected);
        expect(list.body.meta.total).toBe(row.receivedCount + row.paidOutCount);
        expect(list.body.data).toHaveLength(expected);
      }
    });

    it('lists an inactive account that has payments in the range, and hides one that has none', async () => {
      const alfalahId = await makeAccount('Alfalah', '0303');
      const closedId = await makeAccount('Old Bank', '0404');
      await receive({ paymentMethod: 'Bank', paymentMethodId: bankId, bankAccountId: alfalahId, date: at(`${DAY}T10:00:00`) }).expect(201);
      // The closed account's only payment is outside the range.
      await receive({ paymentMethod: 'Bank', paymentMethodId: bankId, bankAccountId: closedId, date: at('2026-02-01T10:00:00') }).expect(201);
      for (const id of [alfalahId, closedId]) {
        await request(app).patch(`/api/bank-accounts/${id}`).set('Cookie', adminCookies).send({ active: false }).expect(200);
      }

      const inRange = await summary({ dateFrom: DAY, dateTo: DAY }).expect(200);
      expect(rowFor(inRange.body.data, alfalahId)).toMatchObject({
        account: { active: false },
        receivedCount: 1,
        receivedTotal: '500.00',
      });
      expect(rowFor(inRange.body.data, closedId)).toBeUndefined();

      // Widen the range to take in February and the closed account comes back.
      const wider = await summary({ dateFrom: '2026-02-01', dateTo: DAY }).expect(200);
      expect(rowFor(wider.body.data, closedId)).toMatchObject({ receivedCount: 1 });
    });

    it('lists one account’s payments newest first, and the Not recorded ones with id none', async () => {
      const first = await receive({ paymentMethod: 'Bank', paymentMethodId: bankId, bankAccountId: hblId, amount: '100', date: at('2026-03-08T10:00:00') }).expect(201);
      const third = await payOut({ paymentMethod: 'Bank', paymentMethodId: bankId, bankAccountId: hblId, amount: '300', date: at('2026-03-10T10:00:00') }).expect(201);
      const second = await receive({ paymentMethod: 'Bank', paymentMethodId: bankId, bankAccountId: hblId, amount: '200', date: at('2026-03-09T10:00:00') }).expect(201);
      await receive({ paymentMethod: 'Bank', paymentMethodId: bankId, bankAccountId: meezanId, amount: '777' }).expect(201);
      const legacy = await legacyPayment({ amount: '250', date: at('2026-03-09T09:00:00'), paymentMethod: 'Bank', paymentMethodId: bankId });
      await legacyPayment({ amount: '900', date: at('2026-03-09T09:30:00'), paymentMethod: 'Cash', paymentMethodId: cashId });

      const all = await accountPayments(hblId).expect(200);
      expect(all.body.data.map((row: { id: string }) => row.id)).toEqual([
        third.body.data.payment.id,
        second.body.data.payment.id,
        first.body.data.payment.id,
      ]);
      // Rendered the way the payment log renders a payment.
      expect(all.body.data[0]).toMatchObject({
        partyType: 'SUPPLIER',
        partyName: 'Metro Wholesale',
        amount: '300',
        bankAccountId: hblId,
        bankAccountLabel: 'HBL · 0202',
      });
      expect(all.body.meta).toMatchObject({ total: 3, page: 1, pageSize: 25, pageCount: 1 });

      const paged = await accountPayments(hblId, { page: 2, pageSize: 2 }).expect(200);
      expect(paged.body.data.map((row: { id: string }) => row.id)).toEqual([first.body.data.payment.id]);
      expect(paged.body.meta).toMatchObject({ total: 3, page: 2, pageSize: 2, pageCount: 2 });

      const ranged = await accountPayments(hblId, { dateFrom: '2026-03-09', dateTo: '2026-03-09' }).expect(200);
      expect(ranged.body.data.map((row: { id: string }) => row.id)).toEqual([second.body.data.payment.id]);

      // `none` is the Not recorded bucket: the old bank payment, not the cash one.
      const none = await accountPayments('none').expect(200);
      expect(none.body.data.map((row: { id: string }) => row.id)).toEqual([legacy.id]);
      expect(none.body.data[0]).toMatchObject({ bankAccountId: null, bankAccountLabel: null });
    });

    it('refuses an id that is neither an account nor none, and one that does not exist', async () => {
      const invalid = await accountPayments('summary-ish').expect(422);
      expect(invalid.body.error.details.fieldErrors.id).toBeDefined();

      await accountPayments(randomUUID()).expect(404);
    });

    it('requires payments.view', async () => {
      const role = await prisma.role.create({
        data: { slug: 'stock-clerk', name: 'Stock clerk', permissions: { create: [{ permission: PERMISSIONS.STOCK_VIEW }] } },
      });
      const clerkCookies = await signIn(app, await createTestUser({ roleId: role.id, name: 'Clerk' }));

      await summary({}, clerkCookies).expect(403);
      await accountPayments(hblId, {}, clerkCookies).expect(403);
      await accountPayments('none', {}, clerkCookies).expect(403);

      await request(app).get('/api/bank-accounts/summary').expect(401);
      await request(app).get(`/api/bank-accounts/${hblId}/payments`).expect(401);

      // Staff hold payments.view, so the same requests succeed for them.
      const staffCookies = await signIn(app, await createTestUser({ role: 'staff', name: 'Counter' }));
      await summary({}, staffCookies).expect(200);
      await accountPayments(hblId, {}, staffCookies).expect(200);
    });
  });
});
