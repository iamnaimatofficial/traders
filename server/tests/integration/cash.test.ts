import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { cashBalanceAt, cashBook, cashPosition, cashSummaryByDay } from '../../src/modules/cash/cash.service.js';
import { ensureDefaultPaymentMethods } from '../../src/modules/payment-methods/payment-method.service.js';
import { dayRange } from '../../src/utils/date-range.js';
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
 * Cash in hand.
 *
 * The figure an owner checks against a physical count, so what matters is not
 * that it returns a number but that it returns the *same* number the drawer
 * holds: only cash methods, only after the opening date, every outflow
 * subtracted, and each sale's cash counted exactly once.
 */
suite('cash in hand', () => {
  let app: Express;
  let adminCookies: string[];
  let actorId: string;
  let customerId: string;
  let supplierId: string;
  let expenseCategoryId: string;
  let riceId: string;
  let cashId: string;
  let bankId: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });

  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    const admin = await createTestUser({ name: 'Owner', role: 'administrator' });
    actorId = admin.id;
    adminCookies = await signIn(app, admin);

    await ensureDefaultPaymentMethods();
    const methods = await prisma.paymentMethod.findMany({ select: { id: true, name: true } });
    cashId = methods.find((method) => method.name === 'Cash')!.id;
    bankId = methods.find((method) => method.name === 'Bank')!.id;

    const typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
    customerId = (await prisma.customer.create({ data: { name: 'Ali Traders', typeId, code: customerCodeFixture() } }))
      .id;
    supplierId = (await prisma.supplier.create({ data: { companyName: 'Rice Mills Ltd' } })).id;
    expenseCategoryId = (await prisma.expenseCategory.create({ data: { name: 'Fuel' } })).id;

    const categoryId = (await createCategoryRecord({ name: 'Grains' })).id;
    riceId = (await createProductRecord(categoryId, { name: 'Basmati Rice 5kg', sku: 'RICE-5KG' })).id;
  });

  /** Money in from a customer. */
  const receive = (amount: string, methodId = cashId, date?: string) =>
    request(app)
      .post('/api/payments')
      .set('Cookie', adminCookies)
      .send({
        partyType: 'CUSTOMER',
        customerId,
        amount,
        paymentMethodId: methodId,
        paymentMethod: methodId === cashId ? 'Cash' : 'Bank',
        ...(date ? { date } : {}),
      })
      .expect(201);

  /** Money out to a supplier. */
  const paySupplier = (amount: string, methodId = cashId) =>
    request(app)
      .post('/api/payments')
      .set('Cookie', adminCookies)
      .send({
        partyType: 'SUPPLIER',
        supplierId,
        amount,
        paymentMethodId: methodId,
        paymentMethod: methodId === cashId ? 'Cash' : 'Bank',
      })
      .expect(201);

  const spend = (amount: string, methodId = cashId) =>
    request(app)
      .post('/api/expenses')
      .set('Cookie', adminCookies)
      .send({
        categoryId: expenseCategoryId,
        amount,
        paymentMethodId: methodId,
        paymentMethod: methodId === cashId ? 'Cash' : 'Bank',
      })
      .expect(201);

  const setOpening = (balance: string, date: string) =>
    prisma.business.updateMany({ data: { openingCashBalance: balance, openingCashDate: new Date(date) } });

  const inHand = async () => (await cashBalanceAt()).toString();

  describe('the arithmetic', () => {
    it('starts at the opening balance with nothing recorded', async () => {
      await setOpening('25000', '2026-09-01');
      expect(await inHand()).toBe('25000');
    });

    it('starts at zero when no opening position was declared', async () => {
      expect(await inHand()).toBe('0');
    });

    it('adds a cash receipt and subtracts cash paid out', async () => {
      await setOpening('10000', '2026-09-01');

      await receive('5000');
      expect(await inHand()).toBe('15000');

      await paySupplier('2000');
      expect(await inHand()).toBe('13000');

      await spend('500');
      expect(await inHand()).toBe('12500');
    });

    it('ignores money that never touched the drawer', async () => {
      // The distinction the whole feature rests on: a bank transfer is money,
      // but it is not cash in hand.
      await setOpening('10000', '2026-09-01');

      await receive('9999', bankId);
      await paySupplier('8888', bankId);
      await spend('777', bankId);

      expect(await inHand()).toBe('10000');
    });

    it('reports cash in and cash out separately from the position', async () => {
      await setOpening('1000', '2026-09-01');
      await receive('400');
      await spend('150');

      const position = await cashPosition();
      expect(position).toMatchObject({ openingBalance: '1000', in: '400', out: '150', inHand: '1250' });
    });

    it('counts a sale settled at the counter exactly once', async () => {
      // `createInvoice` writes its own Payment row for `paidAmount`. Adding
      // `Invoice.paidAmount` on top of that would double every counter sale,
      // which is the single most likely way this figure could go wrong.
      await request(app)
        .post('/api/stock/movements')
        .set('Cookie', adminCookies)
        .send({ productId: riceId, movementType: 'OPENING', quantity: '100' })
        .expect(201);

      const before = await inHand();
      await request(app)
        .post('/api/invoices')
        .set('Cookie', adminCookies)
        .send({ customerId, items: [{ productId: riceId, quantity: '2', unitPrice: '500' }], paidAmount: '1000' })
        .expect(201);

      expect(await prisma.payment.count()).toBe(1);
      expect(Number(await inHand()) - Number(before)).toBe(1000);
    });

    it('leaves credit given on a sale out of the drawer', async () => {
      await request(app)
        .post('/api/stock/movements')
        .set('Cookie', adminCookies)
        .send({ productId: riceId, movementType: 'OPENING', quantity: '100' })
        .expect(201);

      // Nothing was handed over, so nothing reaches the till.
      await request(app)
        .post('/api/invoices')
        .set('Cookie', adminCookies)
        .send({ customerId, items: [{ productId: riceId, quantity: '2', unitPrice: '500' }] })
        .expect(201);

      expect(await inHand()).toBe('0');
    });
  });

  describe('the opening date', () => {
    it('excludes movements already inside the opening figure', async () => {
      // A receipt from before the day the drawer was counted is part of that
      // count. Adding it again would double it.
      await receive('3000', cashId, '2026-08-15');
      await receive('500', cashId, '2026-09-10');
      await setOpening('20000', '2026-09-01');

      expect(await inHand()).toBe('20500');
    });

    it('counts everything when no opening date is set', async () => {
      await receive('3000', cashId, '2026-08-15');
      await receive('500', cashId, '2026-09-10');

      expect(await inHand()).toBe('3500');
    });
  });

  describe('methods recorded before the payment-method table existed', () => {
    it('counts a row whose method is free text alone', async () => {
      // `paymentMethodId` is nullable for anything written before the backfill.
      // Matching on the id alone would silently drop a shop's older history.
      await receive('1000');
      await prisma.payment.updateMany({ data: { paymentMethodId: null } });

      expect(await inHand()).toBe('1000');
    });

    it('matches that free text ignoring case and stray spacing', async () => {
      await prisma.payment.create({
        data: {
          partyType: 'CUSTOMER',
          customerId,
          amount: '250',
          paymentMethod: '  CASH ',
          paymentMethodId: null,
          createdById: actorId,
        },
      });

      expect(await inHand()).toBe('250');
    });

    it('leaves an unrecognised method out', async () => {
      await prisma.payment.create({
        data: {
          partyType: 'CUSTOMER',
          customerId,
          amount: '250',
          paymentMethod: 'Jazzcash',
          paymentMethodId: null,
          createdById: actorId,
        },
      });

      expect(await inHand()).toBe('0');
    });

    it('reports opening alone when nothing is flagged as cash', async () => {
      // A business may legitimately decide no method is a till method. The sum
      // must then be the opening balance, not a SQL error from an empty IN ().
      await setOpening('5000', '2026-09-01');
      await receive('1000');
      await prisma.paymentMethod.updateMany({ data: { isCash: false } });

      expect(await inHand()).toBe('5000');
    });
  });

  describe('a cancelled sale', () => {
    it('keeps its cash in the drawer, because the cash was handed over', async () => {
      // Deliberate, and documented as a known gap: cancellation keeps the
      // Payment row, and there is no way to record a refund today. If the money
      // went back over the counter, this figure overstates the drawer.
      await request(app)
        .post('/api/stock/movements')
        .set('Cookie', adminCookies)
        .send({ productId: riceId, movementType: 'OPENING', quantity: '100' })
        .expect(201);

      const created = await request(app)
        .post('/api/invoices')
        .set('Cookie', adminCookies)
        .send({ customerId, items: [{ productId: riceId, quantity: '1', unitPrice: '700' }], paidAmount: '700' })
        .expect(201);

      await request(app)
        .post(`/api/invoices/${created.body.data.invoice.id}/cancel`)
        .set('Cookie', adminCookies)
        .send({})
        .expect(200);

      expect(await inHand()).toBe('700');
    });
  });

  describe('the day book', () => {
    it('carries a running balance from the opening figure', async () => {
      await setOpening('1000', '2026-09-01');
      await receive('500');
      await spend('200');

      const book = await cashBook(dayRange(new Date(), 'Asia/Karachi'));

      expect(book.opening).toBe('1000');
      expect(book.in).toBe('500');
      expect(book.out).toBe('200');
      expect(book.closing).toBe('1300');
      expect(book.movements.map((row) => row.balance)).toEqual(['1500', '1300']);
    });

    it('labels each movement with where it came from', async () => {
      await receive('500');
      await paySupplier('300');
      await spend('100');

      const book = await cashBook(dayRange(new Date(), 'Asia/Karachi'));
      const byKind = new Map(book.movements.map((row) => [row.kind, row]));

      expect(byKind.get('RECEIPT')).toMatchObject({ party: 'Ali Traders', method: 'Cash' });
      expect(byKind.get('SUPPLIER_PAYMENT')).toMatchObject({ party: 'Rice Mills Ltd' });
      expect(byKind.get('EXPENSE')).toMatchObject({ party: 'Fuel' });
    });

    it('shows only cash movements', async () => {
      await receive('500');
      await receive('999', bankId);

      const book = await cashBook(dayRange(new Date(), 'Asia/Karachi'));
      expect(book.movements).toHaveLength(1);
      expect(book.movements[0]?.amount).toBe('500');
    });

    it('opens at the closing balance of everything before the range', async () => {
      await receive('800', cashId, '2026-09-05');

      const today = dayRange(new Date(), 'Asia/Karachi');
      const book = await cashBook(today);

      // Yesterday's money is not in today's movements, but it is in today's
      // opening balance — which is what makes the sheet reconcile.
      expect(book.opening).toBe('800');
      expect(book.movements).toHaveLength(0);
      expect(book.closing).toBe('800');
    });
  });

  describe('the daily summary', () => {
    it('gives every day in the range a row, including quiet ones', async () => {
      // A gap in a cash summary reads as missing data rather than a quiet day.
      const now = new Date();
      const today = dayRange(now, 'Asia/Karachi');
      const threeDays = { start: new Date(today.start.getTime() - 2 * 86_400_000), end: today.end };

      await receive('400');

      const summary = await cashSummaryByDay(threeDays);
      expect(summary.days).toHaveLength(3);
      expect(summary.days.slice(0, 2).every((day) => day.in === '0' && day.out === '0')).toBe(true);
      expect(summary.days[2]).toMatchObject({ in: '400', out: '0' });
    });

    it('carries the closing balance into the next day as its opening', async () => {
      await setOpening('2000', '2026-09-01');
      const today = dayRange(new Date(), 'Asia/Karachi');
      const twoDays = { start: new Date(today.start.getTime() - 86_400_000), end: today.end };

      await receive('300');

      const summary = await cashSummaryByDay(twoDays);
      const [yesterday, todayRow] = summary.days;

      expect(yesterday).toMatchObject({ opening: '2000', closing: '2000' });
      expect(todayRow).toMatchObject({ opening: '2000', in: '300', closing: '2300' });
    });
  });
});
