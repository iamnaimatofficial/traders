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
import {
  createCategoryRecord,
  createCustomerTypeRecord,
  createProductRecord,
  customerCodeFixture,
} from '../helpers/master-data.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/**
 * A role that a business makes with one box ticked: book orders. Whoever holds
 * it must be able to take an order, and reach nothing else.
 */
const DAY_MS = 86_400_000;

suite('a role that only books orders', () => {
  let app: Express;
  let adminCookies: string[];
  let cookies: string[];
  let customerId: string;
  let riceId: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });

  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    adminCookies = await signIn(app, await createTestUser({ name: 'Owner', role: 'administrator' }));

    const role = (
      await request(app)
        .post('/api/roles')
        .set('Cookie', adminCookies)
        .send({ name: 'Order taker', permissions: [PERMISSIONS.ORDERS_BOOK] })
        .expect(201)
    ).body.data;
    const user = await createTestUser({ name: 'Kashif', roleId: role.id });
    const areaId = (await prisma.recoveryArea.create({ data: { name: 'Iqbal Town', routeDay: RouteDay.MONDAY } })).id;
    await prisma.userRoute.create({ data: { userId: user.id, areaId } });
    cookies = await signIn(app, user);

    const typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
    customerId = (
      await prisma.customer.create({ data: { code: customerCodeFixture(), name: 'Ali Store', typeId, areaId } })
    ).id;
    const categoryId = (await createCategoryRecord({ name: 'Grains' })).id;
    riceId = (
      await createProductRecord(categoryId, {
        name: 'Basmati Rice 5kg',
        sku: 'RICE-5KG',
        currentStock: '100',
        sellingPrice: '150',
      })
    ).id;
  });

  const get = (path: string) => request(app).get(`/api${path}`).set('Cookie', cookies);

  const book = async (): Promise<{ id: string }> =>
    (
      await request(app)
        .post('/api/bookings')
        .set('Cookie', cookies)
        .send({
          clientRequestId: randomUUID(),
          customerId,
          items: [{ productId: riceId, quantity: '2', unitPrice: '150' }],
          discount: '0',
          notes: null,
        })
        .expect(201)
    ).body.data;

  const remove = (id: string) => request(app).delete(`/api/bookings/${id}`).set('Cookie', cookies);

  it.each(['/business', '/products', '/categories', '/customers', '/recovery-areas', '/bookings'])(
    'may read %s, which the Book order screen asks for',
    async (path) => {
      await get(path).expect(200);
    },
  );

  it('reads the products without what they cost', async () => {
    const response = await get('/products').expect(200);

    expect(response.body.data).toHaveLength(1);
    expect(response.body.data[0]).not.toHaveProperty('purchasePrice');
  });

  it.each(['/invoices', '/dashboard/summary', '/payments', '/stock', '/products/stats'])(
    'is still refused %s',
    async (path) => {
      await get(path).expect(403);
    },
  );

  it('cannot change the catalogue', async () => {
    await request(app).post('/api/products').set('Cookie', cookies).send({}).expect(403);
    await request(app).patch(`/api/products/${riceId}`).set('Cookie', cookies).send({ name: 'x' }).expect(403);
  });

  describe('deleting their own order', () => {
    it('removes one the office has not decided on', async () => {
      const order = await book();

      await remove(order.id).expect(204);

      expect(await prisma.orderBooking.count()).toBe(0);
    });

    it('removes one the office rejected', async () => {
      const order = await book();
      await request(app)
        .post(`/api/bookings/${order.id}/reject`)
        .set('Cookie', adminCookies)
        .send({ reason: 'Shop closed' })
        .expect(200);

      await remove(order.id).expect(204);

      expect(await prisma.orderBooking.count()).toBe(0);
    });

    it('removes one that expired', async () => {
      const order = await book();
      await prisma.orderBooking.update({ where: { id: order.id }, data: { expiresAt: new Date(Date.now() - DAY_MS) } });

      await remove(order.id).expect(204);

      expect(await prisma.orderBooking.count()).toBe(0);
    });

    it.each(['confirm', 'draft'])('keeps one the office turned into a sale (%s)', async (mode) => {
      const order = await book();
      await request(app).post(`/api/bookings/${order.id}/approve`).set('Cookie', adminCookies).send({ mode }).expect(200);

      const response = await remove(order.id).expect(409);

      // The booker is told it is a sale now, and who to turn to if that is a problem.
      expect(response.body.error.message).toMatch(/added to a sale/i);
      expect(response.body.error.message).toMatch(/contact the admin/i);
      expect(await prisma.orderBooking.count()).toBe(1);
      expect(await prisma.invoice.count()).toBe(1);
    });
  });
});
