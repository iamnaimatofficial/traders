import { randomUUID } from 'node:crypto';
import { access, rm } from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { prisma } from '../../src/config/prisma.js';
import { env } from '../../src/config/env.js';
import * as database from '../helpers/database.js';
import * as masterData from '../helpers/master-data.js';

/** A person's profile: their own picture, and what they have been working on. */

const suite = database.databaseAvailable ? describe : describe.skip;
if (!database.databaseAvailable) console.warn(database.SKIP_REASON);

const picture = (colour: string) => sharp({ create: { width: 300, height: 300, channels: 3, background: colour } }).png().toBuffer();

/** The file behind an `/uploads/...` address. */
const fileOf = (url: string) => path.join(env.UPLOAD_ROOT, url.replace(/^\/uploads\//, ''));
const exists = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  );

const DAY = 86_400_000;

suite('profile', () => {
  let app: Express;
  let admin: database.SeededUser;
  let staff: database.SeededUser;
  let other: database.SeededUser;
  let adminCookies: string[];
  let staffCookies: string[];

  beforeAll(() => {
    database.migrateTestDatabase();
    app = database.testApp();
  });

  afterAll(async () => {
    await rm(env.UPLOAD_ROOT, { recursive: true, force: true });
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await rm(env.UPLOAD_ROOT, { recursive: true, force: true });
    await database.resetDatabase();
    await database.createBusinessRecord();
    admin = await database.createTestUser({ role: 'administrator', name: 'Owner' });
    staff = await database.createTestUser({ role: 'staff', name: 'Bilal' });
    other = await database.createTestUser({ role: 'staff', name: 'Kamran' });
    adminCookies = await database.signIn(app, admin);
    staffCookies = await database.signIn(app, staff);
  });

  const upload = (cookies: string[], buffer: Buffer, contentType = 'image/png', filename = 'me.png') =>
    request(app).post('/api/profile/picture').set('Cookie', cookies).attach('picture', buffer, { filename, contentType });

  describe('own picture', () => {
    it('is saved for the person who uploads it, and comes back with their session', async () => {
      const response = await upload(staffCookies, await picture('#336699')).expect(200);

      const url = response.body.data.picturePath as string;
      expect(url).toMatch(/^\/uploads\/users\/[0-9a-f-]+\.png$/);
      expect(await exists(fileOf(url))).toBe(true);
      const me = await request(app).get('/api/auth/me').set('Cookie', staffCookies).expect(200);
      expect(me.body.data.picturePath).toBe(url);
      const untouched = await prisma.user.findUniqueOrThrow({ where: { id: other.id }, select: { imagePath: true } });
      expect(untouched.imagePath).toBeNull();
    });

    it('needs a signed-in person', async () => {
      await request(app).post('/api/profile/picture').attach('picture', await picture('#000000'), 'me.png').expect(401);
      await request(app).delete('/api/profile/picture').expect(401);
    });

    it('refuses a file that is not a picture', async () => {
      const response = await upload(staffCookies, Buffer.from('<script>alert(1)</script>')).expect(422);

      expect(response.body.error.message).toMatch(/image/i);
      const me = await request(app).get('/api/auth/me').set('Cookie', staffCookies).expect(200);
      expect(me.body.data.picturePath).toBeNull();
    });

    it('asks for a file when none is sent', async () => {
      await request(app).post('/api/profile/picture').set('Cookie', staffCookies).expect(422);
    });

    it('takes the old file away when replaced, and the current one when removed', async () => {
      const first = (await upload(staffCookies, await picture('#111111')).expect(200)).body.data.picturePath as string;
      const second = (await upload(staffCookies, await picture('#222222')).expect(200)).body.data.picturePath as string;
      expect(await exists(fileOf(first))).toBe(false);

      const removed = await request(app).delete('/api/profile/picture').set('Cookie', staffCookies).expect(200);

      expect(removed.body.data.picturePath).toBeNull();
      expect(await exists(fileOf(second))).toBe(false);
    });
  });

  describe('work', () => {
    let customerId: string;

    const sale = (createdById: string, total: number, extra: Record<string, unknown> = {}) =>
      prisma.invoice.create({
        data: { invoiceNumber: `INV-${randomUUID().slice(0, 8)}`, customerId, subtotal: total, total, createdById, ...extra },
      });

    const receipt = (createdById: string, amount: number, receivedById: string | null = null) =>
      prisma.payment.create({
        data: { partyType: 'CUSTOMER', customerId, amount, paymentMethod: 'Cash', createdById, receivedById },
      });

    beforeEach(async () => {
      const typeId = (await masterData.createCustomerTypeRecord()).id;
      customerId = (await prisma.customer.create({ data: { code: masterData.customerCodeFixture(), name: 'Ali Store', typeId } })).id;
    });

    const profileOf = (id: string, cookies: string[], query = '') =>
      request(app).get(`/api/profile/${id}${query}`).set('Cookie', cookies);

    it("counts that person's own sales, money, orders and expenses for today", async () => {
      await sale(staff.id, 1000);
      await sale(staff.id, 200, { status: 'CANCELLED' });
      await sale(staff.id, 300, { date: new Date(Date.now() - 40 * DAY) });
      await sale(other.id, 500);
      await receipt(staff.id, 300);
      await receipt(admin.id, 400, staff.id); // recorded by the owner, collected by Bilal
      await receipt(staff.id, 50, other.id); // recorded by Bilal, collected by somebody else
      await prisma.orderBooking.create({
        data: {
          number: 'ORD-1',
          clientRequestId: randomUUID(),
          bookerId: staff.id,
          customerId,
          subtotal: 750,
          total: 750,
          bookedAt: new Date(),
          expiresAt: new Date(Date.now() + DAY),
        },
      });
      const category = await prisma.expenseCategory.create({ data: { name: 'Fuel' } });
      await prisma.expense.create({ data: { categoryId: category.id, amount: 70, paymentMethod: 'Cash', createdById: staff.id } });

      const { body } = await profileOf(staff.id, staffCookies).expect(200);

      expect(body.data.person).toMatchObject({ id: staff.id, name: 'Bilal', picturePath: null });
      expect(body.data.sales).toEqual({ count: 1, total: '1000' });
      expect(body.data.received).toEqual({ count: 2, total: '700' });
      expect(body.data.orders).toEqual({ count: 1, total: '750' });
      expect(body.data.expenses).toEqual({ count: 1, total: '70' });
      expect(body.data.visits).toBe(0);
      expect(body.data.recent.map((entry: { kind: string }) => entry.kind).sort()).toEqual(['expense', 'order', 'payment', 'payment', 'sale']);
    });

    it('covers the days asked for', async () => {
      await sale(staff.id, 300, { date: new Date('2026-03-10T08:00:00.000Z') });

      const { body } = await profileOf(staff.id, staffCookies, '?from=2026-03-01&to=2026-03-31').expect(200);

      expect(body.data).toMatchObject({ from: '2026-03-01', to: '2026-03-31', sales: { count: 1, total: '300' } });
    });

    it('is closed to everybody else who does not manage users', async () => {
      await profileOf(other.id, staffCookies).expect(403);
    });

    it('opens for whoever manages users', async () => {
      await sale(staff.id, 1000);

      const { body } = await profileOf(staff.id, adminCookies).expect(200);

      expect(body.data.sales).toEqual({ count: 1, total: '1000' });
    });

    it("shows a manager of users only what their own permissions let them see of another's work", async () => {
      const role = await prisma.role.create({
        data: { name: 'HR', slug: 'hr', permissions: { create: [{ permission: 'users.manage' }] } },
        select: { id: true },
      });
      const hr = await database.createTestUser({ roleId: role.id });
      await sale(staff.id, 1000);
      await receipt(staff.id, 300);

      const { body } = await profileOf(staff.id, await database.signIn(app, hr)).expect(200);

      expect(body.data).toMatchObject({ sales: null, received: null, orders: null, visits: null, expenses: null, map: false });
      expect(body.data.recent).toEqual([]);
    });

    it("offers the map of an order booker's day only to whoever may see staff on the map", async () => {
      const booker = await database.createTestUser({ role: 'order-booker' });

      const forOwner = await profileOf(booker.id, adminCookies).expect(200);
      const forThemselves = await profileOf(booker.id, await database.signIn(app, booker)).expect(200);

      expect(forOwner.body.data.map).toBe(true);
      expect(forThemselves.body.data.map).toBe(false);
    });

    it('answers not found for nobody', async () => {
      await profileOf(randomUUID(), adminCookies).expect(404);
    });
  });
});
