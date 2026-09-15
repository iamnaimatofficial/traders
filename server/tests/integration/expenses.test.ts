import type { Express } from 'express';
import request from 'supertest';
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

/** A local calendar date `offset` days from today, as `YYYY-MM-DD`. */
function dayOffset(offset: number): string {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** Midday today, so the instant lands in today's local day whatever the zone. */
function middayToday(): string {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  return (date > new Date() ? new Date() : date).toISOString();
}

suite('/api/expenses', () => {
  let app: Express;
  let adminCookies: string[];
  let staffCookies: string[];
  let rentId: string;
  let electricityId: string;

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

    rentId = (await prisma.expenseCategory.create({ data: { name: 'Shop rent' }, select: { id: true } })).id;
    electricityId = (await prisma.expenseCategory.create({ data: { name: 'Electricity' }, select: { id: true } })).id;
  });

  const record = (body: Record<string, unknown>, cookies = adminCookies) =>
    request(app).post('/api/expenses').set('Cookie', cookies).send(body);

  describe('authorisation', () => {
    it('requires a session', async () => {
      await request(app).get('/api/expenses').expect(401);
      await request(app).get('/api/expenses/summary').expect(401);
      await request(app).post('/api/expenses').send({}).expect(401);
    });

    it('lets Staff read the figures but not change them — money out is administrator-only', async () => {
      await request(app).get('/api/expenses').set('Cookie', staffCookies).expect(200);
      await request(app).get('/api/expenses/summary').set('Cookie', staffCookies).expect(200);

      await record({ categoryId: rentId, amount: '100', paymentMethod: 'Cash' }, staffCookies).expect(403);
      expect(await prisma.expense.count()).toBe(0);
    });
  });

  describe('recording', () => {
    it('stores the expense with its category and who entered it', async () => {
      const response = await record({
        categoryId: rentId,
        amount: '35000',
        date: middayToday(),
        paymentMethod: 'Bank',
        reference: 'RENT-09',
        notes: 'Monthly shop rent',
      }).expect(201);

      expect(response.body.data).toMatchObject({
        categoryId: rentId,
        categoryName: 'Shop rent',
        amount: '35000',
        paymentMethod: 'Bank',
        reference: 'RENT-09',
        notes: 'Monthly shop rent',
      });
      expect(typeof response.body.data.amount).toBe('string');
    });

    it('defaults the date to now and keeps blank optional text as null', async () => {
      const response = await record({
        categoryId: rentId,
        amount: '500',
        paymentMethod: 'Cash',
        reference: '   ',
        notes: '',
      }).expect(201);

      expect(response.body.data.reference).toBeNull();
      expect(response.body.data.notes).toBeNull();
      expect(new Date(response.body.data.date).getTime()).toBeLessThanOrEqual(Date.now() + 1000);
    });

    it('rejects a zero amount, a future date, an unknown category and an inactive one', async () => {
      await record({ categoryId: rentId, amount: '0', paymentMethod: 'Cash' }).expect(422);

      const future = new Date();
      future.setDate(future.getDate() + 2);
      await record({ categoryId: rentId, amount: '10', date: future.toISOString(), paymentMethod: 'Cash' }).expect(422);

      await record({
        categoryId: '11111111-1111-4111-8111-111111111111',
        amount: '10',
        paymentMethod: 'Cash',
      }).expect(422);

      await prisma.expenseCategory.update({ where: { id: electricityId }, data: { active: false } });
      const inactive = await record({ categoryId: electricityId, amount: '10', paymentMethod: 'Cash' }).expect(422);
      expect(inactive.body.error.details.fieldErrors.categoryId).toBeDefined();

      expect(await prisma.expense.count()).toBe(0);
    });
  });

  describe('correcting', () => {
    it('edits in place — an expense has no ledger to reverse', async () => {
      const created = await record({ categoryId: rentId, amount: '900', paymentMethod: 'Cash' }).expect(201);

      const updated = await request(app)
        .patch(`/api/expenses/${created.body.data.id}`)
        .set('Cookie', adminCookies)
        .send({ amount: '950', categoryId: electricityId })
        .expect(200);

      expect(updated.body.data).toMatchObject({ amount: '950', categoryName: 'Electricity' });
      expect(await prisma.expense.count()).toBe(1);
    });

    it('refuses an empty edit and refuses Staff', async () => {
      const created = await record({ categoryId: rentId, amount: '900', paymentMethod: 'Cash' }).expect(201);
      const id = created.body.data.id as string;

      await request(app).patch(`/api/expenses/${id}`).set('Cookie', adminCookies).send({}).expect(422);
      await request(app).patch(`/api/expenses/${id}`).set('Cookie', staffCookies).send({ amount: '1' }).expect(403);
      await request(app).delete(`/api/expenses/${id}`).set('Cookie', staffCookies).expect(403);
    });

    it('deletes outright, because nothing else refers to it', async () => {
      const created = await record({ categoryId: rentId, amount: '900', paymentMethod: 'Cash' }).expect(201);

      await request(app).delete(`/api/expenses/${created.body.data.id}`).set('Cookie', adminCookies).expect(204);

      expect(await prisma.expense.count()).toBe(0);
      await request(app).get(`/api/expenses/${created.body.data.id}`).set('Cookie', adminCookies).expect(404);
    });

    it('keeps a category that expenses refer to, refusing nothing but reporting the count', async () => {
      await record({ categoryId: rentId, amount: '900', paymentMethod: 'Cash' }).expect(201);

      const category = await request(app).get(`/api/expense-categories/${rentId}`).set('Cookie', staffCookies).expect(200);
      expect(category.body.data.expenseCount).toBe(1);

      // Deactivation, not deletion: the recorded expense keeps its heading.
      await request(app)
        .patch(`/api/expense-categories/${rentId}`)
        .set('Cookie', adminCookies)
        .send({ active: false })
        .expect(200);

      const expense = await prisma.expense.findFirstOrThrow();
      expect(expense.categoryId).toBe(rentId);
    });
  });

  describe('listing', () => {
    it('filters by date range, so the screen can show one month', async () => {
      const oldDate = new Date();
      oldDate.setDate(oldDate.getDate() - 40);
      oldDate.setHours(12, 0, 0, 0);

      await record({ categoryId: rentId, amount: '1000', date: oldDate.toISOString(), paymentMethod: 'Cash' }).expect(201);
      await record({ categoryId: rentId, amount: '2000', date: middayToday(), paymentMethod: 'Cash' }).expect(201);

      const all = await request(app).get('/api/expenses').set('Cookie', adminCookies).expect(200);
      expect(all.body.meta.total).toBe(2);

      const recent = await request(app)
        .get(`/api/expenses?dateFrom=${dayOffset(-7)}&dateTo=${dayOffset(0)}`)
        .set('Cookie', adminCookies)
        .expect(200);
      expect(recent.body.meta.total).toBe(1);
      expect(recent.body.data[0].amount).toBe('2000');
    });

    it('includes an expense entered late on the closing day of the range', async () => {
      const lateToday = new Date();
      lateToday.setHours(23, 30, 0, 0);
      const stamp = lateToday > new Date() ? middayToday() : lateToday.toISOString();

      await record({ categoryId: rentId, amount: '700', date: stamp, paymentMethod: 'Cash' }).expect(201);

      const response = await request(app)
        .get(`/api/expenses?dateFrom=${dayOffset(0)}&dateTo=${dayOffset(0)}`)
        .set('Cookie', adminCookies)
        .expect(200);
      expect(response.body.meta.total).toBe(1);
    });

    it('filters by category and searches reference, note and heading', async () => {
      await record({ categoryId: rentId, amount: '1000', paymentMethod: 'Bank', reference: 'RENT-01' }).expect(201);
      await record({ categoryId: electricityId, amount: '400', paymentMethod: 'Cash', notes: 'Meter reading' }).expect(201);

      const byCategory = await request(app)
        .get(`/api/expenses?categoryId=${electricityId}`)
        .set('Cookie', adminCookies)
        .expect(200);
      expect(byCategory.body.meta.total).toBe(1);

      for (const term of ['RENT-01', 'meter', 'electric']) {
        const found = await request(app).get(`/api/expenses?search=${term}`).set('Cookie', adminCookies).expect(200);
        expect(found.body.meta.total, `search "${term}"`).toBe(1);
      }
    });

    it('rejects a malformed date and a malformed identifier', async () => {
      await request(app).get('/api/expenses?dateFrom=03-09-2026').set('Cookie', adminCookies).expect(422);
      await request(app).get('/api/expenses/not-a-uuid').set('Cookie', adminCookies).expect(422);
    });
  });

  describe('the profit summary', () => {
    /** A posted sale of one product, so there is revenue and a cost of goods. */
    async function sell(quantity: string, unitPrice: string): Promise<void> {
      const categoryId = (await createCategoryRecord({ name: `Cat ${Math.random().toString(36).slice(2, 7)}` })).id;
      const product = await createProductRecord(categoryId, { purchasePrice: '100', sellingPrice: '150' });
      const typeId = (await createCustomerTypeRecord({ name: `Type ${Math.random().toString(36).slice(2, 7)}` })).id;
      const customer = await prisma.customer.create({ data: { code: customerCodeFixture(), name: 'Buyer', typeId }, select: { id: true } });

      await request(app)
        .post('/api/stock/movements')
        .set('Cookie', adminCookies)
        .send({ productId: product.id, movementType: 'OPENING', quantity: '100' })
        .expect(201);

      await request(app)
        .post('/api/invoices')
        .set('Cookie', adminCookies)
        .send({ customerId: customer.id, items: [{ productId: product.id, quantity, unitPrice }] })
        .expect(201);
    }

    it('subtracts expenses from gross profit to give the net figure', async () => {
      // 10 × 150 = 1,500 revenue; cost 10 × 100 = 1,000; gross profit 500.
      await sell('10', '150');
      await record({ categoryId: rentId, amount: '200', date: middayToday(), paymentMethod: 'Cash' }).expect(201);

      const response = await request(app).get('/api/expenses/summary').set('Cookie', staffCookies).expect(200);

      expect(response.body.data).toMatchObject({
        revenue: '1500',
        costOfGoodsSold: '1000',
        grossProfit: '500',
        expenses: '200',
        expenseCount: 1,
        netProfit: '300',
      });
    });

    it('reports a loss rather than clamping at zero', async () => {
      await sell('1', '150');
      await record({ categoryId: rentId, amount: '5000', date: middayToday(), paymentMethod: 'Cash' }).expect(201);

      const response = await request(app).get('/api/expenses/summary').set('Cookie', adminCookies).expect(200);
      expect(response.body.data.netProfit).toBe('-4950');
    });

    it('breaks the expenses down by heading, largest first', async () => {
      await record({ categoryId: electricityId, amount: '400', date: middayToday(), paymentMethod: 'Cash' }).expect(201);
      await record({ categoryId: rentId, amount: '9000', date: middayToday(), paymentMethod: 'Bank' }).expect(201);
      await record({ categoryId: rentId, amount: '1000', date: middayToday(), paymentMethod: 'Bank' }).expect(201);

      const response = await request(app).get('/api/expenses/summary').set('Cookie', adminCookies).expect(200);

      expect(response.body.data.byCategory).toEqual([
        { categoryId: rentId, categoryName: 'Shop rent', amount: '10000', count: 2 },
        { categoryId: electricityId, categoryName: 'Electricity', amount: '400', count: 1 },
      ]);
      expect(response.body.data.expenses).toBe('10400');
    });

    it('honours the range on both sides of the calculation', async () => {
      const old = new Date();
      old.setDate(old.getDate() - 60);
      old.setHours(12, 0, 0, 0);

      await sell('10', '150');
      await record({ categoryId: rentId, amount: '9999', date: old.toISOString(), paymentMethod: 'Cash' }).expect(201);
      await record({ categoryId: rentId, amount: '100', date: middayToday(), paymentMethod: 'Cash' }).expect(201);

      const thisWeek = await request(app)
        .get(`/api/expenses/summary?dateFrom=${dayOffset(-6)}&dateTo=${dayOffset(0)}`)
        .set('Cookie', adminCookies)
        .expect(200);

      // The 60-day-old expense is outside the window; today's sale is inside it.
      expect(thisWeek.body.data).toMatchObject({ revenue: '1500', expenses: '100', netProfit: '400' });
      expect(thisWeek.body.data.rangeLabel).toBe(`${dayOffset(-6)} to ${dayOffset(0)}`);
    });

    it('ignores a cancelled sale, which is not revenue', async () => {
      await sell('10', '150');
      const invoice = await prisma.invoice.findFirstOrThrow({ select: { id: true } });
      await request(app).post(`/api/invoices/${invoice.id}/cancel`).set('Cookie', adminCookies).send({}).expect(200);

      const response = await request(app).get('/api/expenses/summary').set('Cookie', adminCookies).expect(200);
      expect(response.body.data).toMatchObject({ revenue: '0', costOfGoodsSold: '0', grossProfit: '0', netProfit: '0' });
    });

    it('answers with zeroes on an empty period rather than nulls', async () => {
      const response = await request(app).get('/api/expenses/summary').set('Cookie', adminCookies).expect(200);
      expect(response.body.data).toMatchObject({
        revenue: '0',
        costOfGoodsSold: '0',
        grossProfit: '0',
        expenses: '0',
        expenseCount: 0,
        netProfit: '0',
        byCategory: [],
        rangeLabel: 'All time',
      });
    });

    it('agrees with the profit-and-loss report for the same range', async () => {
      await sell('10', '150');
      await record({ categoryId: rentId, amount: '200', date: middayToday(), paymentMethod: 'Cash' }).expect(201);

      const summary = await request(app).get('/api/expenses/summary').set('Cookie', adminCookies).expect(200);
      const report = await request(app).get('/api/reports/profit-summary').set('Cookie', adminCookies).expect(200);

      const line = (name: string) =>
        (report.body.data.rows as { line: string; amount: string }[]).find((row) => row.line === name)?.amount;

      expect(line('Sales revenue')).toBe(summary.body.data.revenue);
      expect(line('Gross profit')).toBe(summary.body.data.grossProfit);
      expect(line('Net profit')).toBe(summary.body.data.netProfit);
    });
  });

  describe('/api/expense-categories', () => {
    it('creates a heading, trimmed, and rejects a case-insensitive duplicate', async () => {
      const created = await request(app)
        .post('/api/expense-categories')
        .set('Cookie', adminCookies)
        .send({ name: '  Fuel  ' })
        .expect(201);
      expect(created.body.data).toMatchObject({ name: 'Fuel', active: true, expenseCount: 0 });

      const duplicate = await request(app)
        .post('/api/expense-categories')
        .set('Cookie', adminCookies)
        .send({ name: 'FUEL' })
        .expect(409);
      expect(duplicate.body.error.details.fieldErrors.name).toBeDefined();
    });

    it('lets Staff read the list but not change it', async () => {
      await request(app).get('/api/expense-categories').set('Cookie', staffCookies).expect(200);
      await request(app).post('/api/expense-categories').set('Cookie', staffCookies).send({ name: 'Fuel' }).expect(403);
    });

    it('filters by status', async () => {
      await prisma.expenseCategory.update({ where: { id: electricityId }, data: { active: false } });

      const active = await request(app).get('/api/expense-categories?status=active').set('Cookie', adminCookies).expect(200);
      expect(active.body.data.map((row: { name: string }) => row.name)).toEqual(['Shop rent']);
    });
  });
});
