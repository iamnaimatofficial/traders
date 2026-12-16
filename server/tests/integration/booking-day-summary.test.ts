import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import { RouteDay } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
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
import type { SeededUser } from '../helpers/database.js';
import {
  createCategoryRecord,
  createCustomerTypeRecord,
  createProductRecord,
  createProductUnitRecord,
  customerCodeFixture,
} from '../helpers/master-data.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/**
 * A booker's day: the orders they took on one day of the shop's calendar, and the
 * few figures they want at the end of it — how many orders, the cash they took,
 * the units they sold.
 *
 * The shop is in Asia/Karachi (UTC+5), so its 14 December runs from 19:00 UTC on
 * the 13th to 19:00 UTC on the 14th. Every day boundary below is written in UTC
 * on purpose: the point is that the shop's day, not the server's, decides.
 */
suite('a booker’s day of orders', () => {
  let app: Express;
  let adminCookies: string[];
  let booker: SeededUser;
  let bookerCookies: string[];
  let aliId: string;
  let noorId: string;
  let riceId: string;
  let cartonUnitId: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });

  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    adminCookies = await signIn(app, await createTestUser({ name: 'Owner', role: 'administrator' }));
    booker = await createTestUser({ name: 'Imran Yousaf', role: 'order-booker' });

    const typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
    const areaId = (await prisma.recoveryArea.create({ data: { name: 'Iqbal Town', routeDay: RouteDay.MONDAY } })).id;
    await prisma.userRoute.create({ data: { userId: booker.id, areaId } });
    bookerCookies = await signIn(app, booker);

    const customer = (name: string) =>
      prisma.customer.create({ data: { code: customerCodeFixture(), name, typeId, areaId } }).then((row) => row.id);
    aliId = await customer('Ali General Store');
    noorId = await customer('Noor Kiryana');

    const categoryId = (await createCategoryRecord({ name: 'Grains' })).id;
    riceId = (
      await createProductRecord(categoryId, {
        name: 'Basmati Rice 5kg',
        sku: 'RICE-5KG',
        currentStock: '500',
        sellingPrice: '150',
      })
    ).id;
    cartonUnitId = (await createProductUnitRecord(riceId, 'carton', { conversion: '12', sellingPrice: '1700' })).unitId;
  });

  // ---- arrangement -------------------------------------------------------

  /** A day in the shop's calendar, by instants: 19:00 UTC the day before to 19:00 UTC. */
  const KARACHI = (day: number) => ({
    first: new Date(Date.UTC(2026, 11, day - 1, 19, 0, 0)),
    last: new Date(Date.UTC(2026, 11, day, 18, 59, 59)),
  });

  const book = async (
    overrides: Record<string, unknown>,
    takenAt: Date,
    cookies: string[] = bookerCookies,
  ): Promise<string> => {
    const response = await request(app)
      .post('/api/bookings')
      .set('Cookie', cookies)
      .send({
        clientRequestId: randomUUID(),
        customerId: aliId,
        items: [{ productId: riceId, quantity: '2', unitPrice: '150' }],
        discount: '0',
        cashReceived: '0',
        notes: null,
        ...overrides,
      })
      .expect(201);
    const id = response.body.data.id as string;
    await prisma.orderBooking.update({
      where: { id },
      data: { bookedAt: takenAt, expiresAt: new Date(takenAt.getTime() + 30 * 86_400_000) },
    });
    return id;
  };

  const summary = (query: string, cookies = bookerCookies) =>
    request(app).get(`/api/bookings/summary?${query}`).set('Cookie', cookies);

  const the14th = () => KARACHI(14).first;

  describe('the list for one day', () => {
    it('holds the orders taken on that day of the shop, to the minute either side', async () => {
      const before = await book({}, new Date(KARACHI(14).first.getTime() - 60_000));
      const first = await book({}, KARACHI(14).first);
      const last = await book({}, KARACHI(14).last);
      const after = await book({}, new Date(KARACHI(14).last.getTime() + 1_000));

      const response = await request(app)
        .get('/api/bookings?whose=mine&date=2026-12-14')
        .set('Cookie', bookerCookies)
        .expect(200);

      const ids = (response.body.data as { id: string }[]).map((row) => row.id).sort();
      expect(ids).toEqual([first, last].sort());
      expect(ids).not.toContain(before);
      expect(ids).not.toContain(after);
    });

    it('holds everything when no day is asked for', async () => {
      await book({}, KARACHI(13).first);
      await book({}, KARACHI(14).first);

      const response = await request(app).get('/api/bookings?whose=mine').set('Cookie', bookerCookies).expect(200);

      expect(response.body.data).toHaveLength(2);
    });

    it('refuses a day that is not a date', async () => {
      await request(app).get('/api/bookings?date=yesterday').set('Cookie', bookerCookies).expect(422);
      await request(app).get('/api/bookings?date=2026-13-45').set('Cookie', bookerCookies).expect(422);
    });
  });

  describe('the summary', () => {
    it('adds up the orders, the cash and the units of the day', async () => {
      // 2 × 150 = 300 with 100 taken; 1 carton at 1,700 and 3 × 150 = 2,150 paid in full.
      await book({ cashReceived: '100' }, the14th());
      await book(
        {
          customerId: noorId,
          items: [
            { productId: riceId, unitId: cartonUnitId, quantity: '1', unitPrice: '1700' },
            { productId: riceId, quantity: '3', unitPrice: '150' },
          ],
          cashReceived: '2150',
        },
        KARACHI(14).last,
      );

      const { body } = await summary('whose=mine&date=2026-12-14').expect(200);

      expect(body.data).toMatchObject({
        date: '2026-12-14',
        orders: 2,
        waiting: 2,
        confirmed: 0,
        notCounted: 0,
        total: '2450',
        cashReceived: '2250',
        leftToPay: '200',
        // Cartons and pieces are different things to count, so they are never added into one figure.
        units: [
          { unitName: 'pcs', quantity: '5' },
          { unitName: 'carton', quantity: '1' },
        ],
      });
    });

    it('counts the units sold by each kind of unit, across products, biggest first', async () => {
      const categoryId = (await prisma.product.findUniqueOrThrow({ where: { id: riceId } })).categoryId;
      const sugar = await createProductRecord(categoryId, { name: 'Sugar', sku: 'SUGAR', unit: 'kg', currentStock: '500' });
      const salt = await createProductRecord(categoryId, { name: 'Salt', sku: 'SALT', unit: 'pcs', currentStock: '500' });

      await book(
        {
          items: [
            { productId: sugar.id, quantity: '2.5', unitPrice: '200' },
            { productId: salt.id, quantity: '4', unitPrice: '50' },
            { productId: riceId, quantity: '3', unitPrice: '150' },
          ],
        },
        the14th(),
      );
      await book(
        {
          customerId: noorId,
          items: [
            { productId: sugar.id, quantity: '1.5', unitPrice: '200' },
            { productId: riceId, unitId: cartonUnitId, quantity: '2', unitPrice: '1700' },
          ],
        },
        KARACHI(14).last,
      );

      const { body } = await summary('whose=mine&date=2026-12-14').expect(200);

      // Pieces: 4 salt + 3 rice. Kilos: 2.5 + 1.5 sugar. Cartons: 2 rice. Largest figure first.
      expect(body.data.units).toEqual([
        { unitName: 'pcs', quantity: '7' },
        { unitName: 'kg', quantity: '4' },
        { unitName: 'carton', quantity: '2' },
      ]);
    });

    it('lists units of equal size by name, so the order never changes between reads', async () => {
      const categoryId = (await prisma.product.findUniqueOrThrow({ where: { id: riceId } })).categoryId;
      const sugar = await createProductRecord(categoryId, { name: 'Sugar', sku: 'SUGAR', unit: 'kg', currentStock: '500' });
      await book(
        {
          items: [
            { productId: riceId, quantity: '2', unitPrice: '150' },
            { productId: sugar.id, quantity: '2', unitPrice: '200' },
          ],
        },
        the14th(),
      );

      const { body } = await summary('whose=mine&date=2026-12-14').expect(200);

      expect(body.data.units).toEqual([
        { unitName: 'kg', quantity: '2' },
        { unitName: 'pcs', quantity: '2' },
      ]);
    });

    it('breaks the day down by customer, biggest first, and by product and unit', async () => {
      await book({ cashReceived: '100' }, the14th());
      await book({}, KARACHI(14).last);
      await book(
        {
          customerId: noorId,
          items: [{ productId: riceId, unitId: cartonUnitId, quantity: '1', unitPrice: '1700' }],
          cashReceived: '1700',
        },
        KARACHI(14).last,
      );

      const { body } = await summary('whose=mine&date=2026-12-14').expect(200);

      expect(body.data.customers).toEqual([
        { name: 'Noor Kiryana', orders: 1, total: '1700', cashReceived: '1700' },
        { name: 'Ali General Store', orders: 2, total: '600', cashReceived: '100' },
      ]);
      const rows = body.data.products as { productName: string; unitName: string; quantity: string; amount: string }[];
      const carton = rows.find((row) => row.unitName === 'carton');
      const base = rows.find((row) => row.unitName !== 'carton');
      expect(carton).toMatchObject({ productName: 'Basmati Rice 5kg', quantity: '1', amount: '1700' });
      expect(base).toMatchObject({ productName: 'Basmati Rice 5kg', quantity: '4', amount: '600' });
      expect(rows).toHaveLength(2);
    });

    it('counts an order the office confirmed, and tells it apart from one still waiting', async () => {
      const sold = await book({ cashReceived: '300' }, the14th());
      await book({}, the14th());
      await request(app)
        .post(`/api/bookings/${sold}/approve`)
        .set('Cookie', adminCookies)
        .send({ mode: 'confirm', paidAmount: '300' })
        .expect(200);

      const { body } = await summary('whose=mine&date=2026-12-14').expect(200);

      expect(body.data).toMatchObject({ orders: 2, waiting: 1, confirmed: 1, notCounted: 0 });
    });

    it('leaves out orders the office turned down or that ran out, and says how many', async () => {
      await book({}, the14th());
      const turnedDown = await book({ cashReceived: '300' }, the14th());
      const lapsed = await book({ cashReceived: '300' }, the14th());
      await request(app)
        .post(`/api/bookings/${turnedDown}/reject`)
        .set('Cookie', adminCookies)
        .send({ reason: 'Customer over limit' })
        .expect(200);
      await prisma.orderBooking.update({ where: { id: lapsed }, data: { expiresAt: new Date(Date.now() - 1_000) } });

      const { body } = await summary('whose=mine&date=2026-12-14').expect(200);

      // Only the one still live counts, so the cash on the other two is not the booker's to report.
      expect(body.data).toMatchObject({
        orders: 1,
        total: '300',
        cashReceived: '0',
        notCounted: 2,
        units: [{ unitName: 'pcs', quantity: '2' }],
      });
    });

    it('is all zeros for a day with nothing in it', async () => {
      const { body } = await summary('whose=mine&date=2026-12-14').expect(200);

      expect(body.data).toMatchObject({
        orders: 0,
        waiting: 0,
        confirmed: 0,
        notCounted: 0,
        total: '0',
        cashReceived: '0',
        leftToPay: '0',
        units: [],
        customers: [],
        products: [],
      });
    });

    it('is for today in the shop when no day is given', async () => {
      await book({ cashReceived: '50' }, new Date());
      await book({}, new Date(Date.now() - 3 * 86_400_000));

      const { body } = await summary('whose=mine').expect(200);

      expect(body.data.orders).toBe(1);
      expect(body.data.cashReceived).toBe('50');
      expect(body.data.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('never mixes in somebody else’s orders for a booker', async () => {
      const other = await createTestUser({ name: 'Bilal', role: 'order-booker' });
      const otherArea = await prisma.recoveryArea.create({ data: { name: 'Cantt', routeDay: RouteDay.FRIDAY } });
      await prisma.userRoute.create({ data: { userId: other.id, areaId: otherArea.id } });
      const otherCustomer = await prisma.customer.create({
        data: {
          code: customerCodeFixture(),
          name: 'Cantt Mart',
          typeId: (await prisma.customerType.findFirstOrThrow()).id,
          areaId: otherArea.id,
        },
      });
      await book({ customerId: otherCustomer.id, cashReceived: '300' }, the14th(), await signIn(app, other));
      await book({}, the14th());

      // Asking for everyone's still gives a booker only their own.
      const mine = await summary('whose=everyone&date=2026-12-14').expect(200);
      expect(mine.body.data.orders).toBe(1);

      // The office can see the whole day's orders.
      const office = await summary('whose=everyone&date=2026-12-14', adminCookies).expect(200);
      expect(office.body.data.orders).toBe(2);
    });

    it('refuses a day that is not a date, and somebody who neither books nor reviews', async () => {
      await summary('date=tomorrow').expect(422);

      // A role that can look at the dashboard and nothing about orders.
      await prisma.role.create({
        data: {
          slug: 'dashboard-only',
          name: 'Dashboard only',
          permissions: { create: [{ permission: PERMISSIONS.DASHBOARD_VIEW }] },
        },
      });
      const viewer = await signIn(app, await createTestUser({ name: 'Viewer', role: 'dashboard-only' }));
      await request(app).get('/api/bookings/summary?date=2026-12-14').set('Cookie', viewer).expect(403);
    });
  });
});
