import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, expect, it, describe } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { purgeOldBookings } from '../../src/modules/bookings/booking.service.js';
import { SKIP_REASON, createTestUser, databaseAvailable, migrateTestDatabase, signIn, testApp } from '../helpers/database.js';
import { arrangeFieldShop, daysAgo, read } from '../helpers/field-app.js';
import type { FieldShop } from '../helpers/field-app.js';
import { createCategoryRecord, createProductRecord } from '../helpers/master-data.js';
import { createOnlineOrder } from '../helpers/online-orders.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

const DAY_MS = 86_400_000;

/** An online order beside the bookers' own: seen by the office, and in nobody's way. */
suite('orders without a booker', () => {
  let app: Express;
  let shop: FieldShop;
  let ownerCookies: string[];
  let product: { id: string; baseUnitId: string };

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });
  afterAll(() => prisma.$disconnect());
  beforeEach(async () => {
    shop = await arrangeFieldShop(app);
    ownerCookies = await signIn(app, await createTestUser({ name: 'Owner', role: 'administrator' }));
    product = await createProductRecord((await createCategoryRecord()).id, { currentStock: '50', sellingPrice: '900' });
  });

  const online = (overrides: Parameters<typeof createOnlineOrder>[1] = {}) =>
    createOnlineOrder({ productId: product.id, unitId: product.baseUnitId }, overrides);
  const booked = (overrides: Parameters<typeof createOnlineOrder>[1] = {}) =>
    online({ source: 'BOOKER', delivery: null, bookerId: shop.booker.id, customerId: shop.customerId, newCustomerName: null, ...overrides });
  const get = (path: string, cookies = ownerCookies) => request(app).get(`/api/bookings${path}`).set('Cookie', cookies);
  const change = (id: string, body: object) => request(app).patch(`/api/bookings/${id}`).set('Cookie', ownerCookies).send(body);

  it('is left out of the staff map', async () => {
    await booked({ total: '500' });
    await online();
    const { body } = await read(app, '/staff', ownerCookies).expect(200);
    expect(body.data.totals).toMatchObject({ orders: 1, total: '500' });
  });

  it('is listed for the office with no booker, and keeps what the customer typed', async () => {
    const { id } = await online();
    const row = (await get('').expect(200)).body.data[0];
    expect(row).toMatchObject({ source: 'ONLINE', bookerId: null, bookerName: null, customerName: 'Madina Store' });
    const typed = { name: 'Madina Store', phone: '03001234567', address: 'Shop 4, Main bazaar', delivery: 'DELIVER', cancelledByCustomer: false };
    expect(row.online).toEqual(typed);

    const matched = (await change(id, { customerId: shop.customerId }).expect(200)).body.data;
    expect(matched).toMatchObject({ customerName: 'Ali General Store', newCustomer: null, online: typed });
  });

  it('says a booker’s order is a booker’s', async () => {
    await booked();
    expect((await get('').expect(200)).body.data[0]).toMatchObject({ source: 'BOOKER', bookerName: 'Imran Yousaf', online: null });
  });

  it('is never shown to a booker', async () => {
    const { id } = await online();
    expect((await get('', shop.bookerCookies).expect(200)).body.data).toEqual([]);
    await get(`/${id}`, shop.bookerCookies).expect(404);
  });

  it('is kept for a year after it is closed, a booker’s for 30 days', async () => {
    const closed = (days: number) => ({ status: 'REJECTED' as const, closedAt: daysAgo(days) });
    await booked(closed(31));
    await online(closed(366));
    await online({ expiresAt: daysAgo(366) });
    const kept = [await online(closed(31)), await online({ expiresAt: daysAgo(31) }), await booked(closed(29))];
    expect(await purgeOldBookings()).toBe(3);
    expect((await prisma.orderBooking.findMany()).map(({ id }) => id).sort()).toEqual(kept.map(({ id }) => id).sort());
  });

  it('becomes a sale credited to nobody, and waits 7 days again when its draft is thrown away', async () => {
    const life = async (id: string) => {
      const { body } = await request(app).post(`/api/bookings/${id}/approve`).set('Cookie', ownerCookies).send({ mode: 'draft' }).expect(200);
      await request(app).delete(`/api/invoices/${body.data.invoiceId}`).set('Cookie', ownerCookies).expect(204);
      const row = await prisma.orderBooking.findUniqueOrThrow({ where: { id } });
      expect(row.status).toBe('PENDING');
      return Number(((row.expiresAt.getTime() - Date.now()) / DAY_MS).toFixed(0));
    };
    expect(await life((await online({ customerId: shop.customerId })).id)).toBe(7);
    expect(await life((await booked({ creditedBookerId: shop.booker.id })).id)).toBe(3);
  });

  it('cannot be deleted, so the customer is not left without a word', async () => {
    const { id } = await online();
    const { body } = await request(app).delete(`/api/bookings/${id}`).set('Cookie', ownerCookies).expect(409);
    expect(body.error.message).toBe('Reject this order instead, so the customer can see it.');
    await request(app).delete(`/api/bookings/${(await booked()).id}`).set('Cookie', ownerCookies).expect(204);
  });

  it('remembers that the office changed what is in it', async () => {
    const { id } = await online();
    const edited = async () => (await prisma.orderBooking.findUniqueOrThrow({ where: { id } })).shopEditedAt;
    await change(id, { customerId: shop.customerId }).expect(200);
    await change(id, { items: [{ productId: product.id, unitId: product.baseUnitId, quantity: '1', unitPrice: '900' }] }).expect(200);
    expect(await edited()).toBeNull();
    await change(id, { items: [{ productId: product.id, unitId: product.baseUnitId, quantity: '2', unitPrice: '900' }] }).expect(200);
    expect(await edited()).not.toBeNull();

    const own = await booked();
    await change(own.id, { discount: '10' }).expect(200);
    expect((await prisma.orderBooking.findUniqueOrThrow({ where: { id: own.id } })).shopEditedAt).toBeNull();
  });
});
