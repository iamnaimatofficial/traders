import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { SKIP_REASON, createTestUser, databaseAvailable, migrateTestDatabase, signIn, testApp } from '../helpers/database.js';
import { arrangeFieldShop } from '../helpers/field-app.js';
import type { FieldShop } from '../helpers/field-app.js';
import { createCategoryRecord, createProductRecord, createProductUnitRecord } from '../helpers/master-data.js';
import { SHOP_KEY, setShopKey, shopGet, shopPost } from '../helpers/shop.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/** An order's whole life, from the online shop's side of the door. */
suite('orders from the online shop', () => {
  let app: Express;
  let shop: FieldShop;
  let owner: string[];
  let nimko: { id: string; pcs: string; ctn: string };

  beforeAll(() => {
    migrateTestDatabase();
    setShopKey(SHOP_KEY);
    app = testApp();
  });
  afterAll(async () => {
    setShopKey(undefined);
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    shop = await arrangeFieldShop(app);
    owner = await signIn(app, await createTestUser({ name: 'Owner', role: 'administrator' }));
    const row = await createProductRecord((await createCategoryRecord()).id, { name: 'Spicy Nimko', currentStock: '200', sellingPrice: '10' });
    const { unitId } = await createProductUnitRecord(row.id, 'ctn', { conversion: '60', sellingPrice: '540' });
    await prisma.product.update({ where: { id: row.id }, data: { showOnline: true } });
    nimko = { id: row.id, pcs: row.baseUnitId, ctn: unitId };
  });

  const cartons = (quantity: number) => ({ productId: nimko.id, unitId: nimko.ctn, quantity });
  const pieces = (quantity: number) => ({ productId: nimko.id, unitId: nimko.pcs, quantity });
  const body = (overrides: Record<string, unknown> = {}) => ({
    requestId: randomUUID(),
    items: [cartons(2), pieces(3)],
    expectedTotal: '1110',
    delivery: 'DELIVER',
    name: 'Madina Store',
    phone: '0321 1234567',
    address: 'Shop 4, Main bazaar',
    notes: 'Call first',
    ...overrides,
  });
  const place = (overrides: Record<string, unknown> = {}) => shopPost(app, '/orders', body(overrides));
  const placed = async (overrides: Record<string, unknown> = {}) => (await place(overrides).expect(201)).body.data;
  const problems = (response: request.Response) => response.body.error.details.problems;
  const read = async (...orders: { number: string; secret: string }[]) =>
    (await shopPost(app, '/orders/read', { orders }).expect(200)).body.data;
  const setStock = (currentStock: string) => prisma.product.update({ where: { id: nimko.id }, data: { currentStock } });
  const minimum = (onlineMinimumOrder: string) => prisma.business.updateMany({ data: { onlineMinimumOrder } });
  const bookingOf = (number: string) => prisma.orderBooking.findUniqueOrThrow({ where: { number }, include: { items: true } });
  const office = (method: 'post' | 'patch', id: string, path: string, payload: object) =>
    request(app)[method](`/api/bookings/${id}${path}`).set('Cookie', owner).send(payload);
  const confirm = async (number: string, mode = 'confirm') => {
    const { id } = await bookingOf(number);
    await office('patch', id, '', { customerId: shop.customerId }).expect(200);
    return office('post', id, '/approve', { mode });
  };

  describe('placing one', () => {
    it('lands in Booked orders and touches nothing else', async () => {
      const { order, secret } = await placed();
      expect(order).toMatchObject({
        number: 'BK-000001', status: 'pending', delivery: 'DELIVER', name: 'Madina Store', phone: '03211234567',
        address: 'Shop 4, Main bazaar', notes: 'Call first', total: '1110', discount: '0', changedByShop: false, cancelledBy: null, reason: null,
      });
      expect(order.lines).toEqual([
        { productId: nimko.id, unitId: nimko.ctn, name: 'Spicy Nimko', unitName: 'ctn', size: '60', quantity: '2', price: '540', sum: '1080' },
        { productId: nimko.id, unitId: nimko.pcs, name: 'Spicy Nimko', unitName: 'pcs', size: '1', quantity: '3', price: '10', sum: '30' },
      ]);
      expect(secret).toBeTruthy();

      const [listed] = (await request(app).get('/api/bookings').set('Cookie', owner).expect(200)).body.data;
      expect(listed).toMatchObject({ number: 'BK-000001', source: 'ONLINE', bookerName: null, state: 'PENDING', total: '1110' });
      const row = await bookingOf(order.number);
      expect(row.expiresAt.getTime() - row.receivedAt.getTime()).toBe(7 * 86_400_000);
      expect([await prisma.invoice.count(), await prisma.stockTransaction.count(), await prisma.customerTransaction.count(), await prisma.customer.count()]).toEqual([0, 0, 0, 2]);
    });

    it('takes every price from the POS', async () => {
      const cheap = await place({ items: [{ ...cartons(2), unitPrice: '1', price: '1' }], expectedTotal: '2' }).expect(409);
      expect(problems(cheap)).toEqual([{ kind: 'price', total: '1080' }]);
      expect(await prisma.orderBooking.count()).toBe(0);
    });

    it('refuses an order below the smallest one', async () => {
      await prisma.product.update({ where: { id: nimko.id }, data: { sellingPrice: '9.99' } });
      const small = await place({ items: [pieces(100)], expectedTotal: '999' }).expect(409);
      expect(problems(small)).toEqual([{ kind: 'minimum', minimum: '1000', total: '999' }]);
      await prisma.product.update({ where: { id: nimko.id }, data: { sellingPrice: '10' } });
      await place({ items: [pieces(100)], expectedTotal: '1000' }).expect(201);
      await minimum('0');
      await place({ items: [pieces(1)], expectedTotal: '10' }).expect(201);
    });

    it('never takes more than there is, counting cartons and pieces together', async () => {
      await setStock('130');
      await prisma.product.update({ where: { id: nimko.id }, data: { minimumStock: '130' } });
      expect(problems(await place({ items: [cartons(2), pieces(11)], expectedTotal: '1190' }).expect(409))).toEqual([
        { kind: 'less', productId: nimko.id, unitId: nimko.pcs, left: 10 },
      ]);
      expect(problems(await place({ items: [cartons(3)], expectedTotal: '1620' }).expect(409))).toEqual([
        { kind: 'less', productId: nimko.id, unitId: nimko.ctn, left: 2 },
      ]);
      await place({ items: [cartons(2), pieces(10)], expectedTotal: '1180' }).expect(201);
      expect(problems(await place({ items: [pieces(100)], expectedTotal: '1000' }).expect(409))[0]).toMatchObject({ kind: 'less', left: 0 });
    });

    it('does not say how much there is while there is plenty', async () => {
      const less = { kind: 'less', productId: nimko.id };
      expect(problems(await place({ items: [pieces(9999)] }).expect(409))).toEqual([{ ...less, unitId: nimko.pcs, left: null }]);
      expect(problems(await place({ items: [cartons(4)] }).expect(409))).toEqual([{ ...less, unitId: nimko.ctn, left: null }]);
      // Low by the product's own level, the shop shows the number already.
      await prisma.product.update({ where: { id: nimko.id }, data: { minimumStock: '200' } });
      expect(problems(await place({ items: [pieces(9999)] }).expect(409))).toEqual([{ ...less, unitId: nimko.pcs, left: 200 }]);
      // Not enough for even one is what the customer needs to know, whatever the level.
      await prisma.product.update({ where: { id: nimko.id }, data: { minimumStock: '1', currentStock: '59' } });
      expect(problems(await place({ items: [cartons(1)] }).expect(409))).toEqual([{ ...less, unitId: nimko.ctn, left: 0 }]);
    });

    it('refuses what is not on sale online', async () => {
      const gone = (item: object) => [{ kind: 'gone', productId: nimko.id, unitId: nimko.ctn, ...item }];
      const nowhere = randomUUID();
      expect(problems(await place({ items: [{ ...cartons(2), productId: nowhere }] }).expect(409))).toEqual(gone({ productId: nowhere }));
      expect(problems(await place({ items: [{ ...cartons(2), unitId: nowhere }] }).expect(409))).toEqual(gone({ unitId: nowhere }));
      await prisma.product.update({ where: { id: nimko.id }, data: { showOnline: false } });
      expect(problems(await place({ items: [cartons(2)] }).expect(409))).toEqual(gone({}));
    });

    it('refuses what makes no sense', async () => {
      for (const quantity of [0, -1, 1.5, 10_000, '2']) await place({ items: [cartons(quantity as number)] }).expect(422);
      await place({ items: [] }).expect(422);
      await place({ items: [cartons(1), cartons(1)] }).expect(422);
      await place({ phone: '12345' }).expect(422);
      await place({ name: ' ' }).expect(422);
      await place({ address: '' }).expect(422);
      await place({ requestId: 'abc' }).expect(422);
      await place({ delivery: 'COLLECT', address: '' }).expect(201);
    });

    it.each(['0321 1234567', '+92 321 1234567', '923211234567', '0092-321-1234567'])('knows %s as 03211234567', async (phone) => {
      expect((await placed({ phone })).order.phone).toBe('03211234567');
    });

    it('sells the last carton once', async () => {
      await setStock('119');
      await minimum('0');
      const answers = await Promise.all(Array.from({ length: 4 }, () => place({ items: [cartons(1)], expectedTotal: '540' })));
      expect(answers.map(({ status }) => status).sort()).toEqual([201, 409, 409, 409]);
      expect(problems(answers.find(({ status }) => status === 409)!)).toEqual([{ kind: 'less', productId: nimko.id, unitId: nimko.ctn, left: 0 }]);
    });

    it('makes one order however often it is sent', async () => {
      const same = body();
      const answers = await Promise.all(Array.from({ length: 5 }, () => shopPost(app, '/orders', same)));
      expect(answers.map(({ status }) => status).sort()).toEqual([200, 200, 200, 200, 201]);
      expect(new Set(answers.map(({ body: { data } }) => `${data.order.number} ${data.secret}`)).size).toBe(1);
      // Even once the shelf is empty: the order was already taken.
      await setStock('0');
      await shopPost(app, '/orders', same).expect(200);
      expect(await prisma.orderBooking.count()).toBe(1);
    });

    it('takes details put right when it is sent again, until the office starts on it', async () => {
      const first = body();
      const { order } = (await shopPost(app, '/orders', first).expect(201)).body.data;
      const again = { ...first, address: 'Shop 9, New bazaar', phone: '0300 7654321', notes: '' };
      expect((await shopPost(app, '/orders', again).expect(200)).body.data.order).toMatchObject({ number: order.number, address: 'Shop 9, New bazaar', phone: '03007654321', notes: null, changedByShop: false });
      expect(await bookingOf(order.number)).toMatchObject({ newCustomerAddress: 'Shop 9, New bazaar', newCustomerPhone: '03007654321' });
      expect((await shopPost(app, '/orders', { ...again, delivery: 'COLLECT', address: '' }).expect(200)).body.data.order).toMatchObject({ delivery: 'COLLECT', address: null });
      expect((await confirm(order.number)).status).toBe(200);
      expect((await shopPost(app, '/orders', first).expect(200)).body.data.order).toMatchObject({ delivery: 'COLLECT', status: 'confirmed' });
    });

    it('does not answer with an order that came from somewhere else', async () => {
      const { order } = await placed();
      const requestId = randomUUID();
      await prisma.orderBooking.update({ where: { number: order.number }, data: { source: 'BOOKER', bookerId: shop.booker.id, clientRequestId: requestId } });
      const answer = await place({ requestId }).expect(409);
      expect(JSON.stringify(answer.body)).not.toContain('BK-');
    });

    it.each(['bookings', 'invoices'])('does not get stuck beside the %s being written for the same products', async (path) => {
      await minimum('0');
      const theirs = {
        customerId: shop.customerId,
        items: [{ productId: nimko.id, unitId: nimko.pcs, quantity: '1', unitPrice: '10' }],
        discount: '0',
        ...(path === 'invoices' ? { paidAmount: '0' } : { notes: null }),
      };
      const cookies = path === 'invoices' ? owner : shop.bookerCookies;
      const answers = await Promise.all(
        Array.from({ length: 6 }, () => [
          place({ items: [pieces(1)], expectedTotal: '10' }),
          request(app).post(`/api/${path}`).set('Cookie', cookies).send({ ...theirs, clientRequestId: randomUUID() }),
        ]).flat(),
      );
      expect(answers.map(({ status }) => status)).toEqual(answers.map(() => 201));
    });
  });

  it('checks a cart without taking anything', async () => {
    const check = async (items: object[]) => (await shopPost(app, '/cart/check', { items }).expect(200)).body.data;
    expect(await check([cartons(2)])).toEqual({ problems: [], total: '1080' });
    expect(await check([cartons(1)])).toEqual({ problems: [{ kind: 'minimum', minimum: '1000', total: '540' }], total: '540' });
    expect(await check([cartons(4)])).toEqual({ problems: [{ kind: 'less', productId: nimko.id, unitId: nimko.ctn, left: null }], total: '2160' });
    expect(await prisma.orderBooking.count()).toBe(0);
  });

  describe('following one', () => {
    it('is opened by its own secret only', async () => {
      await setStock('1000');
      const mine = await placed();
      const theirs = await placed();
      const key = (number: string, secret: string) => ({ number, secret });
      expect((await read(key(mine.order.number, mine.secret))).map((row: { number: string }) => row.number)).toEqual([mine.order.number]);
      expect(await read(key(mine.order.number, theirs.secret), key(mine.order.number, ''), key('BK-999999', mine.secret))).toEqual([]);
      await prisma.orderBooking.update({ where: { number: mine.order.number }, data: { source: 'BOOKER', bookerId: shop.booker.id } });
      expect(await read(key(mine.order.number, mine.secret))).toEqual([]);
    });

    it('is found by its number and phone', async () => {
      const { order, secret } = await placed();
      const find = (number: string, phone: string) => shopPost(app, '/orders/find', { number, phone });
      expect((await find(' bk-000001 ', '+92 321 1234567').expect(200)).body.data).toEqual({ order, secret });
      const wrongPhone = await find('BK-000001', '0321 7654321').expect(404);
      const unknown = await find('BK-000077', '0321 1234567').expect(404);
      expect(unknown.body.error).toEqual(wrongPhone.body.error);
    });

    it('goes from the office to the customer, and shows what was really sold', async () => {
      const { order, secret } = await placed();
      await confirm(order.number, 'draft').then((response) => expect(response.status).toBe(200));
      const seen = async () => (await read({ number: order.number, secret }))[0];
      expect(await seen()).toMatchObject({ status: 'pending', total: '1110' });

      const { invoiceId } = await bookingOf(order.number);
      await prisma.invoice.update({ where: { id: invoiceId! }, data: { status: 'POSTED', total: '1100', discount: '10' } });
      const now = await seen();
      expect(now).toMatchObject({ status: 'confirmed', total: '1100', discount: '10', changedByShop: true, name: 'Madina Store' });
      expect(now.lines.map((line: { unitId: string }) => line.unitId)).toEqual([nimko.ctn, nimko.pcs]);
      expect(JSON.stringify(now)).not.toContain('Ali General Store');
    });

    it('tells the customer why it was turned down', async () => {
      const { order, secret } = await placed();
      await office('post', (await bookingOf(order.number)).id, '/reject', { reason: 'We do not deliver there' }).expect(200);
      expect((await read({ number: order.number, secret }))[0]).toMatchObject({ status: 'cancelled', cancelledBy: 'shop', reason: 'We do not deliver there' });
    });
  });

  describe('cancelling one', () => {
    const cancel = (number: string, secret: string) => shopPost(app, '/orders/cancel', { number, secret });

    it('works while it waits, and gives its stock back', async () => {
      await setStock('120');
      const { order, secret } = await placed({ items: [cartons(2)], expectedTotal: '1080' });
      await place({ items: [cartons(2)], expectedTotal: '1080' }).expect(409);
      expect((await cancel(order.number, secret).expect(200)).body.data).toMatchObject({ status: 'cancelled', cancelledBy: 'customer' });
      await cancel(order.number, secret).expect(200);
      await place({ items: [cartons(2)], expectedTotal: '1080' }).expect(201);
    });

    it('needs the secret', async () => {
      const { order } = await placed();
      await cancel(order.number, 'x').expect(404);
      expect((await bookingOf(order.number)).status).toBe('PENDING');
    });

    it('is too late once the shop has started', async () => {
      await setStock('1000');
      for (const mode of ['draft', 'confirm']) {
        const { order, secret } = await placed();
        await confirm(order.number, mode).then((response) => expect(response.status).toBe(200));
        const { body: answer } = await cancel(order.number, secret).expect(409);
        expect(answer.error.message).toBe('The shop has already started on this order. Call the shop to cancel it.');
      }
    });

    it('and confirming at the same moment leaves one of the two', async () => {
      const { order, secret } = await placed();
      const { id } = await bookingOf(order.number);
      await office('patch', id, '', { customerId: shop.customerId }).expect(200);
      const answers = await Promise.all([cancel(order.number, secret), office('post', id, '/approve', { mode: 'confirm' })]);
      expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
      expect(await prisma.invoice.count()).toBe(answers[1].status === 200 ? 1 : 0);
    });
  });

  it('shows the order’s stock as taken in the shop', async () => {
    await setStock('125');
    await placed({ items: [cartons(2)], expectedTotal: '1080' });
    expect((await shopGet(app, '/catalogue').expect(200)).body.data.products[0].stock).toEqual({ state: 'low', left: '5' });
  });
});
