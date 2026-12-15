import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import { RouteDay } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { purgeOldBookings } from '../../src/modules/bookings/booking.service.js';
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
 * Order bookings: a booker's temporary order, and what the office does with it.
 *
 * The rule that matters most is the first one: until somebody approves it, a
 * booking is not a sale, and nothing that counts sales may see it.
 */
const DAY_MS = 86_400_000;

suite('order bookings', () => {
  let app: Express;
  let admin: SeededUser;
  let adminCookies: string[];
  let staffCookies: string[];
  let booker: SeededUser;
  let bookerCookies: string[];
  let typeId: string;
  let areaId: string;
  let otherAreaId: string;
  let customerId: string;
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
    admin = await createTestUser({ name: 'Owner', role: 'administrator' });
    adminCookies = await signIn(app, admin);
    staffCookies = await signIn(app, await createTestUser({ name: 'Cashier', role: 'staff' }));
    booker = await createTestUser({ name: 'Imran Yousaf', role: 'order-booker' });

    typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
    areaId = (await prisma.recoveryArea.create({ data: { name: 'Iqbal Town', routeDay: RouteDay.MONDAY } })).id;
    otherAreaId = (await prisma.recoveryArea.create({ data: { name: 'Cantt', routeDay: RouteDay.FRIDAY } })).id;
    await prisma.userRoute.create({ data: { userId: booker.id, areaId } });
    bookerCookies = await signIn(app, booker);

    customerId = (
      await prisma.customer.create({
        data: { code: customerCodeFixture(), name: 'Ali General Store', typeId, areaId },
      })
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
    cartonUnitId = (await createProductUnitRecord(riceId, 'carton', { conversion: '12', sellingPrice: '1700' })).unitId;
  });

  // ---- arrangement -------------------------------------------------------

  const line = (overrides: Record<string, unknown> = {}) => ({
    productId: riceId,
    quantity: '2',
    unitPrice: '150',
    ...overrides,
  });

  const payload = (overrides: Record<string, unknown> = {}) => ({
    clientRequestId: randomUUID(),
    customerId,
    items: [line()],
    discount: '0',
    notes: null,
    ...overrides,
  });

  const book = (overrides: Record<string, unknown> = {}, cookies = bookerCookies) =>
    request(app).post('/api/bookings').set('Cookie', cookies).send(payload(overrides));

  const booked = async (overrides: Record<string, unknown> = {}) => (await book(overrides).expect(201)).body.data;

  const approve = (id: string, body: Record<string, unknown> = { mode: 'confirm' }, cookies = adminCookies) =>
    request(app).post(`/api/bookings/${id}/approve`).set('Cookie', cookies).send(body);

  const stockOfRice = async () =>
    (await prisma.product.findUniqueOrThrow({ where: { id: riceId } })).currentStock.toString();

  const view = async (id: string, cookies = adminCookies) =>
    (await request(app).get(`/api/bookings/${id}`).set('Cookie', cookies).expect(200)).body.data;

  const anotherBooker = async () => {
    const other = await createTestUser({ name: 'Bilal', role: 'order-booker' });
    await prisma.userRoute.create({ data: { userId: other.id, areaId: otherAreaId } });
    return { user: other, cookies: await signIn(app, other) };
  };

  const age = (id: string, days: number) =>
    prisma.orderBooking.update({
      where: { id },
      data: {
        receivedAt: new Date(Date.now() - days * DAY_MS),
        expiresAt: new Date(Date.now() - (days - 3) * DAY_MS),
      },
    });

  // ---- booking -----------------------------------------------------------

  describe('booking an order', () => {
    it('creates a booking without touching stock, ledger or invoice numbers', async () => {
      const data = await booked({ items: [line(), line({ unitId: cartonUnitId, quantity: '1', unitPrice: '1700' })] });

      expect(data.number).toBe('BK-000001');
      expect(data.state).toBe('PENDING');
      expect(data.total).toBe('2000');
      expect(data.bookerName).toBe('Imran Yousaf');
      expect(data.items).toHaveLength(2);
      expect(data.items[1]).toMatchObject({ unitName: 'carton', conversion: '12', listPrice: '1700' });
      expect(new Date(data.expiresAt).getTime() - new Date(data.receivedAt).getTime()).toBe(3 * DAY_MS);

      expect(await stockOfRice()).toBe('100');
      expect(await prisma.stockTransaction.count()).toBe(0);
      expect(await prisma.customerTransaction.count()).toBe(0);
      expect(await prisma.invoice.count()).toBe(0);
      expect((await prisma.business.findFirstOrThrow()).nextInvoiceNumber).toBe(1);
    });

    it('takes a new customer instead of an existing one', async () => {
      const data = await booked({
        customerId: undefined,
        newCustomer: { name: 'Bismillah Store', phone: '03001112233', address: 'Main bazaar', areaId },
      });

      expect(data.customerId).toBeNull();
      expect(data.customerName).toBe('Bismillah Store');
      expect(data.newCustomer).toMatchObject({ phone: '03001112233', areaName: 'Iqbal Town' });
      expect(await prisma.customer.count()).toBe(1);
    });

    it('replays a repeated clientRequestId', async () => {
      const clientRequestId = randomUUID();
      const first = await book({ clientRequestId }).expect(201);
      const second = await book({ clientRequestId }).expect(200);

      expect(second.body.data.id).toBe(first.body.data.id);
      expect(await prisma.orderBooking.count()).toBe(1);
    });

    it('makes one booking when the same order arrives twice at once', async () => {
      const clientRequestId = randomUUID();
      const answers = await Promise.all([book({ clientRequestId }), book({ clientRequestId })]);

      expect(answers.map((answer) => answer.status).sort()).toEqual([200, 201]);
      expect(await prisma.orderBooking.count()).toBe(1);
    });

    it('refuses empty, zero quantity, duplicate line, foreign unit and customer outside routes', async () => {
      await book({ items: [] }).expect(422);
      await book({ items: [line({ quantity: '0' })] }).expect(422);
      await book({ items: [line(), line()] }).expect(422);
      await book({ items: [line({ unitId: randomUUID() })] }).expect(422);
      await book({ customerId: undefined }).expect(422);
      await book({ newCustomer: { name: 'Both', areaId } }).expect(422);
      await book({ customerId: undefined, newCustomer: { name: 'No Area' } }).expect(422);

      const outsider = await prisma.customer.create({
        data: { code: customerCodeFixture(), name: 'Cantt Store', typeId, areaId: otherAreaId },
      });
      await book({ customerId: outsider.id }).expect(422);
      await book({ items: [line({ discountValue: '999' })] }).expect(422);

      expect(await prisma.orderBooking.count()).toBe(0);
    });

    it('accepts an inactive product and flags it for the office', async () => {
      await prisma.product.update({ where: { id: riceId }, data: { active: false } });
      const data = await booked();
      expect((await view(data.id)).items[0].productActive).toBe(false);
    });

    it('is closed to people who cannot book orders', async () => {
      await book({}, staffCookies).expect(403);
    });

    it('keeps each booker to their own', async () => {
      const mine = await booked();
      const other = await anotherBooker();

      await request(app).get(`/api/bookings/${mine.id}`).set('Cookie', other.cookies).expect(404);
      await request(app).delete(`/api/bookings/${mine.id}`).set('Cookie', other.cookies).expect(404);
      const list = await request(app).get('/api/bookings').set('Cookie', other.cookies).expect(200);
      expect(list.body.data).toEqual([]);
      const office = await request(app).get('/api/bookings').set('Cookie', adminCookies).expect(200);
      expect(office.body.data).toHaveLength(1);
    });

    it('does not let a booker review', async () => {
      const mine = await booked();

      await approve(mine.id, { mode: 'confirm' }, bookerCookies).expect(403);
      await request(app).get('/api/bookings/pending-count').set('Cookie', bookerCookies).expect(403);
      await request(app).patch(`/api/bookings/${mine.id}`).set('Cookie', bookerCookies).send({ notes: 'x' }).expect(403);
    });

    it('lets a booker delete a waiting order but not a sale', async () => {
      const waiting = await booked();
      await request(app).delete(`/api/bookings/${waiting.id}`).set('Cookie', bookerCookies).expect(204);

      const done = await booked();
      await approve(done.id).expect(200);
      await request(app).delete(`/api/bookings/${done.id}`).set('Cookie', bookerCookies).expect(409);
      expect(await prisma.orderBooking.count()).toBe(1);
    });

    it('lets the office delete a booker’s order that is not a sale', async () => {
      const waiting = await booked();
      await request(app).delete(`/api/bookings/${waiting.id}`).set('Cookie', staffCookies).expect(204);

      const rejected = await booked();
      await request(app)
        .post(`/api/bookings/${rejected.id}/reject`)
        .set('Cookie', adminCookies)
        .send({ reason: 'Shop closed' })
        .expect(200);
      await request(app).delete(`/api/bookings/${rejected.id}`).set('Cookie', adminCookies).expect(204);

      const done = await booked();
      await approve(done.id).expect(200);
      await request(app).delete(`/api/bookings/${done.id}`).set('Cookie', adminCookies).expect(409);
      expect(await prisma.orderBooking.count()).toBe(1);
      expect(await prisma.invoice.count()).toBe(1);
    });
  });

  // ---- reviewing ---------------------------------------------------------

  describe('reviewing', () => {
    it('counts and lists what is waiting', async () => {
      await booked();
      const rejected = await booked();
      await request(app)
        .post(`/api/bookings/${rejected.id}/reject`)
        .set('Cookie', staffCookies)
        .send({ reason: 'Shop closed' })
        .expect(200);

      const count = await request(app).get('/api/bookings/pending-count').set('Cookie', staffCookies).expect(200);
      expect(count.body.data).toEqual({ count: 1 });
      const waiting = await request(app).get('/api/bookings?status=waiting').set('Cookie', staffCookies).expect(200);
      expect(waiting.body.data).toHaveLength(1);
    });

    it('saves changes to a waiting booking and recomputes its total', async () => {
      const data = await booked();

      const response = await request(app)
        .patch(`/api/bookings/${data.id}`)
        .set('Cookie', staffCookies)
        .send({ items: [line({ quantity: '3', unitPrice: '140' })], discount: '20', notes: 'Deliver Monday' })
        .expect(200);

      expect(response.body.data).toMatchObject({ total: '400', discount: '20', notes: 'Deliver Monday' });
      expect(response.body.data.items).toHaveLength(1);
      expect(await stockOfRice()).toBe('100');
    });

    it('will not write over, or approve, a version the reviewer has not seen', async () => {
      const first = await booked();
      const patch = (body: Record<string, unknown>) =>
        request(app).patch(`/api/bookings/${first.id}`).set('Cookie', staffCookies).send(body);
      const second = (await patch({ items: [line({ quantity: '5' })], expectedUpdatedAt: first.updatedAt }).expect(200))
        .body.data;

      await patch({ notes: 'late', expectedUpdatedAt: first.updatedAt }).expect(409);
      await approve(first.id, { mode: 'confirm', expectedUpdatedAt: first.updatedAt }).expect(409);
      await patch({ expectedUpdatedAt: second.updatedAt }).expect(422);
      expect(await prisma.invoice.count()).toBe(0);
      await approve(first.id, { mode: 'confirm', expectedUpdatedAt: second.updatedAt }).expect(200);
    });

    it('requires a registered customer before approval', async () => {
      const data = await booked({ customerId: undefined, newCustomer: { name: 'Bismillah Store', areaId } });

      await approve(data.id).expect(422);
      await approve(data.id, { mode: 'draft' }).expect(422);

      await request(app).patch(`/api/bookings/${data.id}`).set('Cookie', adminCookies).send({ customerId }).expect(200);
      await approve(data.id).expect(200);
    });

    it('confirms into a posted invoice credited to the booker', async () => {
      const data = await booked({ items: [line({ unitId: cartonUnitId, quantity: '2', unitPrice: '1700' })] });
      const before = Date.now();

      const response = await approve(data.id, { mode: 'confirm', paidAmount: '400' }, staffCookies).expect(200);

      expect(response.body.data.booking).toMatchObject({ state: 'APPROVED', invoiceStatus: 'POSTED' });
      const invoice = await prisma.invoice.findUniqueOrThrow({ where: { id: response.body.data.invoiceId } });
      expect(invoice.orderBookerId).toBe(booker.id);
      expect(invoice.total.toString()).toBe('3400');
      expect(invoice.paidAmount.toString()).toBe('400');
      expect(invoice.date.getTime()).toBeGreaterThanOrEqual(before - 1000);
      expect(await stockOfRice()).toBe('76');
    });

    it('saves a draft that takes no money and moves no stock', async () => {
      const data = await booked();

      await approve(data.id, { mode: 'draft', paidAmount: '100' }).expect(422);
      const response = await approve(data.id, { mode: 'draft' }).expect(200);

      expect(response.body.data.invoiceNumber).toBe('DRAFT-000001');
      expect(response.body.data.booking).toMatchObject({ state: 'APPROVED', invoiceStatus: 'DRAFT' });
      expect(await stockOfRice()).toBe('100');
      expect(await prisma.customerTransaction.count()).toBe(0);
    });

    it('returns the booking to waiting when its draft is discarded', async () => {
      const data = await booked();
      const draft = await approve(data.id, { mode: 'draft' }).expect(200);
      await age(data.id, 10);

      await request(app).delete(`/api/invoices/${draft.body.data.invoiceId}`).set('Cookie', adminCookies).expect(204);

      const again = await view(data.id);
      expect(again).toMatchObject({ state: 'PENDING', invoiceId: null, closedAt: null });
      expect(new Date(again.expiresAt).getTime()).toBeGreaterThan(Date.now() + 2 * DAY_MS);
    });

    it('approves only once under concurrency', async () => {
      const data = await booked();

      const answers = await Promise.all([approve(data.id), approve(data.id, { mode: 'confirm' }, staffCookies)]);

      expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409]);
      expect(await prisma.invoice.count()).toBe(1);
      expect(await stockOfRice()).toBe('98');
    });

    it('keeps the booking waiting when stock is short', async () => {
      const data = await booked({ items: [line({ quantity: '500' })] });

      await approve(data.id).expect(409);

      expect((await view(data.id)).state).toBe('PENDING');
      expect((await view(data.id)).items[0].inStock).toBe('100');
      expect(await prisma.invoice.count()).toBe(0);
      expect((await prisma.business.findFirstOrThrow()).nextInvoiceNumber).toBe(1);
    });

    it('refuses to approve, edit or reject an expired booking', async () => {
      const data = await booked();
      await age(data.id, 4);

      expect((await view(data.id)).state).toBe('EXPIRED');
      await approve(data.id).expect(409);
      await request(app).patch(`/api/bookings/${data.id}`).set('Cookie', adminCookies).send({ notes: 'x' }).expect(409);
      await request(app)
        .post(`/api/bookings/${data.id}/reject`)
        .set('Cookie', adminCookies)
        .send({ reason: 'Late' })
        .expect(409);
      const count = await request(app).get('/api/bookings/pending-count').set('Cookie', adminCookies).expect(200);
      expect(count.body.data).toEqual({ count: 0 });
    });

    it('rejects with a reason the booker can read', async () => {
      const data = await booked();

      await request(app).post(`/api/bookings/${data.id}/reject`).set('Cookie', adminCookies).send({}).expect(422);
      await request(app)
        .post(`/api/bookings/${data.id}/reject`)
        .set('Cookie', adminCookies)
        .send({ reason: 'Old bill unpaid' })
        .expect(200);

      expect(await view(data.id, bookerCookies)).toMatchObject({ state: 'REJECTED', rejectReason: 'Old bill unpaid' });
      await approve(data.id).expect(409);
    });

    it('will not credit a booker who can no longer book, unless the reviewer says who', async () => {
      const data = await booked();
      await prisma.user.update({ where: { id: booker.id }, data: { active: false } });

      await approve(data.id).expect(422);
      await request(app)
        .patch(`/api/bookings/${data.id}`)
        .set('Cookie', adminCookies)
        .send({ bookerId: null })
        .expect(200);
      const response = await approve(data.id).expect(200);

      const invoice = await prisma.invoice.findUniqueOrThrow({ where: { id: response.body.data.invoiceId } });
      expect(invoice.orderBookerId).toBeNull();
    });

    it('purges closed bookings after 30 days, never the invoice', async () => {
      const approved = await booked();
      await approve(approved.id).expect(200);
      const stale = await booked();
      await age(stale.id, 40);
      const fresh = await booked();
      await prisma.orderBooking.update({
        where: { id: approved.id },
        data: { closedAt: new Date(Date.now() - 31 * DAY_MS) },
      });

      const removed = await purgeOldBookings();

      expect(removed).toBe(2);
      expect((await prisma.orderBooking.findMany()).map((row) => row.id)).toEqual([fresh.id]);
      expect(await prisma.invoice.count()).toBe(1);
    });
  });

  // ---- access ------------------------------------------------------------

  describe('roles and sign-in', () => {
    it('gives the roles the new permissions', async () => {
      const me = async (cookies: string[]) =>
        (await request(app).get('/api/auth/me').set('Cookie', cookies).expect(200)).body.data.permissions as string[];

      expect(await me(adminCookies)).toContain('bookings.review');
      expect(await me(staffCookies)).toContain('bookings.review');
      const granted = await me(bookerCookies);
      expect(granted).toContain('orders.book');
      expect(granted).not.toContain('invoices.create');
      expect(granted).not.toContain('customers.manage');
      expect(granted).not.toContain('bookings.review');
    });

    it('lets bookers read their customers and pause reminders but not edit them', async () => {
      await request(app).get('/api/customers').set('Cookie', bookerCookies).expect(200);
      await request(app).get('/api/customers/stats').set('Cookie', bookerCookies).expect(200);
      await request(app).get(`/api/customers/${customerId}`).set('Cookie', bookerCookies).expect(200);
      await request(app).post(`/api/customers/${customerId}/reminders/pause`).set('Cookie', bookerCookies).expect(200);
      await request(app).post(`/api/customers/${customerId}/reminders/resume`).set('Cookie', bookerCookies).expect(200);

      await request(app)
        .post('/api/customers')
        .set('Cookie', bookerCookies)
        .send({ name: 'Nope', typeId, areaId })
        .expect(403);
      await request(app)
        .patch(`/api/customers/${customerId}`)
        .set('Cookie', bookerCookies)
        .send({ name: 'Nope' })
        .expect(403);
      await request(app)
        .post('/api/invoices')
        .set('Cookie', bookerCookies)
        .send({ customerId, items: [line()] })
        .expect(403);
    });

    it('signs a booker in for 7 days and the office for the usual time', async () => {
      const maxAge = (cookies: string[]) => Number(/Max-Age=(\d+)/.exec(cookies.join(';'))?.[1]);

      expect(maxAge(bookerCookies)).toBe(7 * 86_400);
      expect(maxAge(staffCookies)).toBe(8 * 3_600);
      expect(maxAge(adminCookies)).toBe(8 * 3_600);
    });
  });
});
