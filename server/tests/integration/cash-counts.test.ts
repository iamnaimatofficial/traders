import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { cashBook, cashPosition, cashSummaryByDay } from '../../src/modules/cash/cash.service.js';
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

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/** Rs 9,650: 1 × 5,000, 4 × 1,000, 1 × 500, 1 × 100, 1 × 50. */
const LINES = [
  { denomination: 5000, quantity: 1 },
  { denomination: 1000, quantity: 4 },
  { denomination: 500, quantity: 1 },
  { denomination: 100, quantity: 1 },
  { denomination: 50, quantity: 1 },
];

/**
 * Counting the drawer.
 *
 * Cash in hand already holds every cash sale, so the danger is counting money twice. What
 * is checked here is that a count of the drawer sets the figure, extra cash adds to it, and
 * every screen that shows cash agrees afterwards.
 */
suite('cash counts', () => {
  let app: Express;
  let cookies: string[];

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });
  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    await ensureDefaultPaymentMethods();
    cookies = await signIn(app, await createTestUser({ name: 'Bilal Ahmed', role: 'staff' }));
    await prisma.business.updateMany({
      data: { openingCashBalance: '10000', openingCashDate: new Date('2026-09-01') },
    });
  });

  const save = (id: string, body: object, as = cookies) =>
    request(app).put(`/api/cash-counts/${id}`).set('Cookie', as).send(body);
  const finalize = (id: string, body: object, as = cookies) =>
    request(app).post(`/api/cash-counts/${id}/finalize`).set('Cookie', as).send(body);
  const list = () => request(app).get('/api/cash-counts').set('Cookie', cookies).expect(200);
  const inHand = async () => (await cashPosition()).inHand;
  const today = () => dayRange(new Date(), 'Asia/Karachi');

  describe('finalizing', () => {
    it('sets cash in hand to the counted drawer and records the shortage', async () => {
      const res = await finalize(randomUUID(), {
        lines: LINES,
        use: 'DRAWER',
        expectedCash: '10000',
        note: 'Change given wrong',
      }).expect(200);

      expect(res.body.data).toMatchObject({
        status: 'FINAL',
        cashTotal: '9650',
        noteCount: 8,
        difference: '-350',
        countedByName: 'Bilal Ahmed',
        note: 'Change given wrong',
      });
      expect(await inHand()).toBe('9650');
    });

    it('will not empty the drawer from a bank amount alone', async () => {
      const body = { lines: [], bankAmount: '500' };
      await finalize(randomUUID(), { ...body, use: 'DRAWER', expectedCash: '10000' }).expect(422);
      await finalize(randomUUID(), { ...body, use: 'NONE' }).expect(200);
      expect(await inHand()).toBe('10000');
    });

    it('raises cash in hand when the drawer is over', async () => {
      const lines = [{ denomination: 5000, quantity: 3 }];
      await finalize(randomUUID(), { lines, use: 'DRAWER', expectedCash: '10000' }).expect(200);
      expect(await inHand()).toBe('15000');
    });

    it('does not count the same drawer twice when it is counted again', async () => {
      await finalize(randomUUID(), { lines: LINES, use: 'DRAWER', expectedCash: '10000' }).expect(200);
      const again = await finalize(randomUUID(), { lines: LINES, use: 'DRAWER', expectedCash: '9650' }).expect(200);

      expect(again.body.data.difference).toBe('0');
      expect(await inHand()).toBe('9650');
      expect((await cashBook(today())).movements).toHaveLength(1);
    });

    it('adds extra cash on top', async () => {
      const res = await finalize(randomUUID(), { lines: LINES, use: 'EXTRA' }).expect(200);
      expect(res.body.data.difference).toBeNull();
      expect(await inHand()).toBe('19650');
    });

    it('leaves cash in hand alone when it is only written down', async () => {
      await finalize(randomUUID(), { lines: LINES, use: 'NONE' }).expect(200);
      expect(await inHand()).toBe('10000');
    });

    it('never puts the bank amount into cash or a bank account', async () => {
      const res = await finalize(randomUUID(), {
        lines: LINES,
        bankAmount: '25000.50',
        use: 'DRAWER',
        expectedCash: '10000',
      }).expect(200);

      expect(res.body.data).toMatchObject({ bankAmount: '25000.5', grandTotal: '34650.5' });
      expect(await inHand()).toBe('9650');
      expect(await prisma.payment.count()).toBe(0);
    });

    it('refuses a difference the person did not see', async () => {
      const id = randomUUID();
      const res = await finalize(id, { lines: LINES, use: 'DRAWER', expectedCash: '9999' }).expect(409);
      expect(res.body.error.message).toContain('changed while you were counting');
      expect(await prisma.cashCount.count()).toBe(0);
      expect(await inHand()).toBe('10000');
    });

    it('can correct cash in hand that had gone below zero', async () => {
      await prisma.business.updateMany({ data: { openingCashBalance: '-200' } });
      await finalize(randomUUID(), { lines: LINES, use: 'DRAWER', expectedCash: '-200' }).expect(200);
      expect(await inHand()).toBe('9650');
    });

    it('answers a repeated request without adding the cash again', async () => {
      const id = randomUUID();
      const body = { lines: LINES, use: 'EXTRA' };
      await finalize(id, body).expect(200);
      await finalize(id, body).expect(200);
      expect(await inHand()).toBe('19650');
    });

    it('corrects a difference once when two people finalize together', async () => {
      const body = { lines: LINES, use: 'DRAWER', expectedCash: '10000' };
      const results = await Promise.all([finalize(randomUUID(), body), finalize(randomUUID(), body)]);
      expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
      expect(await inHand()).toBe('9650');
    });

    it('locks the count', async () => {
      const id = randomUUID();
      await finalize(id, { lines: LINES, use: 'EXTRA' }).expect(200);

      await save(id, { lines: [{ denomination: 10, quantity: 1 }] }).expect(409);
      await finalize(id, { lines: [{ denomination: 10, quantity: 1 }], use: 'EXTRA' }).expect(409);
      await request(app).delete(`/api/cash-counts/${id}`).set('Cookie', cookies).expect(409);
      expect(await inHand()).toBe('19650');
    });
  });

  describe('everywhere cash is shown', () => {
    it('agrees in the cash book, the daily summary, the report and the dashboard', async () => {
      const admin = await signIn(app, await createTestUser({ role: 'administrator' }));
      await finalize(randomUUID(), { lines: LINES, use: 'DRAWER', expectedCash: '10000', note: 'Short' }).expect(200);

      const book = await cashBook(today());
      expect(book).toMatchObject({ in: '0', out: '350', closing: '9650' });
      expect(book.movements[0]).toMatchObject({ kind: 'COUNT_OUT', party: 'Drawer was short', reference: 'Short' });

      const days = (await cashSummaryByDay(today())).days;
      expect(days.at(-1)).toMatchObject({ out: '350', closing: '9650' });

      const report = await request(app).get('/api/reports/cash-book').set('Cookie', admin).expect(200);
      const row = report.body.data.rows.find((entry: { type: string }) => entry.type === 'Cash count');
      expect(row).toMatchObject({ in: null, out: '350', balance: '9650' });

      const dashboard = await request(app).get('/api/dashboard/summary').set('Cookie', admin).expect(200);
      expect(dashboard.body.data.cash).toMatchObject({
        inHand: '9650',
        lastCount: { use: 'DRAWER', cashTotal: '9650', difference: '-350' },
      });
    });
  });

  describe('drafts', () => {
    it('saves, saves over and lists a draft without touching cash', async () => {
      const id = randomUUID();
      await save(id, { lines: LINES }).expect(200);
      await save(id, { lines: [{ denomination: 100, quantity: 3 }, { denomination: 20, quantity: 0 }] }).expect(200);

      const { data, meta } = (await list()).body;
      expect(data).toHaveLength(1);
      expect(data[0]).toMatchObject({
        id,
        status: 'DRAFT',
        cashTotal: '300',
        lines: [{ denomination: 100, quantity: 3 }],
      });
      expect(meta.pagination?.total ?? meta.total).toBe(1);
      expect(await inHand()).toBe('10000');
    });

    it('becomes the finalized count, not a second one', async () => {
      const id = randomUUID();
      await save(id, { lines: LINES }).expect(200);
      await finalize(id, { lines: LINES, use: 'DRAWER', expectedCash: '10000' }).expect(200);
      expect(await prisma.cashCount.count()).toBe(1);
    });

    it('can be removed', async () => {
      const id = randomUUID();
      await save(id, { lines: LINES }).expect(200);
      await request(app).delete(`/api/cash-counts/${id}`).set('Cookie', cookies).expect(204);
      await request(app).delete(`/api/cash-counts/${id}`).set('Cookie', cookies).expect(404);
    });
  });

  describe('what is refused', () => {
    it.each([
      ['a note that does not exist', { lines: [{ denomination: 200, quantity: 1 }] }],
      ['the same note twice', { lines: [LINES[0], LINES[0]] }],
      ['a quantity below zero', { lines: [{ denomination: 100, quantity: -1 }] }],
      ['part of a note', { lines: [{ denomination: 100, quantity: 1.5 }] }],
      ['a bank amount below zero', { lines: LINES, bankAmount: '-5' }],
      ['an empty count', { lines: [{ denomination: 100, quantity: 0 }] }],
    ])('refuses %s', async (_name, body) => {
      await save(randomUUID(), body).expect(422);
      expect(await prisma.cashCount.count()).toBe(0);
    });

    it('keeps out a role without the permission', async () => {
      const booker = await signIn(app, await createTestUser({ role: 'order-booker' }));
      await request(app).get('/api/cash-counts/now').set('Cookie', booker).expect(403);
      await save(randomUUID(), { lines: LINES }, booker).expect(403);
      await finalize(randomUUID(), { lines: LINES, use: 'EXTRA' }, booker).expect(403);
    });
  });
});
