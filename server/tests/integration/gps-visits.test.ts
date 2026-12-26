import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { SKIP_REASON, databaseAvailable, migrateTestDatabase, testApp } from '../helpers/database.js';
import { arrangeFieldShop, daysAgo, minutesAgo, read, send } from '../helpers/field-app.js';
import type { FieldShop } from '../helpers/field-app.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/** Calls on customers. Only a person checking in makes a visit. */
suite('field visits', () => {
  let app: Express;
  let shop: FieldShop;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });
  afterAll(() => prisma.$disconnect());
  beforeEach(async () => {
    shop = await arrangeFieldShop(app);
  });

  const AT_SHOP = { latitude: 31.5, longitude: 74.3, accuracy: 10 };
  /** About 1.1 km north. */
  const AWAY = { ...AT_SHOP, latitude: 31.51 };

  const saveShopLocation = () =>
    prisma.customerLocation.create({
      data: {
        customerId: shop.customerId,
        latitude: 31.5,
        longitude: 74.3,
        accuracy: 6,
        source: 'GPS',
        capturedAt: daysAgo(10),
        capturedById: shop.booker.id,
        lastVerifiedAt: daysAgo(10),
      },
    });
  const checkIn = (overrides: Record<string, unknown> = {}, cookies = shop.bookerCookies) =>
    send(
      app,
      'post',
      '/customer-visit/check-in',
      { clientId: randomUUID(), customerId: shop.customerId, checkInAt: minutesAgo(10), position: AT_SHOP, ...overrides },
      cookies,
    );
  const checkOut = (clientId: string, overrides: Record<string, unknown> = {}, cookies = shop.bookerCookies) =>
    send(app, 'post', '/customer-visit/check-out', { clientId, checkOutAt: minutesAgo(1), position: AT_SHOP, ...overrides }, cookies);
  const visited = async (overrides: Record<string, unknown> = {}) => (await checkIn(overrides).expect(201)).body.data;
  const lastVerified = async () =>
    (await prisma.customerLocation.findUniqueOrThrow({ where: { customerId: shop.customerId } })).lastVerifiedAt;

  it('compares the check-in with the saved location', async () => {
    await saveShopLocation();
    expect(await visited()).toMatchObject({
      customer: { id: shop.customerId, name: 'Ali General Store' },
      place: 'AT_SHOP',
      distanceMetres: 0,
      checkOutAt: null,
      orderRequestIds: [],
    });
    expect(await visited({ position: AWAY })).toMatchObject({ place: 'AWAY', distanceMetres: 1111 });
  });

  it('says when there is nothing to compare', async () => {
    expect(await visited()).toMatchObject({ place: 'NO_SAVED_LOCATION', distanceMetres: null });
    await saveShopLocation();
    expect(await visited({ position: null })).toMatchObject({ place: 'NO_POSITION', distanceMetres: null });
    expect(await visited({ position: { ...AT_SHOP, latitude: 95 } })).toMatchObject({ place: 'NO_POSITION' });
  });

  it('does not call a vague position “at the shop”', async () => {
    await saveShopLocation();
    expect(await visited({ position: { ...AWAY, accuracy: 3000 } })).toMatchObject({ place: 'NO_POSITION' });
  });

  it('renews the saved location only when at the shop with a good position', async () => {
    const before = (await saveShopLocation()).lastVerifiedAt;
    await visited({ position: AWAY });
    await visited({ position: { ...AT_SHOP, accuracy: 60 } });
    expect(await lastVerified()).toEqual(before);

    const checkInAt = minutesAgo(8);
    await visited({ checkInAt });
    expect(await lastVerified()).toEqual(new Date(checkInAt));
    // A visit that arrives late does not turn the clock back.
    await visited({ checkInAt: minutesAgo(50) });
    expect(await lastVerified()).toEqual(new Date(checkInAt));
  });

  it('checks in once, however often it is sent', async () => {
    const clientId = randomUUID();
    const first = (await checkIn({ clientId }).expect(201)).body.data;
    expect((await checkIn({ clientId }).expect(200)).body.data.id).toBe(first.id);
    const twice = randomUUID();
    const answers = await Promise.all([checkIn({ clientId: twice }), checkIn({ clientId: twice })]);
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 201]);
    expect(await prisma.customerVisit.count()).toBe(2);
  });

  it('belongs to the working day it was made in', async () => {
    const sessionClientId = randomUUID();
    await send(app, 'post', '/session/start', { clientId: sessionClientId, startedAt: minutesAgo(30) }, shop.bookerCookies).expect(201);
    const { id } = await visited({ sessionClientId });
    const visit = await prisma.customerVisit.findUniqueOrThrow({ where: { id }, include: { session: true } });
    expect(visit.session?.clientId).toBe(sessionClientId);
    expect(visit.userId).toBe(shop.booker.id);
  });

  it('needs an order or a reason to check out, and not both', async () => {
    const { clientId } = await visited();
    await checkOut(clientId).expect(422);
    await checkOut(clientId, { orderRequestIds: [randomUUID()], noOrderReason: 'SHOP_CLOSED' }).expect(422);
    await checkOut(clientId, { noOrderReason: 'OTHER' }).expect(422);
    await checkOut(clientId, { noOrderReason: 'BORED' }).expect(422);
    expect((await checkOut(clientId, { noOrderReason: 'OTHER', noOrderNote: 'Family event' }).expect(200)).body.data).toMatchObject({
      noOrderReason: 'OTHER',
      noOrderNote: 'Family event',
    });
  });

  it('accepts orders the server has not seen yet', async () => {
    const { clientId } = await visited();
    const orderRequestIds = [randomUUID(), randomUUID()];
    expect((await checkOut(clientId, { orderRequestIds }).expect(200)).body.data).toMatchObject({ orderRequestIds, noOrderReason: null });
  });

  it('checks out once', async () => {
    const { clientId } = await visited();
    const first = (await checkOut(clientId, { noOrderReason: 'OWNER_ABSENT', checkOutAt: minutesAgo(4) }).expect(200)).body.data;
    const again = (await checkOut(clientId, { noOrderReason: 'SHOP_CLOSED', checkOutAt: minutesAgo(1) }).expect(200)).body.data;
    expect(again).toEqual(first);
  });

  it('never happens in the future, or ends before it began', async () => {
    const early = await visited({ checkInAt: minutesAgo(-30) });
    expect(Date.parse(early.checkInAt)).toBeLessThanOrEqual(Date.now());
    const { clientId, checkInAt } = await visited();
    const done = (await checkOut(clientId, { noOrderReason: 'SHOP_CLOSED', checkOutAt: minutesAgo(40) }).expect(200)).body.data;
    expect(done.checkOutAt).toBe(checkInAt);
  });

  it('keeps a visit to a customer no longer on my route, and says nothing about them', async () => {
    await prisma.customerLocation.create({
      data: {
        customerId: shop.otherCustomerId,
        latitude: 31.5,
        longitude: 74.3,
        source: 'MAP',
        capturedAt: daysAgo(10),
        capturedById: shop.other.id,
        lastVerifiedAt: daysAgo(10),
      },
    });
    const clientId = randomUUID();
    const visit = (await checkIn({ clientId, customerId: shop.otherCustomerId }).expect(201)).body.data;
    expect(visit).toMatchObject({
      customer: { id: shop.otherCustomerId, name: null },
      place: 'NOT_ON_ROUTE',
      distanceMetres: null,
    });
    const location = await prisma.customerLocation.findUniqueOrThrow({ where: { customerId: shop.otherCustomerId } });
    expect(location.lastVerifiedAt).toEqual(location.capturedAt);

    expect((await checkOut(clientId, { noOrderReason: 'SHOP_CLOSED' }).expect(200)).body.data.customer.name).toBeNull();
    const today = new Date(Date.now() - 10 * 60_000 + 5 * 3_600_000).toISOString().slice(0, 10);
    const { visits } = (await read(app, `/my-history?date=${today}`, shop.bookerCookies).expect(200)).body.data;
    expect(visits).toMatchObject([{ clientId, customer: { name: null } }]);
  });

  it('keeps to customers that exist, and my own visits', async () => {
    await checkIn({ customerId: randomUUID() }).expect(404);
    const { clientId } = await visited();
    await checkOut(clientId, { noOrderReason: 'SHOP_CLOSED' }, shop.otherCookies).expect(404);
    await checkIn({ clientId, customerId: shop.otherCustomerId }, shop.otherCookies).expect(409);
  });

  it('still closes a visit when the customer has left my route', async () => {
    const { clientId } = await visited();
    await prisma.customer.update({ where: { id: shop.customerId }, data: { areaId: null } });
    await checkOut(clientId, { noOrderReason: 'SHOP_CLOSED' }).expect(200);
  });

  it('never makes a visit from passing by', async () => {
    await saveShopLocation();
    const clientId = randomUUID();
    await send(app, 'post', '/session/start', { clientId, startedAt: minutesAgo(30) }, shop.bookerCookies).expect(201);
    const points = [9, 8, 7].map((minutes) => ({ id: randomUUID(), ...AT_SHOP, recordedAt: minutesAgo(minutes) }));
    await send(app, 'post', '/location/batch', { sessionClientId: clientId, points }, shop.bookerCookies).expect(200);
    expect(await prisma.customerVisit.count()).toBe(0);
  });

  it('lists my visits in the day’s history, open ones included', async () => {
    const day = daysAgo(3).toISOString().slice(0, 10);
    const done = await visited({ checkInAt: `${day}T06:00:00.000Z` });
    await checkOut(done.clientId, { noOrderReason: 'ENOUGH_STOCK', checkOutAt: `${day}T06:12:00.000Z` }).expect(200);
    const open = await visited({ checkInAt: `${day}T07:00:00.000Z` });

    const { visits } = (await read(app, `/my-history?date=${day}`, shop.bookerCookies).expect(200)).body.data;
    expect(visits).toMatchObject([
      { id: done.id, checkOutAt: `${day}T06:12:00.000Z`, noOrderReason: 'ENOUGH_STOCK' },
      { id: open.id, checkOutAt: null },
    ]);
    expect((await read(app, `/my-history?date=${day}`, shop.otherCookies).expect(200)).body.data.visits).toEqual([]);
  });
});
