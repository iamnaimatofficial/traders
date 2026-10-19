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
import { createCategoryRecord, createCustomerTypeRecord, createProductRecord, customerCodeFixture } from '../helpers/master-data.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/** An invoice's items carry the product's picture, so the invoice page can show what was sold. */
suite('GET /api/invoices/:id — product pictures', () => {
  let app: Express;
  let adminCookies: string[];
  let staffCookies: string[];
  let customerId: string;
  let riceId: string;
  let flourId: string;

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
    const typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
    customerId = (await prisma.customer.create({ data: { code: customerCodeFixture(), name: 'Ali Traders', typeId } })).id;
    const categoryId = (await createCategoryRecord({ name: 'Grains' })).id;
    riceId = (await createProductRecord(categoryId, { name: 'Basmati Rice 5kg', sku: 'RICE-5KG' })).id;
    flourId = (await createProductRecord(categoryId, { name: 'Wheat Flour 10kg', sku: 'FLOUR-10KG' })).id;
    for (const productId of [riceId, flourId]) {
      await request(app)
        .post('/api/stock/movements')
        .set('Cookie', adminCookies)
        .send({ productId, movementType: 'OPENING', quantity: '100' })
        .expect(201);
    }
  });

  const sell = async () => {
    const response = await request(app)
      .post('/api/invoices')
      .set('Cookie', staffCookies)
      .send({
        customerId,
        items: [
          { productId: riceId, quantity: '2', unitPrice: '150' },
          { productId: flourId, quantity: '1', unitPrice: '80' },
        ],
      })
      .expect(201);
    return response.body.data.invoice.id as string;
  };

  const itemsOf = async (invoiceId: string) => {
    const response = await request(app).get(`/api/invoices/${invoiceId}`).set('Cookie', staffCookies).expect(200);
    return new Map<string, { imagePath: string | null }>(
      response.body.data.items.map((item: { productName: string; imagePath: string | null }) => [item.productName, item]),
    );
  };

  it('gives each line its product’s picture, and null where the product has none', async () => {
    await prisma.product.update({ where: { id: riceId }, data: { imagePath: '/uploads/products/rice.png' } });
    const invoiceId = await sell();

    const items = await itemsOf(invoiceId);

    expect(items.get('Basmati Rice 5kg')?.imagePath).toBe('/uploads/products/rice.png');
    expect(items.get('Wheat Flour 10kg')?.imagePath).toBeNull();
  });

  it('shows the picture as it is now, so a photo added after the sale appears on the old invoice', async () => {
    const invoiceId = await sell();
    expect((await itemsOf(invoiceId)).get('Basmati Rice 5kg')?.imagePath).toBeNull();

    await prisma.product.update({ where: { id: riceId }, data: { imagePath: '/uploads/products/new-rice.png' } });

    expect((await itemsOf(invoiceId)).get('Basmati Rice 5kg')?.imagePath).toBe('/uploads/products/new-rice.png');
  });

  it('is also on the invoice returned when the sale is made', async () => {
    await prisma.product.update({ where: { id: riceId }, data: { imagePath: '/uploads/products/rice.png' } });

    const created = await request(app)
      .post('/api/invoices')
      .set('Cookie', staffCookies)
      .send({ customerId, items: [{ productId: riceId, quantity: '1', unitPrice: '150' }] })
      .expect(201);

    const item = created.body.data.invoice.items[0];
    expect(item.imagePath).toBe('/uploads/products/rice.png');
  });
});
