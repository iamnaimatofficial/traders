import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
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

suite('/api/customer-types and /api/categories — reference data', () => {
  let app: Express;
  let adminCookies: string[];
  let staffCookies: string[];

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });

  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    adminCookies = await signIn(app, await createTestUser({ role: 'administrator' }));
    staffCookies = await signIn(app, await createTestUser({ role: 'staff' }));
  });

  describe('customer types', () => {
    it('requires a session', async () => {
      await request(app).get('/api/customer-types').expect(401);
    });

    it('lets Staff read the list but not change it', async () => {
      await createCustomerTypeRecord({ name: 'Regular' });

      await request(app).get('/api/customer-types').set('Cookie', staffCookies).expect(200);
      await request(app).post('/api/customer-types').set('Cookie', staffCookies).send({ name: 'Retail' }).expect(403);

      expect(await prisma.customerType.count()).toBe(1);
    });

    it('creates a type and reports how many customers use it', async () => {
      const response = await request(app)
        .post('/api/customer-types')
        .set('Cookie', adminCookies)
        .send({ name: '  Wholesale  ' })
        .expect(201);

      expect(response.body.data).toMatchObject({ name: 'Wholesale', active: true, customerCount: 0 });
    });

    it('rejects a duplicate name regardless of case, and says which field is at fault', async () => {
      await createCustomerTypeRecord({ name: 'Wholesale' });

      const response = await request(app)
        .post('/api/customer-types')
        .set('Cookie', adminCookies)
        .send({ name: 'wholesale' })
        .expect(409);

      expect(response.body.error.code).toBe('DUPLICATE_RECORD');
      expect(response.body.error.details.fieldErrors.name).toBeDefined();
      expect(await prisma.customerType.count()).toBe(1);
    });

    it('deactivates a type without touching the customers that use it', async () => {
      const type = await createCustomerTypeRecord({ name: 'Retail' });
      await prisma.customer.create({ data: { code: customerCodeFixture(), name: 'Ali Traders', typeId: type.id } });

      await request(app).patch(`/api/customer-types/${type.id}`).set('Cookie', adminCookies).send({ active: false }).expect(200);

      const customer = await prisma.customer.findFirstOrThrow();
      expect(customer.typeId).toBe(type.id);
      expect(await prisma.customerType.count()).toBe(1);
    });

    it('refuses to deactivate the type currently set as the business default', async () => {
      const type = await createCustomerTypeRecord({ name: 'Regular' });
      const business = await prisma.business.findFirstOrThrow();
      await prisma.business.update({ where: { id: business.id }, data: { defaultCustomerTypeId: type.id } });

      const response = await request(app)
        .patch(`/api/customer-types/${type.id}`)
        .set('Cookie', adminCookies)
        .send({ active: false })
        .expect(422);

      expect(response.body.error.message).toMatch(/business default/i);
      expect((await prisma.customerType.findUniqueOrThrow({ where: { id: type.id } })).active).toBe(true);
    });

    it('filters by status and searches by name', async () => {
      await createCustomerTypeRecord({ name: 'Regular' });
      await createCustomerTypeRecord({ name: 'Wholesale', active: false });

      const active = await request(app).get('/api/customer-types?status=active').set('Cookie', adminCookies).expect(200);
      expect(active.body.data).toHaveLength(1);

      const search = await request(app).get('/api/customer-types?search=whole&status=all').set('Cookie', adminCookies).expect(200);
      expect(search.body.data).toHaveLength(1);
      expect(search.body.data[0].name).toBe('Wholesale');
    });

    it('rejects a malformed or unknown identifier', async () => {
      await request(app).patch('/api/customer-types/not-a-uuid').set('Cookie', adminCookies).send({ name: 'X' }).expect(422);
      await request(app)
        .patch('/api/customer-types/11111111-1111-4111-8111-111111111111')
        .set('Cookie', adminCookies)
        .send({ name: 'Retail' })
        .expect(404);
    });
  });

  describe('categories', () => {
    it('lets Staff read the list but not change it', async () => {
      await createCategoryRecord({ name: 'Dairy' });

      await request(app).get('/api/categories').set('Cookie', staffCookies).expect(200);
      await request(app).post('/api/categories').set('Cookie', staffCookies).send({ name: 'Grains' }).expect(403);
    });

    it('creates a category and counts its products', async () => {
      const created = await request(app)
        .post('/api/categories')
        .set('Cookie', adminCookies)
        .send({ name: 'Grains', description: 'Rice, flour and pulses' })
        .expect(201);

      expect(created.body.data).toMatchObject({ name: 'Grains', productCount: 0 });

      await createProductRecord(created.body.data.id);

      const listed = await request(app).get('/api/categories').set('Cookie', adminCookies).expect(200);
      expect(listed.body.data[0].productCount).toBe(1);
    });

    it('rejects a duplicate name regardless of case', async () => {
      await createCategoryRecord({ name: 'Dairy' });
      const response = await request(app).post('/api/categories').set('Cookie', adminCookies).send({ name: 'DAIRY' }).expect(409);
      expect(response.body.error.details.fieldErrors.name).toBeDefined();
    });

    it('stores a blank description as null', async () => {
      await request(app).post('/api/categories').set('Cookie', adminCookies).send({ name: 'Snacks', description: '  ' }).expect(201);
      expect((await prisma.category.findFirstOrThrow()).description).toBeNull();
    });

    it('deactivates a category while leaving its products intact', async () => {
      const category = await createCategoryRecord({ name: 'Dairy' });
      const product = await createProductRecord(category.id);

      await request(app).patch(`/api/categories/${category.id}`).set('Cookie', adminCookies).send({ active: false }).expect(200);

      const stored = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
      expect(stored.categoryId).toBe(category.id);
      expect(stored.active).toBe(true);
    });

    it('rejects an update with no changes', async () => {
      const category = await createCategoryRecord();
      await request(app).patch(`/api/categories/${category.id}`).set('Cookie', adminCookies).send({}).expect(422);
    });
  });

  describe('first-run setup', () => {
    it('creates the starting customer types alongside the administrator', async () => {
      // A fresh system: setup is the only path that has run.
      await resetDatabase();

      await request(app)
        .post('/api/auth/setup')
        .send({ name: 'Owner', email: 'owner@naimat.local', password: 'CorrectHorse1!' })
        .expect(201);

      const types = await prisma.customerType.findMany({ orderBy: { name: 'asc' }, select: { name: true, active: true } });
      expect(types).toEqual([
        { name: 'Regular', active: true },
        { name: 'Wholesale', active: true },
      ]);
    });
  });
});
