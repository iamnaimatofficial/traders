import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { ensureDefaultPaymentMethods } from '../../src/modules/payment-methods/payment-method.service.js';
import { getMoneyInsight } from '../../src/modules/dashboard/insights.service.js';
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
 * Sunday 20 September 2026, 3 pm in Karachi. The 30 local days ending today run
 * from Saturday 22 August, so the weeks start on the Mondays 17 August to 14 September.
 */
const NOW = new Date('2026-09-20T10:00:00.000Z');

suite('dashboard Money tab', () => {
  let app: Express;
  let adminCookies: string[];
  let typeId: string;
  let customerId: string;
  let supplierId: string;
  let bankMethodId: string;
  let expenseCategoryId: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });
  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    adminCookies = await signIn(app, await createTestUser({ role: 'administrator' }));
    await ensureDefaultPaymentMethods();
    bankMethodId = (await prisma.paymentMethod.findFirstOrThrow({ where: { name: 'Bank' } })).id;

    typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
    customerId = (await prisma.customer.create({ data: { code: customerCodeFixture(), name: 'Ali Traders', typeId } })).id;
    supplierId = (
      await request(app).post('/api/suppliers').set('Cookie', adminCookies).send({ companyName: 'Metro Wholesale' }).expect(201)
    ).body.data.id;
    expenseCategoryId = (await prisma.expenseCategory.create({ data: { name: 'Shop rent' }, select: { id: true } })).id;
  });

  const moveLatestPayment = async (at: string) => {
    const latest = await prisma.payment.findFirstOrThrow({ orderBy: { createdAt: 'desc' } });
    await prisma.payment.update({ where: { id: latest.id }, data: { date: new Date(at) } });
  };

  const receive = async (amount: string, at: string, extra: Record<string, unknown> = {}) => {
    await request(app)
      .post('/api/payments')
      .set('Cookie', adminCookies)
      .send({ partyType: 'CUSTOMER', customerId, amount, paymentMethod: 'Cash', ...extra })
      .expect(201);
    await moveLatestPayment(at);
  };

  const payOut = async (amount: string, at: string, extra: Record<string, unknown> = {}) => {
    await request(app)
      .post('/api/payments')
      .set('Cookie', adminCookies)
      .send({ partyType: 'SUPPLIER', supplierId, amount, paymentMethod: 'Cash', ...extra })
      .expect(201);
    await moveLatestPayment(at);
  };

  const spend = async (amount: string, at: string) => {
    await request(app)
      .post('/api/expenses')
      .set('Cookie', adminCookies)
      .send({ categoryId: expenseCategoryId, amount, paymentMethod: 'Cash' })
      .expect(201);
    const latest = await prisma.expense.findFirstOrThrow({ orderBy: { createdAt: 'desc' } });
    await prisma.expense.update({ where: { id: latest.id }, data: { date: new Date(at) } });
  };

  it('nets what customers owe against what is owed to suppliers', async () => {
    await request(app)
      .post('/api/customers')
      .set('Cookie', adminCookies)
      .send({ name: 'Owes Money Ltd', typeId, openingBalance: '10000' })
      .expect(201);
    await request(app)
      .post('/api/suppliers')
      .set('Cookie', adminCookies)
      .send({ companyName: 'Credit Supplies', openingBalance: '4000' })
      .expect(201);

    const { position } = await getMoneyInsight({ days: 30 }, NOW);

    expect(position).toMatchObject({
      receivables: '10000',
      receivableParties: 1,
      payables: '4000',
      payableParties: 1,
      netOwed: '6000',
    });
  });

  it('lists money in and out of each bank account, with no balance', async () => {
    const hbl = (
      await request(app)
        .post('/api/bank-accounts')
        .set('Cookie', adminCookies)
        .send({ paymentMethodId: bankMethodId, bankName: 'HBL', accountTitle: 'Naimat Traders', accountNumber: '1234560202' })
        .expect(201)
    ).body.data.id as string;
    await receive('2500', '2026-09-15T06:00:00.000Z', { paymentMethod: 'Bank', paymentMethodId: bankMethodId, bankAccountId: hbl });
    await payOut('1000', '2026-09-16T06:00:00.000Z', { paymentMethod: 'Bank', paymentMethodId: bankMethodId, bankAccountId: hbl });

    const { banks } = await getMoneyInsight({ days: 30 }, NOW);

    // Named the way every other screen names it.
    expect(banks).toEqual([{ accountId: hbl, name: 'HBL · 1234560202', moneyIn: '2500', moneyOut: '1000' }]);
  });

  it('adds up each week from Monday, empty weeks included', async () => {
    await receive('1000', '2026-08-25T06:00:00.000Z');
    await receive('500', '2026-09-10T06:00:00.000Z');
    await payOut('300', '2026-09-10T07:00:00.000Z');
    await spend('200', '2026-09-15T06:00:00.000Z');

    const { flow, totals } = await getMoneyInsight({ days: 30 }, NOW);

    expect(flow).toEqual([
      { weekStart: '2026-08-17', moneyIn: '0', moneyOut: '0' },
      { weekStart: '2026-08-24', moneyIn: '1000', moneyOut: '0' },
      { weekStart: '2026-08-31', moneyIn: '0', moneyOut: '0' },
      { weekStart: '2026-09-07', moneyIn: '500', moneyOut: '300' },
      { weekStart: '2026-09-14', moneyIn: '0', moneyOut: '200' },
    ]);
    expect(totals).toEqual({ moneyIn: '1500', moneyOut: '500', leftOver: '1000' });
  });

  it('gives zeros for an empty period', async () => {
    const insight = await getMoneyInsight({ days: 7 }, NOW);

    expect(insight.position).toMatchObject({ cashInHand: '0', receivables: '0', payables: '0', netOwed: '0' });
    expect(insight.banks).toEqual([]);
    expect(insight.flow).toEqual([{ weekStart: '2026-09-14', moneyIn: '0', moneyOut: '0' }]);
    expect(insight.totals).toEqual({ moneyIn: '0', moneyOut: '0', leftOver: '0' });
  });

  it('answers over HTTP to a dashboard viewer', async () => {
    await request(app).get('/api/dashboard/money').expect(401);
    const answer = await request(app).get('/api/dashboard/money?days=30').set('Cookie', adminCookies).expect(200);
    expect(answer.body.data.flow.length).toBeGreaterThan(0);
  });
});
