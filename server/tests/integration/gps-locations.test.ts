import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { SKIP_REASON, databaseAvailable, migrateTestDatabase, testApp } from '../helpers/database.js';
import { arrangeFieldShop, minutesAgo, read, send } from '../helpers/field-app.js';
import type { FieldShop } from '../helpers/field-app.js';
import { createCategoryRecord, createProductRecord } from '../helpers/master-data.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/** Where customers are, and where orders were taken. */
suite('field locations', () => {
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

  describe('customer locations', () => {
    const HERE = { latitude: 31.5, longitude: 74.3, accuracy: 8, source: 'GPS' };
    const THERE = { ...HERE, latitude: 31.5006 };

    const save = (overrides: Record<string, unknown> = {}, cookies = shop.bookerCookies, customerId = shop.customerId) =>
      send(app, 'put', `/customers/${customerId}/location`, { ...HERE, capturedAt: minutesAgo(3), ...overrides }, cookies);
    const stored = () => prisma.customerLocation.findUnique({ where: { customerId: shop.customerId } });
    const history = () => prisma.customerLocationHistory.findMany({ where: { customerId: shop.customerId } });

    it('saves a first location', async () => {
      const capturedAt = minutesAgo(3);
      expect((await save({ capturedAt }).expect(200)).body.data).toEqual({
        customerId: shop.customerId,
        ...HERE,
        capturedAt,
        lastVerifiedAt: capturedAt,
      });
      expect(await stored()).toMatchObject({ capturedById: shop.booker.id });
      expect(await history()).toEqual([]);
    });

    it('never replaces one without being told to', async () => {
      const first = (await save().expect(200)).body.data;
      const refused = (await save(THERE).expect(409)).body.error;
      expect(refused).toMatchObject({ code: 'CONFLICT', details: { current: first } });
      expect(await stored()).toMatchObject({ latitude: 31.5 });
    });

    it('replaces it once confirmed, and keeps the old one', async () => {
      const first = (await save({ capturedAt: minutesAgo(30) }).expect(200)).body.data;
      expect((await save({ ...THERE, replaces: first.capturedAt }).expect(200)).body.data).toMatchObject({ latitude: 31.5006 });
      expect(await history()).toMatchObject([
        { latitude: 31.5, accuracy: 8, capturedAt: new Date(first.capturedAt), replacedById: shop.booker.id },
      ]);
    });

    it('refuses when it changed since they looked', async () => {
      const first = (await save({ capturedAt: minutesAgo(30) }).expect(200)).body.data;
      await save({ ...THERE, capturedAt: minutesAgo(20), replaces: first.capturedAt }).expect(200);
      await save({ ...HERE, latitude: 31.6, replaces: first.capturedAt }).expect(409);
      expect(await stored()).toMatchObject({ latitude: 31.5006 });
      expect(await history()).toHaveLength(1);
    });

    it('lets only one of two replacements at the same moment win', async () => {
      const { capturedAt } = (await save({ capturedAt: minutesAgo(30) }).expect(200)).body.data;
      const answers = await Promise.all([31.6, 31.7].map((latitude) => save({ latitude, replaces: capturedAt })));
      expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
      expect(await history()).toHaveLength(1);
    });

    it('lets only one of two first locations at the same moment win', async () => {
      const answers = await Promise.all([31.6, 31.7].map((latitude) => save({ latitude })));
      expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
    });

    it('accepts the same save arriving twice at the same moment', async () => {
      const body = { capturedAt: minutesAgo(30) };
      const atOnce = async (sent: Record<string, unknown>) =>
        (await Promise.all(Array.from({ length: 6 }, () => save(sent)))).map(({ status }) => status);
      expect(await atOnce(body)).toEqual(Array(6).fill(200));
      const replacement = { ...THERE, replaces: body.capturedAt };
      expect(await atOnce(replacement)).toEqual(Array(6).fill(200));
      expect(await history()).toHaveLength(1);
    });

    it('can still be replaced after a check-in confirmed it', async () => {
      const { capturedAt } = (await save({ capturedAt: minutesAgo(30) }).expect(200)).body.data;
      const { latitude, longitude, accuracy } = HERE;
      await send(
        app,
        'post',
        '/customer-visit/check-in',
        { clientId: randomUUID(), customerId: shop.customerId, checkInAt: minutesAgo(5), position: { latitude, longitude, accuracy } },
        shop.bookerCookies,
      ).expect(201);
      await save({ ...THERE, replaces: capturedAt }).expect(200);
    });

    it('answers a repeat with the saved location', async () => {
      const body = { capturedAt: minutesAgo(3) };
      await save(body).expect(200);
      await save(body).expect(200);
      const replacement = { ...THERE, replaces: body.capturedAt };
      await save(replacement).expect(200);
      await save(replacement).expect(200);
      expect(await history()).toHaveLength(1);
    });

    it('refuses an impossible or vague position', async () => {
      await save({ latitude: 95 }).expect(422);
      await save({ accuracy: 101 }).expect(422);
      await save({ accuracy: null }).expect(422);
      expect(await stored()).toBeNull();
    });

    it('takes a pin placed on the map, which has no accuracy', async () => {
      expect((await save({ source: 'MAP', accuracy: null }).expect(200)).body.data).toMatchObject({ source: 'MAP', accuracy: null });
    });

    it('is never captured in the future', async () => {
      const { capturedAt } = (await save({ capturedAt: minutesAgo(-60) }).expect(200)).body.data;
      expect(Date.parse(capturedAt)).toBeLessThanOrEqual(Date.now());
    });

    it('keeps to my own route', async () => {
      await save({}, shop.bookerCookies, shop.otherCustomerId).expect(404);
      await save({}, shop.staffCookies).expect(403);
      await save().expect(200);
      await save({}, shop.otherCookies, shop.otherCustomerId).expect(200);
      const { data } = (await read(app, '/customer-locations', shop.bookerCookies).expect(200)).body;
      expect(data.map((row: { customerId: string }) => row.customerId)).toEqual([shop.customerId]);
    });

    it('changes nothing else about the customer', async () => {
      const before = await prisma.customer.findUniqueOrThrow({ where: { id: shop.customerId } });
      await save().expect(200);
      expect(await prisma.customer.findUniqueOrThrow({ where: { id: shop.customerId } })).toEqual(before);
    });
  });

  describe('where an order was taken', () => {
    let clientRequestId: string;

    beforeEach(async () => {
      clientRequestId = randomUUID();
      const product = await createProductRecord((await createCategoryRecord()).id, { currentStock: '100' });
      const items = [{ productId: product.id, quantity: '2', unitPrice: '150' }];
      await request(app)
        .post('/api/bookings')
        .set('Cookie', shop.bookerCookies)
        .send({ clientRequestId, customerId: shop.customerId, items })
        .expect(201);
    });

    const attach = (overrides: Record<string, unknown> = {}, cookies = shop.bookerCookies) =>
      send(
        app,
        'post',
        '/order-location',
        { clientRequestId, latitude: 31.5, longitude: 74.3, accuracy: 9, recordedAt: minutesAgo(2), ...overrides },
        cookies,
      );
    const booking = () => prisma.orderBooking.findUniqueOrThrow({ where: { clientRequestId } });

    it('is attached to my order once', async () => {
      expect((await attach().expect(200)).body.data).toEqual({ saved: true });
      expect((await attach({ latitude: 31.6 }).expect(200)).body.data).toEqual({ saved: false });
      expect(await prisma.orderLocation.findMany()).toMatchObject([{ clientRequestId, userId: shop.booker.id, latitude: 31.5, accuracy: 9 }]);
    });

    it('is stored once when sent twice at the same moment', async () => {
      const answers = await Promise.all([attach(), attach()]);
      expect(answers.map(({ status }) => status)).toEqual([200, 200]);
      expect(await prisma.orderLocation.count()).toBe(1);
    });

    it('is refused for another booker’s order, and one that does not exist', async () => {
      await attach({}, shop.otherCookies).expect(404);
      await attach({ clientRequestId: randomUUID() }).expect(404);
      await attach().expect(200);
      await attach({}, shop.otherCookies).expect(404);
      expect(await prisma.orderLocation.count()).toBe(1);
    });

    it('still answers a repeat after the order was cleared', async () => {
      await attach().expect(200);
      await prisma.orderBooking.delete({ where: { clientRequestId } });
      expect((await attach().expect(200)).body.data).toEqual({ saved: false });
    });

    it('is refused when the position is impossible or vague', async () => {
      await attach({ latitude: 95 }).expect(422);
      await attach({ accuracy: 101 }).expect(422);
      expect(await prisma.orderLocation.count()).toBe(0);
    });

    it('does not change the order', async () => {
      const before = await booking();
      await attach().expect(200);
      expect(await booking()).toEqual(before);
    });
  });
});
