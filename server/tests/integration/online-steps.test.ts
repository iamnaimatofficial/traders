import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { SKIP_REASON, createTestUser, databaseAvailable, migrateTestDatabase, signIn, testApp } from '../helpers/database.js';
import { arrangeFieldShop, daysAgo } from '../helpers/field-app.js';
import type { FieldShop } from '../helpers/field-app.js';
import { createCategoryRecord, createProductRecord } from '../helpers/master-data.js';
import { createOnlineOrder } from '../helpers/online-orders.js';
import { SHOP_KEY, setShopKey, shopPost } from '../helpers/shop.js';
import { orderSecret } from '../../src/modules/shop/order-secret.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/** Where an online order has got to, pressed on by the office and read by the customer. */
suite('the steps of an online order', () => {
  let app: Express;
  let shop: FieldShop;
  let ownerCookies: string[];
  let product: { id: string; baseUnitId: string };

  beforeAll(() => {
    migrateTestDatabase();
    setShopKey(SHOP_KEY);
    app = testApp();
  });
  afterAll(() => prisma.$disconnect());
  beforeEach(async () => {
    shop = await arrangeFieldShop(app);
    ownerCookies = await signIn(app, await createTestUser({ name: 'Owner', role: 'administrator' }));
    product = await createProductRecord((await createCategoryRecord()).id, { currentStock: '50', sellingPrice: '900' });
  });

  type Overrides = Parameters<typeof createOnlineOrder>[1];
  const order = (overrides: Overrides = {}) =>
    createOnlineOrder({ productId: product.id, unitId: product.baseUnitId }, { customerId: shop.customerId, ...overrides });
  const approve = (id: string, mode = 'confirm') =>
    request(app).post(`/api/bookings/${id}/approve`).set('Cookie', ownerCookies).send({ mode }).expect(200);
  const confirmed = async (overrides: Overrides = {}) => {
    const made = await order(overrides);
    await approve(made.id);
    return made;
  };
  const press = (id: string, step: string | null, cookies = ownerCookies) =>
    request(app).post(`/api/bookings/${id}/step`).set('Cookie', cookies).send({ step });
  const stepsOf = (body: { data: { steps: { step: string }[] } }) => body.data.steps.map(({ step }) => step);
  const list = async (query: string) =>
    (await request(app).get(`/api/bookings?${query}`).set('Cookie', ownerCookies).expect(200)).body.data as { id: string; step: string | null }[];

  it('are pressed one after another, and say who pressed them and when', async () => {
    const { id } = await confirmed();
    expect((await press(id, 'PROCESSING').expect(200)).body.data.steps).toEqual([
      { step: 'PROCESSING', at: expect.any(String), byName: 'Owner' },
    ]);
    expect(stepsOf((await press(id, 'READY').expect(200)).body)).toEqual(['PROCESSING', 'READY']);
    expect((await list('source=online'))[0]).toMatchObject({ id, step: 'READY' });
  });

  it('may be skipped, and going back takes the later ones away', async () => {
    const { id } = await confirmed();
    expect(stepsOf((await press(id, 'DELIVERED').expect(200)).body)).toEqual(['DELIVERED']);
    expect(stepsOf((await press(id, 'READY').expect(200)).body)).toEqual(['READY']);
    expect(stepsOf((await press(id, null).expect(200)).body)).toEqual([]);
  });

  it('keep the time they were first reached', async () => {
    const { id } = await confirmed();
    const first = (await press(id, 'PROCESSING').expect(200)).body.data.steps[0];
    await press(id, 'READY').expect(200);
    expect((await press(id, 'PROCESSING').expect(200)).body.data.steps).toEqual([first]);
  });

  it('reach the customer at once', async () => {
    const { id, number } = await confirmed();
    await press(id, 'DISPATCHED').expect(200);
    const { body } = await shopPost(app, '/orders/read', { orders: [{ number, secret: orderSecret(id) }] }).expect(200);
    expect(body.data[0].status).toBe('dispatched');
  });

  it('do not send out an order the customer collects', async () => {
    const { id } = await confirmed({ delivery: 'COLLECT' });
    await press(id, 'DISPATCHED').expect(422);
    await press(id, 'DELIVERED').expect(200);
  });

  it('are only for a confirmed online order', async () => {
    const draft = await order();
    await approve(draft.id, 'draft');
    const booked = await confirmed({ source: 'BOOKER', delivery: null, bookerId: shop.booker.id });
    const cancelled = await confirmed();
    const { invoiceId } = await prisma.orderBooking.findUniqueOrThrow({ where: { id: cancelled.id } });
    await prisma.invoice.update({ where: { id: invoiceId! }, data: { status: 'CANCELLED' } });
    const rejected = await order({ status: 'REJECTED', closedAt: new Date() });
    const waiting = await order();
    for (const { id } of [draft, booked, cancelled, rejected, waiting]) await press(id, 'PROCESSING').expect(409);
    expect(await prisma.orderStepChange.count()).toBe(0);
  });

  it('are the office’s to press', async () => {
    const { id } = await confirmed();
    await press(id, 'PROCESSING', shop.bookerCookies).expect(403);
    await press(id, 'LOST').expect(422);
    await press('0b8ff2a4-6c0a-4d0e-9a56-0c0a3c1f6a11', 'READY').expect(404);
  });

  it('come with a list that can show the bookers’ orders or the online ones', async () => {
    const online = await order();
    const booked = await order({ source: 'BOOKER', delivery: null, bookerId: shop.booker.id });
    const ids = async (query: string) => (await list(query)).map(({ id }) => id).sort();
    expect(await ids('source=online')).toEqual([online.id]);
    expect(await ids('source=booker')).toEqual([booked.id]);
    expect(await ids('')).toEqual([online.id, booked.id].sort());
  });

  it('are out of reach once the order has run out, and nobody is told to ask a booker', async () => {
    const { id } = await order({ expiresAt: daysAgo(1) });
    const { body } = await request(app).post(`/api/bookings/${id}/approve`).set('Cookie', ownerCookies).send({ mode: 'confirm' }).expect(409);
    expect(body.error.message).toBe('This order has expired. Ask the customer to order again.');
  });
});
