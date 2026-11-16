import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import {
  DEFAULT_PAYMENT_METHODS,
  ensureDefaultPaymentMethods,
} from '../../src/modules/payment-methods/payment-method.service.js';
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
import { createCustomerTypeRecord, customerCodeFixture } from '../helpers/master-data.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/**
 * Payment methods, and the `isCash` flag every cash figure rests on.
 *
 * The reason this table exists is that `Payment.paymentMethod` and
 * `Expense.paymentMethod` are free text, trimmed but never case-folded, so
 * "Cash", "cash" and "CASH" were three different strings and nothing could
 * reliably ask whether money went through the till. These tests hold the two
 * halves of the fix: the flag is stored, and every write path links to it.
 */
suite('payment methods', () => {
  let app: Express;
  let adminCookies: string[];
  let staffCookies: string[];
  let customerId: string;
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
    adminCookies = await signIn(app, await createTestUser({ name: 'Owner', role: 'administrator' }));
    staffCookies = await signIn(app, await createTestUser({ role: 'staff' }));

    // `resetDatabase` truncates reference data, so the standard set is recreated
    // the same way first-run setup does.
    await ensureDefaultPaymentMethods();
    const methods = await prisma.paymentMethod.findMany({ select: { id: true, name: true } });
    cashId = methods.find((method) => method.name === 'Cash')!.id;
    bankId = methods.find((method) => method.name === 'Bank')!.id;

    const typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
    customerId = (await prisma.customer.create({ data: { name: 'Ali Traders', typeId, code: customerCodeFixture() } })).id;
  });

  describe('the standard set', () => {
    it('seeds Cash, Bank, the two mobile wallets and Other, with only Cash touching the till', async () => {
      const response = await request(app).get('/api/payment-methods').set('Cookie', staffCookies).expect(200);

      const byName = new Map<string, boolean>(
        (response.body.data as { name: string; isCash: boolean }[]).map((row) => [row.name, row.isCash]),
      );
      expect(byName.get('Cash')).toBe(true);
      expect(byName.get('Bank')).toBe(false);
      expect(byName.get('JazzCash')).toBe(false);
      expect(byName.get('Easypaisa')).toBe(false);
      expect(byName.get('Other')).toBe(false);
    });

    it('is idempotent, so a second setup adds nothing', async () => {
      expect(await ensureDefaultPaymentMethods()).toBe(0);
      expect(await prisma.paymentMethod.count()).toBe(DEFAULT_PAYMENT_METHODS.length);
    });

    it('lists cash first — it is the method reached for most', async () => {
      const response = await request(app).get('/api/payment-methods').set('Cookie', staffCookies).expect(200);
      expect(response.body.data[0].name).toBe('Cash');
    });
  });

  describe('administration', () => {
    it('lets an administrator add a method and flag it as cash', async () => {
      const response = await request(app)
        .post('/api/payment-methods')
        .set('Cookie', adminCookies)
        .send({ name: 'Petty cash', isCash: true })
        .expect(201);

      expect(response.body.data).toMatchObject({ name: 'Petty cash', isCash: true, active: true, usageCount: 0 });
    });

    it('defaults a new method to not-cash, the safe direction', async () => {
      // Wrongly counting a method as cash overstates the drawer, which nobody
      // notices; wrongly leaving one out understates it, which the next count
      // makes obvious.
      const response = await request(app)
        .post('/api/payment-methods')
        .set('Cookie', adminCookies)
        .send({ name: 'Easypaisa' })
        .expect(201);

      expect(response.body.data.isCash).toBe(false);
    });

    it('refuses a name that differs only in case', async () => {
      // The database's unique index is case-sensitive, so "cash" would pass it —
      // and two methods differing only in case is the exact ambiguity this
      // table was introduced to remove.
      const response = await request(app)
        .post('/api/payment-methods')
        .set('Cookie', adminCookies)
        .send({ name: 'cash' })
        .expect(409);

      expect(response.body.error.details.fieldErrors.name).toBeDefined();
    });

    it('reports how many payments and expenses a method carries', async () => {
      await request(app)
        .post('/api/payments')
        .set('Cookie', adminCookies)
        .send({ partyType: 'CUSTOMER', customerId, amount: '500', paymentMethod: 'Cash', paymentMethodId: cashId })
        .expect(201);

      const response = await request(app).get(`/api/payment-methods/${cashId}`).set('Cookie', adminCookies).expect(200);
      expect(response.body.data.usageCount).toBe(1);
    });

    it('refuses to let a non-administrator change the set', async () => {
      // Reading is open — anyone taking money needs the list to pick from.
      await request(app).get('/api/payment-methods').set('Cookie', staffCookies).expect(200);

      await request(app)
        .post('/api/payment-methods')
        .set('Cookie', staffCookies)
        .send({ name: 'Sneaky', isCash: true })
        .expect(403);
      await request(app)
        .patch(`/api/payment-methods/${bankId}`)
        .set('Cookie', staffCookies)
        .send({ isCash: true })
        .expect(403);
    });
  });

  describe('linking a payment to its method', () => {
    const pay = (body: Record<string, unknown>) =>
      request(app)
        .post('/api/payments')
        .set('Cookie', adminCookies)
        .send({ partyType: 'CUSTOMER', customerId, amount: '500', ...body });

    it('links the method chosen from the list', async () => {
      const response = await pay({ paymentMethod: 'Cash', paymentMethodId: cashId }).expect(201);
      expect(response.body.data.payment).toMatchObject({ paymentMethod: 'Cash', paymentMethodId: cashId });
    });

    it('links free text by name, ignoring case, and stores the canonical spelling', async () => {
      // What keeps an older client, an import or a scripted call correct: it
      // sends only a string, and the row still ends up linked.
      const response = await pay({ paymentMethod: 'cash' }).expect(201);
      expect(response.body.data.payment).toMatchObject({ paymentMethod: 'Cash', paymentMethodId: cashId });
    });

    it('stores an unrecognised method as typed, unlinked, rather than refusing it', async () => {
      // The endpoint has always accepted any string, so rejecting one would
      // break a working client. It simply does not count as cash until an
      // administrator adds the method.
      const response = await pay({ paymentMethod: 'Jazzcash' }).expect(201);
      expect(response.body.data.payment).toMatchObject({ paymentMethod: 'Jazzcash', paymentMethodId: null });
    });

    it('refuses a retired method the operator picked from a stale list', async () => {
      await request(app)
        .patch(`/api/payment-methods/${bankId}`)
        .set('Cookie', adminCookies)
        .send({ active: false })
        .expect(200);

      const response = await pay({ paymentMethod: 'Bank', paymentMethodId: bankId }).expect(422);
      expect(response.body.error.details.fieldErrors.paymentMethodId).toBeDefined();
    });

    it('links cash taken at the counter on a sale', async () => {
      // The invoice path writes its own Payment row, and it has to be linked
      // too or every counter sale would be invisible to the cash figure.
      const categoryId = (await prisma.category.create({ data: { name: 'Grains' } })).id;
      const unit = await prisma.unit.create({ data: { name: 'bag' } });
      const product = await prisma.product.create({
        data: {
          name: 'Basmati Rice 5kg',
          sku: 'RICE-5KG',
          categoryId,
          baseUnitId: unit.id,
          purchasePrice: '900',
          sellingPrice: '1100',
        },
        select: { id: true },
      });
      await request(app)
        .post('/api/stock/movements')
        .set('Cookie', adminCookies)
        .send({ productId: product.id, movementType: 'OPENING', quantity: '10' })
        .expect(201);

      await request(app)
        .post('/api/invoices')
        .set('Cookie', adminCookies)
        .send({
          customerId,
          items: [{ productId: product.id, quantity: '1', unitPrice: '1100' }],
          paidAmount: '1100',
        })
        .expect(201);

      const payment = await prisma.payment.findFirstOrThrow({ select: { paymentMethod: true, paymentMethodId: true } });
      // The business default is "Cash", which resolves to the seeded row.
      expect(payment).toMatchObject({ paymentMethod: 'Cash', paymentMethodId: cashId });
    });
  });

  describe('linking an expense to its method', () => {
    let categoryId: string;

    beforeEach(async () => {
      categoryId = (await prisma.expenseCategory.create({ data: { name: 'Fuel' } })).id;
    });

    const spend = (body: Record<string, unknown>) =>
      request(app)
        .post('/api/expenses')
        .set('Cookie', adminCookies)
        .send({ categoryId, amount: '300', ...body });

    it('links free text by name', async () => {
      const response = await spend({ paymentMethod: 'CASH' }).expect(201);
      expect(response.body.data).toMatchObject({ paymentMethod: 'Cash', paymentMethodId: cashId });
    });

    it('moves the link with the name when an expense is corrected', async () => {
      // The figure reads the foreign key, so writing the name alone would leave
      // a row labelled Cash that the drawer never saw.
      const created = await spend({ paymentMethod: 'Bank' }).expect(201);
      expect(created.body.data.paymentMethodId).toBe(bankId);

      const updated = await request(app)
        .patch(`/api/expenses/${created.body.data.id}`)
        .set('Cookie', adminCookies)
        .send({ paymentMethod: 'Cash' })
        .expect(200);

      expect(updated.body.data).toMatchObject({ paymentMethod: 'Cash', paymentMethodId: cashId });
    });
  });

  describe('the opening cash position', () => {
    const settings = (body: Record<string, unknown>) =>
      request(app)
        .put('/api/business')
        .set('Cookie', adminCookies)
        .send({
          name: 'Naimat Traders',
          invoicePrefix: 'NT-',
          currency: 'PKR',
          timezone: 'Asia/Karachi',
          defaultPaymentMethod: 'Cash',
          lowStockThreshold: 5,
          ...body,
        });

    it('stores an opening balance and the day it was true', async () => {
      const response = await settings({ openingCashBalance: '25000', openingCashDate: '2026-09-01' }).expect(200);

      expect(response.body.data.openingCashBalance).toBe('25000');
      expect(response.body.data.openingCashDate).toContain('2026-09-01');
    });

    it('refuses an opening date in the future', async () => {
      const nextYear = new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10);
      await settings({ openingCashBalance: '1000', openingCashDate: nextYear }).expect(422);
    });

    it('leaves a declared opening balance alone when a save does not mention it', async () => {
      // Settings is a whole-record PUT, so a client built before these fields
      // existed sends neither. Treating that as zero would silently move the
      // cash figure.
      await settings({ openingCashBalance: '25000', openingCashDate: '2026-09-01' }).expect(200);

      const response = await settings({ name: 'Naimat Traders & Sons' }).expect(200);

      expect(response.body.data.openingCashBalance).toBe('25000');
      expect(response.body.data.openingCashDate).toContain('2026-09-01');
    });

    it('withdraws the opening position when the date is cleared', async () => {
      // Absent means unchanged, but an explicit null has to be able to take a
      // date back: while one is stored, every cash movement before it is left
      // out of the balance, and there would otherwise be no way to undo that.
      await settings({ openingCashBalance: '25000', openingCashDate: '2026-09-01' }).expect(200);

      const response = await settings({ openingCashBalance: '0', openingCashDate: null }).expect(200);

      expect(response.body.data.openingCashBalance).toBe('0');
      expect(response.body.data.openingCashDate).toBeNull();
    });

    it('starts at zero with no date declared', async () => {
      const response = await request(app).get('/api/business').set('Cookie', adminCookies).expect(200);
      expect(response.body.data.openingCashBalance).toBe('0');
      expect(response.body.data.openingCashDate).toBeNull();
    });
  });
});
