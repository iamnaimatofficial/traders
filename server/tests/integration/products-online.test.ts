import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { SKIP_REASON, createBusinessRecord, createTestUser, databaseAvailable, migrateTestDatabase, resetDatabase, signIn, testApp } from '../helpers/database.js';
import { createCategoryRecord, createProductRecord } from '../helpers/master-data.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

const settings = { name: 'Naimat Traders', invoicePrefix: 'NT-', currency: 'PKR', timezone: 'Asia/Karachi', defaultPaymentMethod: 'Cash', lowStockThreshold: 5 };

/** What the owner decides about the online shop: which products, and the smallest order. */
suite('the online shop’s settings', () => {
  let app: Express;
  let owner: string[];
  let booker: string[];
  let categoryId: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });
  afterAll(() => prisma.$disconnect());
  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    owner = await signIn(app, await createTestUser({ role: 'administrator' }));
    booker = await signIn(app, await createTestUser({ role: 'order-booker' }));
    categoryId = (await createCategoryRecord()).id;
  });

  const setOnline = (body: object, cookies = owner) => request(app).patch('/api/products/online').set('Cookie', cookies).send(body);
  const online = async () => (await prisma.product.findMany({ where: { showOnline: true }, orderBy: { name: 'asc' } })).map(({ name }) => name);

  it('starts the smallest order at 1000 and lets it be changed, or turned off', async () => {
    const save = (onlineMinimumOrder?: unknown) =>
      request(app).put('/api/business').set('Cookie', owner).send({ ...settings, ...(onlineMinimumOrder === undefined ? {} : { onlineMinimumOrder }) });
    expect((await request(app).get('/api/business').set('Cookie', owner)).body.data.onlineMinimumOrder).toBe('1000');
    expect((await save('1500.50').expect(200)).body.data.onlineMinimumOrder).toBe('1500.5');
    // The other settings screens do not know this field, and must not reset it.
    expect((await save().expect(200)).body.data.onlineMinimumOrder).toBe('1500.5');
    expect((await save('0').expect(200)).body.data.onlineMinimumOrder).toBe('0');
    await save('-1').expect(422);
  });

  it('puts the chosen products online, or all of those in use', async () => {
    const a = await createProductRecord(categoryId, { name: 'A' });
    await createProductRecord(categoryId, { name: 'B' });
    await createProductRecord(categoryId, { name: 'C retired', active: false });
    expect(await online()).toEqual([]);

    expect((await setOnline({ productIds: [a.id], showOnline: true, featured: true }).expect(200)).body.data).toEqual({ changed: 1 });
    expect(await online()).toEqual(['A']);
    expect((await setOnline({ productIds: 'all', showOnline: true }).expect(200)).body.data).toEqual({ changed: 2 });
    expect(await online()).toEqual(['A', 'B']);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: a.id } })).featured).toBe(true);
    await setOnline({ productIds: 'all', showOnline: false }).expect(200);
    expect(await online()).toEqual([]);
  });

  it('is for those who manage products, and needs something to change', async () => {
    const { id } = await createProductRecord(categoryId);
    await setOnline({ productIds: [id], showOnline: true }, booker).expect(403);
    await setOnline({ productIds: [id] }).expect(422);
    await setOnline({ productIds: [], showOnline: true }).expect(422);
    await setOnline({ productIds: Array.from({ length: 501 }, () => randomUUID()), showOnline: true }).expect(422);
    expect(await online()).toEqual([]);
  });

  it('is part of a product, and the list can be narrowed to it', async () => {
    await createProductRecord(categoryId, { name: 'Other' });
    const made = await request(app)
      .post('/api/products')
      .set('Cookie', owner)
      .send({ name: 'Nimko', sku: 'N-1', categoryId, unit: 'pcs', purchasePrice: '1', sellingPrice: '2', showOnline: true })
      .expect(201);
    expect(made.body.data).toMatchObject({ showOnline: true, featured: false });
    const patch = (body: object) => request(app).patch(`/api/products/${made.body.data.id}`).set('Cookie', owner).send(body);
    expect((await patch({ featured: true }).expect(200)).body.data).toMatchObject({ showOnline: true, featured: true });
    expect((await patch({ name: 'Nimko 2' }).expect(200)).body.data).toMatchObject({ showOnline: true, featured: true });

    const names = async (query: string) =>
      (await request(app).get(`/api/products?${query}`).set('Cookie', owner).expect(200)).body.data.map(({ name }: { name: string }) => name);
    expect(await names('online=true')).toEqual(['Nimko 2']);
    expect(await names('online=false')).toEqual(['Other']);
    expect(await names('')).toEqual(['Nimko 2', 'Other']);
  });
});
