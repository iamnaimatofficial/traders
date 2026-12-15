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
import { createCategoryRecord, createProductRecord } from '../helpers/master-data.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/** An order booker's product list is what can be sold today: active, and on the shelf. */
suite('the in-stock filter on products', () => {
  let app: Express;
  let cookies: string[];

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });

  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    cookies = await signIn(app, await createTestUser({ name: 'Imran Yousaf', role: 'order-booker' }));

    const categoryId = (await createCategoryRecord({ name: 'Grains' })).id;
    await createProductRecord(categoryId, { name: 'On the shelf', currentStock: '5' });
    await createProductRecord(categoryId, { name: 'Sold out' });
    await createProductRecord(categoryId, { name: 'Retired', currentStock: '8', active: false });
  });

  const read = async (path: string) =>
    (await request(app).get(`/api${path}`).set('Cookie', cookies).expect(200)).body;

  const names = (body: { data: { name: string }[] }) => body.data.map((product) => product.name);

  it('lists only what is active and has stock, and counts the same', async () => {
    const list = await read('/products?status=active&inStock=true');
    expect(names(list)).toEqual(['On the shelf']);
    expect(list.meta.total).toBe(1);

    const stats = await read('/products/stats?status=active&inStock=true');
    expect(stats.data).toMatchObject({ products: 1, active: 1, outOfStock: 0 });
  });

  it('lists everything when the filter is not asked for', async () => {
    expect((await read('/products')).meta.total).toBe(3);
    expect((await read('/products/stats')).data.products).toBe(3);
  });
});
