import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import { LedgerEntryType } from '@prisma/client';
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
import { createCustomerTypeRecord } from '../helpers/master-data.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/**
 * Deposit: many customers' payments received in one sitting.
 *
 * What it must never do differently from receiving one payment: the ledger entry each
 * row writes is the one the single route writes (the WhatsApp thank-you reads it), the
 * method, bank account and booker follow the same rules, and a row that is wrong stops
 * the whole deposit rather than leaving it half recorded.
 */
suite('POST /api/payments/deposit', () => {
  let app: Express;
  let adminCookies: string[];
  let staffCookies: string[];
  let ali: string;
  let bilal: string;
  let chaudhry: string;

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

    const typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
    const customer = async (name: string, openingBalance: string) =>
      (
        await request(app)
          .post('/api/customers')
          .set('Cookie', staffCookies)
          .send({ name, typeId, openingBalance })
          .expect(201)
      ).body.data.id as string;
    ali = await customer('Ali Traders', '10000');
    bilal = await customer('Bilal Store', '3200');
    chaudhry = await customer('Chaudhry Mart', '0');
  });

  const deposit = (body: Record<string, unknown>, cookies = staffCookies) =>
    request(app)
      .post('/api/payments/deposit')
      .set('Cookie', cookies)
      .send({ batchId: randomUUID(), paymentMethod: 'Cash', ...body });

  const balanceOf = async (customerId: string) =>
    (await request(app).get(`/api/credits/customers/${customerId}/ledger`).set('Cookie', staffCookies).expect(200)).body
      .data.balance as string;

  describe('recording', () => {
    it('records every row as a payment with its ledger entry, and reports each new balance', async () => {
      const response = await deposit({
        rows: [
          { customerId: ali, amount: '2500', reference: 'CHQ-1' },
          { customerId: bilal, amount: '3200' },
          { customerId: chaudhry, amount: '500' },
        ],
      }).expect(201);

      expect(response.body.data).toMatchObject({ replayed: false, count: 3, total: '6200' });
      expect(response.body.data.rows).toEqual([
        expect.objectContaining({
          index: 0,
          customerId: ali,
          customerName: 'Ali Traders',
          amount: '2500',
          reference: 'CHQ-1',
          balanceBefore: '10000',
          balanceAfter: '7500',
          leavesAdvance: false,
        }),
        expect.objectContaining({ index: 1, customerName: 'Bilal Store', balanceBefore: '3200', balanceAfter: '0', leavesAdvance: false }),
        // More than was owed is accepted, as for a single payment, and said so.
        expect.objectContaining({ index: 2, customerName: 'Chaudhry Mart', balanceBefore: '0', balanceAfter: '-500', leavesAdvance: true }),
      ]);

      expect(await prisma.payment.count()).toBe(3);
      expect(await balanceOf(ali)).toBe('7500');
      expect(await balanceOf(bilal)).toBe('0');
      expect(await balanceOf(chaudhry)).toBe('-500');
    });

    it('writes the same ledger entry a single payment writes, which is what the WhatsApp thank-you reads', async () => {
      const response = await deposit({ rows: [{ customerId: ali, amount: '2500', reference: 'CHQ-1' }, { customerId: bilal, amount: '100' }] }).expect(201);

      const [first, second] = response.body.data.rows as { paymentId: string }[];
      const entry = await prisma.customerTransaction.findFirstOrThrow({ where: { referenceId: first!.paymentId } });
      expect(entry).toMatchObject({
        customerId: ali,
        type: LedgerEntryType.PAYMENT,
        referenceType: 'PAYMENT',
        invoiceId: null,
        notes: 'Payment · CHQ-1',
      });
      expect(entry.amount.toString()).toBe('-2500');

      const bare = await prisma.customerTransaction.findFirstOrThrow({ where: { referenceId: second!.paymentId } });
      expect(bare.notes).toBe('Payment');
      expect(bare.amount.toString()).toBe('-100');
    });

    it('puts the shared method, bank account and booker on every payment', async () => {
      await ensureDefaultPaymentMethods();
      const bank = await prisma.paymentMethod.findFirstOrThrow({ where: { name: 'Bank' } });
      const account = await request(app)
        .post('/api/bank-accounts')
        .set('Cookie', adminCookies)
        .send({ paymentMethodId: bank.id, bankName: 'HBL', accountTitle: 'Naimat Traders', accountNumber: '0202' })
        .expect(201);
      const imran = await createTestUser({ name: 'Imran Yousaf', role: 'order-booker' });

      await deposit({
        paymentMethod: 'Bank',
        bankAccountId: account.body.data.id,
        receivedById: imran.id,
        rows: [{ customerId: ali, amount: '100' }, { customerId: bilal, amount: '200' }],
      }).expect(201);

      const payments = await prisma.payment.findMany({ orderBy: { amount: 'asc' } });
      expect(payments).toHaveLength(2);
      for (const payment of payments) {
        expect(payment).toMatchObject({
          paymentMethod: 'Bank',
          paymentMethodId: bank.id,
          bankAccountId: account.body.data.id,
          bankAccountLabel: 'HBL · 0202',
          receivedById: imran.id,
        });
      }
    });

    it('names nobody when no booker is chosen: money paid at the shop', async () => {
      await deposit({ rows: [{ customerId: ali, amount: '100' }] }).expect(201);
      expect((await prisma.payment.findFirstOrThrow()).receivedById).toBeNull();
    });
  });

  describe('all or nothing', () => {
    it('refuses cash that names a bank account, and someone who cannot receive money, recording nothing', async () => {
      await ensureDefaultPaymentMethods();
      const bank = await prisma.paymentMethod.findFirstOrThrow({ where: { name: 'Bank' } });
      const account = (
        await request(app)
          .post('/api/bank-accounts')
          .set('Cookie', adminCookies)
          .send({ paymentMethodId: bank.id, bankName: 'HBL', accountTitle: 'Naimat Traders', accountNumber: '0202' })
          .expect(201)
      ).body.data.id as string;
      const clerk = await createTestUser({ name: 'Clerk', role: 'staff' });
      const rows = [{ customerId: ali, amount: '100' }];

      const cash = await deposit({ rows, bankAccountId: account }).expect(422);
      expect(cash.body.error.details.fieldErrors.bankAccountId).toBeDefined();

      for (const receivedById of [clerk.id, randomUUID()]) {
        const refused = await deposit({ rows, receivedById }).expect(422);
        expect(refused.body.error.details.fieldErrors.receivedById).toBeDefined();
      }

      expect(await prisma.payment.count()).toBe(0);
      expect(await balanceOf(ali)).toBe('10000');
    });

    it('names every row that is wrong, each on its own row, and records none of them', async () => {
      await prisma.customer.update({ where: { id: bilal }, data: { active: false } });

      const response = await deposit({
        rows: [
          { customerId: ali, amount: '100' },
          { customerId: bilal, amount: '100' },
          { customerId: randomUUID(), amount: '100' },
        ],
      }).expect(422);

      const fields = response.body.error.details.fieldErrors;
      expect(fields['rows.1.customerId']).toEqual([expect.stringMatching(/inactive/i)]);
      expect(fields['rows.2.customerId']).toEqual([expect.stringMatching(/not found/i)]);
      expect(fields).not.toHaveProperty('rows.0.customerId');
      expect(response.body.error.message).toMatch(/2 rows need attention\. Nothing was recorded/);

      // Row 0 was fine, and was not recorded either.
      expect(await prisma.payment.count()).toBe(0);
      expect(await balanceOf(ali)).toBe('10000');
    });

    it('refuses the same customer on two rows, naming the second', async () => {
      const response = await deposit({
        rows: [
          { customerId: ali, amount: '100' },
          { customerId: bilal, amount: '100' },
          { customerId: ali, amount: '50' },
        ],
      }).expect(422);

      expect(response.body.error.details.fieldErrors['rows.2.customerId']).toEqual([expect.stringMatching(/already in this deposit/i)]);
      expect(await prisma.payment.count()).toBe(0);
    });

    it('checks each amount the way a single payment is checked', async () => {
      const response = await deposit({
        rows: [
          { customerId: ali, amount: '0' },
          { customerId: bilal, amount: '-5' },
          { customerId: chaudhry, amount: 'lots' },
        ],
      }).expect(422);

      expect(Object.keys(response.body.error.details.fieldErrors).sort()).toEqual(['rows.0.amount', 'rows.1.amount', 'rows.2.amount']);
      expect(await prisma.payment.count()).toBe(0);
    });

    it('is refused when empty, when larger than one deposit can be, and without a batch id', async () => {
      const empty = await deposit({ rows: [] }).expect(422);
      expect(empty.body.error.details.fieldErrors.rows).toEqual([expect.stringMatching(/at least one customer/i)]);

      const many = Array.from({ length: 201 }, () => ({ customerId: randomUUID(), amount: '1' }));
      const tooMany = await deposit({ rows: many }).expect(422);
      expect(tooMany.body.error.details.fieldErrors.rows).toEqual([expect.stringMatching(/at most 200/i)]);

      await request(app)
        .post('/api/payments/deposit')
        .set('Cookie', staffCookies)
        .send({ paymentMethod: 'Cash', rows: [{ customerId: ali, amount: '1' }] })
        .expect(422);
    });
  });

  describe('once', () => {
    it('returns what the first send recorded when the same deposit is sent again, and adds nothing', async () => {
      const body = { batchId: randomUUID(), rows: [{ customerId: ali, amount: '2500' }, { customerId: bilal, amount: '200' }] };

      const first = await deposit(body).expect(201);
      const second = await deposit(body).expect(200);

      expect(second.body.data.replayed).toBe(true);
      expect(second.body.data.rows.map((row: { paymentId: string }) => row.paymentId)).toEqual(
        first.body.data.rows.map((row: { paymentId: string }) => row.paymentId),
      );
      expect(second.body.data).toMatchObject({ count: 2, total: '2700' });
      expect(await prisma.payment.count()).toBe(2);
      expect(await balanceOf(ali)).toBe('7500');
    });

    it('records one deposit when two copies arrive together', async () => {
      const body = { batchId: randomUUID(), rows: [{ customerId: ali, amount: '2500' }, { customerId: bilal, amount: '200' }] };

      const [a, b] = await Promise.all([deposit(body), deposit(body)]);

      expect([a.status, b.status].sort()).toEqual([200, 201]);
      expect(await prisma.payment.count()).toBe(2);
      expect(await balanceOf(ali)).toBe('7500');
    });

    it('treats a different batch as a different deposit', async () => {
      await deposit({ rows: [{ customerId: ali, amount: '100' }] }).expect(201);
      await deposit({ rows: [{ customerId: ali, amount: '100' }] }).expect(201);
      expect(await prisma.payment.count()).toBe(2);
    });
  });

  describe('authorisation', () => {
    it('requires a session', async () => {
      await request(app).post('/api/payments/deposit').send({ batchId: randomUUID(), paymentMethod: 'Cash', rows: [] }).expect(401);
    });

    it('is for those who receive customer payments', async () => {
      const viewer = await prisma.role.create({
        data: { slug: 'viewer', name: 'Viewer', permissions: { create: [{ permission: 'payments.view' }] } },
      });
      const viewerCookies = await signIn(app, await createTestUser({ roleId: viewer.id }));

      await deposit({ rows: [{ customerId: ali, amount: '100' }] }, viewerCookies).expect(403);
      expect(await prisma.payment.count()).toBe(0);
    });
  });
});
