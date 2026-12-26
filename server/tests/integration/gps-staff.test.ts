import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import { BookingStatus } from '@prisma/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { localDateKey } from '../../src/utils/date-range.js';
import { SKIP_REASON, createTestUser, databaseAvailable, migrateTestDatabase, signIn, testApp } from '../helpers/database.js';
import type { SeededUser } from '../helpers/database.js';
import { arrangeFieldShop, daysAgo, minutesAgo, read } from '../helpers/field-app.js';
import type { FieldShop } from '../helpers/field-app.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

const today = () => localDateKey(new Date(), 'Asia/Karachi');

/** What the office sees of the bookers' working days. */
suite('staff on the map', () => {
  let app: Express;
  let shop: FieldShop;
  let owner: SeededUser;
  let ownerCookies: string[];
  let bookings = 0;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });
  afterAll(() => prisma.$disconnect());
  beforeEach(async () => {
    shop = await arrangeFieldShop(app);
    owner = await createTestUser({ name: 'Owner', role: 'administrator' });
    ownerCookies = await signIn(app, owner);
  });

  const startDay = (startedAt: string | Date, overrides: Record<string, unknown> = {}) =>
    prisma.trackingSession.create({ data: { clientId: randomUUID(), userId: shop.booker.id, startedAt, ...overrides } });
  const point = (sessionId: string, recordedAt: string | Date, overrides: Record<string, unknown> = {}) =>
    prisma.locationPoint.create({
      data: { id: randomUUID(), sessionId, latitude: 31.5, longitude: 74.3, accuracy: 8, battery: 71, recordedAt, ...overrides },
    });
  const order = (overrides: Record<string, unknown> = {}) =>
    prisma.orderBooking.create({
      data: {
        number: `BK-${String((bookings += 1)).padStart(6, '0')}`,
        clientRequestId: randomUUID(),
        bookerId: shop.booker.id,
        customerId: shop.customerId,
        subtotal: '1500.50',
        total: '1500.50',
        cashReceived: '500',
        bookedAt: new Date(),
        expiresAt: new Date(Date.now() + 86_400_000),
        ...overrides,
      },
    });
  const board = async (cookies = ownerCookies) => (await read(app, '/staff', cookies).expect(200)).body.data;
  const rowOf = async (userId: string) => (await board()).staff.find((row: { userId: string }) => row.userId === userId);
  const dayOf = (userId: string, date = today(), cookies = ownerCookies) => read(app, `/staff/${userId}/day?date=${date}`, cookies);

  describe('who may look', () => {
    it('is only for those given the permission', async () => {
      for (const path of ['/staff', `/staff/${shop.booker.id}/day?date=${today()}`]) {
        await read(app, path, []).expect(401);
        await read(app, path, shop.bookerCookies).expect(403);
        await read(app, path, shop.staffCookies).expect(403);
        await read(app, path, ownerCookies).expect(200);
      }
    });

    it('needs nothing but that permission', async () => {
      const role = await prisma.role.create({
        data: { slug: 'round-manager', name: 'Round manager', permissions: { create: [{ permission: 'staff.locate' }] } },
      });
      const cookies = await signIn(app, await createTestUser({ roleId: role.id }));
      await read(app, '/staff', cookies).expect(200);
      await read(app, '/my-location', cookies).expect(403);
    });
  });

  describe('the board', () => {
    it('lists every active booker, also before they start', async () => {
      await prisma.user.update({ where: { id: shop.other.id }, data: { active: false } });
      const { staff, date } = await board();
      expect(date).toBe(today());
      expect(staff.map((row: { name: string }) => row.name)).toEqual(['Imran Yousaf']);
      expect(staff[0]).toMatchObject({ state: 'NOT_STARTED', last: null, startedAt: null, orders: 0, total: '0', visits: 0, visiting: null });
    });

    it('shows where somebody working is, by their latest position', async () => {
      const day = await startDay(minutesAgo(60));
      await point(day.id, minutesAgo(40), { latitude: 31.4 });
      await point(day.id, minutesAgo(1), { latitude: 31.52, mocked: true });
      await point(day.id, minutesAgo(20), { latitude: 31.45 });
      expect(await rowOf(shop.booker.id)).toMatchObject({
        state: 'WORKING',
        startedAt: day.startedAt.toISOString(),
        last: { latitude: 31.52, longitude: 74.3, accuracy: 8, battery: 71, mocked: true },
      });
    });

    it('says when a phone has gone quiet', async () => {
      const day = await startDay(minutesAgo(60));
      await point(day.id, minutesAgo(30));
      expect(await rowOf(shop.booker.id)).toMatchObject({ state: 'SILENT', last: { latitude: 31.5 } });
    });

    it('keeps the last position of a day that has ended', async () => {
      const day = await startDay(minutesAgo(1), { endedAt: new Date(), endReason: 'USER' });
      await point(day.id, minutesAgo(1));
      expect(await rowOf(shop.booker.id)).toMatchObject({ state: 'ENDED', last: { latitude: 31.5 } });
    });

    it('does not follow somebody who forgot to end yesterday', async () => {
      const day = await startDay(daysAgo(2));
      await point(day.id, daysAgo(2));
      expect(await rowOf(shop.booker.id)).toMatchObject({ state: 'NOT_STARTED', last: null });
    });

    it('takes the latest of two days', async () => {
      const first = await startDay(minutesAgo(3), { endedAt: minutesAgo(2), endReason: 'USER' });
      await point(first.id, minutesAgo(2), { latitude: 31.1 });
      const second = await startDay(minutesAgo(1));
      await point(second.id, minutesAgo(0), { latitude: 31.9 });
      expect(await rowOf(shop.booker.id)).toMatchObject({ state: 'WORKING', last: { latitude: 31.9 } });
    });

    it('adds up the day’s orders as the office’s order list does', async () => {
      await order();
      await order({ status: BookingStatus.APPROVED });
      await order({ status: BookingStatus.REJECTED });
      await order({ expiresAt: new Date(Date.now() - 1000) });
      await order({ bookedAt: daysAgo(2) });
      await order({ bookerId: shop.other.id, customerId: shop.otherCustomerId, total: '99.50', cashReceived: '0' });
      const { staff, totals } = await board();
      expect(staff.find((row: { userId: string }) => row.userId === shop.booker.id)).toMatchObject({ orders: 2, total: '3001', cashReceived: '1000' });
      expect(totals).toMatchObject({ working: 0, orders: 3, total: '3100.5', cashReceived: '1000' });
    });

    it('lists somebody who is no booker but took an order, so the list and the totals agree', async () => {
      await order({ bookerId: owner.id });
      const { staff, totals } = await board();
      expect(staff.map((row: { name: string }) => row.name)).toContain('Owner');
      expect(totals.orders).toBe(1);
    });

    it('counts visits and names the shop somebody is in now', async () => {
      const day = await startDay(minutesAgo(3));
      await point(day.id, minutesAgo(0));
      const visit = (overrides: Record<string, unknown>) =>
        prisma.customerVisit.create({
          data: { clientId: randomUUID(), userId: shop.booker.id, sessionId: day.id, customerId: shop.customerId, checkInAt: minutesAgo(2), place: 'NO_POSITION', ...overrides },
        });
      await visit({ checkOutAt: minutesAgo(1) });
      await visit({ customerId: shop.otherCustomerId, checkInAt: minutesAgo(1) });
      const row = await rowOf(shop.booker.id);
      // The office sees every customer's name, also one off the booker's round.
      expect(row).toMatchObject({ visits: 2, visiting: { customerName: 'Cantt Store' } });

      await prisma.trackingSession.update({ where: { id: day.id }, data: { endedAt: new Date(), endReason: 'USER' } });
      expect((await rowOf(shop.booker.id)).visiting).toBeNull();
    });
  });

  /** One o'clock at night in the shop: a day begun at half past ten is still going on. */
  describe('a working day that passes midnight', () => {
    afterEach(() => vi.useRealTimers());
    it('is shown with its route and the shop they are in', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${today()}T01:00:00+05:00`) });
      const day = await startDay(minutesAgo(150));
      await point(day.id, minutesAgo(140), { latitude: 31.5 });
      await point(day.id, minutesAgo(1), { latitude: 31.51 });
      await prisma.customerVisit.create({
        data: { clientId: randomUUID(), userId: shop.booker.id, sessionId: day.id, customerId: shop.customerId, checkInAt: minutesAgo(90), place: 'NO_POSITION' },
      });
      // A visit counts for the date it began on, so the list and the day agree.
      expect(await rowOf(shop.booker.id)).toMatchObject({ state: 'WORKING', visits: 0, visiting: { customerName: 'Ali General Store' } });

      const { data } = (await dayOf(shop.booker.id).expect(200)).body;
      expect(data.sessions).toMatchObject([{ startedAt: day.startedAt.toISOString() }]);
      expect(data.points).toHaveLength(2);
      const yesterday = localDateKey(new Date(Date.now() - 86_400_000), 'Asia/Karachi');
      expect((await dayOf(shop.booker.id, yesterday).expect(200)).body.data.sessions).toHaveLength(1);
    });

    it('is not today’s once it has ended', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${today()}T01:00:00+05:00`) });
      await startDay(minutesAgo(150), { endedAt: minutesAgo(70), endReason: 'USER' });
      expect((await dayOf(shop.booker.id).expect(200)).body.data.sessions).toEqual([]);
    });
  });

  describe('one person’s day', () => {
    it('gives the route, the visits and the orders with their places', async () => {
      const day = await startDay(minutesAgo(3), { endedAt: minutesAgo(0), endReason: 'USER' });
      await point(day.id, minutesAgo(3), { latitude: 31.5 });
      await point(day.id, minutesAgo(1), { latitude: 31.51 });
      await prisma.customerVisit.create({
        data: {
          clientId: randomUUID(), userId: shop.booker.id, customerId: shop.otherCustomerId, checkInAt: minutesAgo(2),
          checkInLatitude: 31.505, checkInLongitude: 74.3, checkInAccuracy: 9, place: 'AWAY', distanceMetres: 400,
        },
      });
      const placed = await order();
      await prisma.orderLocation.create({
        data: { clientRequestId: placed.clientRequestId, userId: shop.booker.id, latitude: 31.506, longitude: 74.3, accuracy: 9, recordedAt: new Date() },
      });
      await order({ customerId: null, newCustomerName: 'New Shop' });

      const { data } = (await dayOf(shop.booker.id).expect(200)).body;
      expect(data).toMatchObject({ userId: shop.booker.id, name: 'Imran Yousaf', date: today(), distanceMetres: 1111 });
      expect(data.sessions).toHaveLength(1);
      expect(data.points.map((entry: { latitude: number }) => entry.latitude)).toEqual([31.5, 31.51]);
      expect(data.visits).toMatchObject([{ customer: { name: 'Cantt Store' }, place: 'AWAY', position: { latitude: 31.505, longitude: 74.3 } }]);
      expect(data.orders).toMatchObject([
        { number: placed.number, customerName: 'Ali General Store', total: '1500.5', state: 'PENDING', position: { latitude: 31.506, longitude: 74.3 } },
        { customerName: 'New Shop', position: null },
      ]);
    });

    it('keeps to the person and the day asked for', async () => {
      const day = await startDay(minutesAgo(1));
      await point(day.id, minutesAgo(1));
      await order();
      for (const [userId, date] of [[shop.other.id, today()], [shop.booker.id, '2026-01-01']] as const) {
        const { data } = (await dayOf(userId, date).expect(200)).body;
        expect(data).toMatchObject({ distanceMetres: 0, sessions: [], points: [], visits: [], orders: [] });
      }
    });

    it('answers plainly for a person or a date that does not exist', async () => {
      await dayOf(randomUUID()).expect(404);
      await dayOf('nobody').expect(422);
      await dayOf(shop.booker.id, '2026-02-31').expect(422);
    });
  });
});
