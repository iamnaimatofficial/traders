import { readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { env } from '../../src/config/env.js';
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
import { createCategoryRecord, createProductRecord, ensureUnitRecord } from '../helpers/master-data.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

suite('/api/products', () => {
  let app: Express;
  let staffCookies: string[];
  let categoryId: string;

  const validProduct = () => ({
    name: 'Basmati Rice 5kg',
    sku: 'rice-5kg',
    categoryId,
    unit: 'bag',
    purchasePrice: '900',
    sellingPrice: '1100',
  });

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });

  afterAll(async () => {
    await rm(env.UPLOAD_ROOT, { recursive: true, force: true });
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    // The upload directory is not part of the database reset, so file-count
    // assertions would otherwise see files left by earlier tests in this file.
    await rm(env.UPLOAD_ROOT, { recursive: true, force: true });
    await resetDatabase();
    await createBusinessRecord();
    staffCookies = await signIn(app, await createTestUser({ role: 'staff' }));
    categoryId = (await createCategoryRecord({ name: 'Grains' })).id;
    // The fixtures name their base unit; it has to exist in Settings first.
    await ensureUnitRecord('bag');
  });

  describe('authorisation', () => {
    it('requires a session', async () => {
      await request(app).get('/api/products').expect(401);
      await request(app).post('/api/products').send(validProduct()).expect(401);
    });

    it('allows Staff to manage products — an explicit capability in the role rules', async () => {
      const created = await request(app).post('/api/products').set('Cookie', staffCookies).send(validProduct()).expect(201);
      await request(app)
        .patch(`/api/products/${created.body.data.id}`)
        .set('Cookie', staffCookies)
        .send({ sellingPrice: '1150' })
        .expect(200);
    });
  });

  describe('creation', () => {
    it('creates a product with prices as strings and the category expanded', async () => {
      const response = await request(app).post('/api/products').set('Cookie', staffCookies).send(validProduct()).expect(201);

      expect(response.body.data).toMatchObject({
        name: 'Basmati Rice 5kg',
        sku: 'RICE-5KG',
        unit: 'bag',
        purchasePrice: '900',
        sellingPrice: '1100',
        wholesalePrice: null,
        minimumStock: '0',
        active: true,
      });
      expect(response.body.data.category).toMatchObject({ id: categoryId, name: 'Grains' });
      expect(typeof response.body.data.sellingPrice).toBe('string');
    });

    it('always starts a product at zero stock — stock is not settable here', async () => {
      const response = await request(app)
        .post('/api/products')
        .set('Cookie', staffCookies)
        .send({ ...validProduct(), currentStock: '500', openingStock: '500' })
        .expect(201);

      expect(response.body.data.currentStock).toBe('0');
      expect((await prisma.product.findFirstOrThrow()).currentStock.toString()).toBe('0');
      // No movement was invented to justify a quantity.
      expect(await prisma.stockTransaction.count()).toBe(0);
    });

    it('stores prices exactly, without floating-point drift', async () => {
      await request(app)
        .post('/api/products')
        .set('Cookie', staffCookies)
        .send({ ...validProduct(), purchasePrice: '0.07', sellingPrice: '1250.55' })
        .expect(201);

      const stored = await prisma.product.findFirstOrThrow();
      expect(stored.purchasePrice.toString()).toBe('0.07');
      expect(stored.sellingPrice.toString()).toBe('1250.55');
    });

    it('rejects a duplicate SKU regardless of case, attributed to the sku field', async () => {
      await request(app).post('/api/products').set('Cookie', staffCookies).send(validProduct()).expect(201);

      const response = await request(app)
        .post('/api/products')
        .set('Cookie', staffCookies)
        .send({ ...validProduct(), name: 'Different name', sku: 'RICE-5kg' })
        .expect(409);

      expect(response.body.error.code).toBe('DUPLICATE_RECORD');
      expect(response.body.error.details.fieldErrors.sku).toBeDefined();
      expect(await prisma.product.count()).toBe(1);
    });

    it('rejects a duplicate barcode but allows many products with none', async () => {
      await request(app)
        .post('/api/products')
        .set('Cookie', staffCookies)
        .send({ ...validProduct(), barcode: '8964000123456' })
        .expect(201);

      const clash = await request(app)
        .post('/api/products')
        .set('Cookie', staffCookies)
        .send({ ...validProduct(), sku: 'RICE-10KG', barcode: '8964000123456' })
        .expect(409);
      expect(clash.body.error.details.fieldErrors.barcode).toBeDefined();

      // Blank barcodes are stored as NULL, and NULLs do not collide.
      await request(app)
        .post('/api/products')
        .set('Cookie', staffCookies)
        .send({ ...validProduct(), sku: 'RICE-10KG', barcode: '' })
        .expect(201);
      await request(app)
        .post('/api/products')
        .set('Cookie', staffCookies)
        .send({ ...validProduct(), sku: 'RICE-20KG', barcode: '' })
        .expect(201);

      expect(await prisma.product.count({ where: { barcode: null } })).toBe(2);
    });

    it('rejects an unknown or inactive category against the categoryId field', async () => {
      const unknown = await request(app)
        .post('/api/products')
        .set('Cookie', staffCookies)
        .send({ ...validProduct(), categoryId: '11111111-1111-4111-8111-111111111111' })
        .expect(422);
      expect(unknown.body.error.details.fieldErrors.categoryId).toBeDefined();

      const inactive = await createCategoryRecord({ name: 'Retired', active: false });
      await request(app)
        .post('/api/products')
        .set('Cookie', staffCookies)
        .send({ ...validProduct(), categoryId: inactive.id })
        .expect(422);

      expect(await prisma.product.count()).toBe(0);
    });

    it('rejects invalid prices with per-field messages', async () => {
      const response = await request(app)
        .post('/api/products')
        .set('Cookie', staffCookies)
        .send({ ...validProduct(), purchasePrice: '-5', sellingPrice: '10.005' })
        .expect(422);

      const fields = response.body.error.details.fieldErrors;
      expect(fields.purchasePrice).toBeDefined();
      expect(fields.sellingPrice).toBeDefined();
      expect(await prisma.product.count()).toBe(0);
    });
  });

  describe('updates', () => {
    let productId: string;

    beforeEach(async () => {
      const created = await request(app).post('/api/products').set('Cookie', staffCookies).send(validProduct()).expect(201);
      productId = created.body.data.id;
    });

    it('updates pricing without altering stock', async () => {
      await prisma.product.update({ where: { id: productId }, data: { currentStock: '42' } });

      await request(app)
        .patch(`/api/products/${productId}`)
        .set('Cookie', staffCookies)
        .send({ sellingPrice: '1200', currentStock: '0' })
        .expect(200);

      const stored = await prisma.product.findUniqueOrThrow({ where: { id: productId } });
      expect(stored.sellingPrice.toString()).toBe('1200');
      expect(stored.currentStock.toString()).toBe('42');
    });

    it('allows a product to keep its own SKU on update', async () => {
      await request(app)
        .patch(`/api/products/${productId}`)
        .set('Cookie', staffCookies)
        .send({ sku: 'RICE-5KG', name: 'Basmati Rice 5kg Premium' })
        .expect(200);
    });

    it('rejects taking a SKU that another product already uses', async () => {
      await createProductRecord(categoryId, { sku: 'TAKEN-SKU' });
      await request(app).patch(`/api/products/${productId}`).set('Cookie', staffCookies).send({ sku: 'taken-sku' }).expect(409);
    });

    it('clears the wholesale price when a blank value is sent', async () => {
      await request(app).patch(`/api/products/${productId}`).set('Cookie', staffCookies).send({ wholesalePrice: '1050' }).expect(200);
      await request(app).patch(`/api/products/${productId}`).set('Cookie', staffCookies).send({ wholesalePrice: '' }).expect(200);
      expect((await prisma.product.findUniqueOrThrow({ where: { id: productId } })).wholesalePrice).toBeNull();
    });

    it('deactivates a product rather than deleting it', async () => {
      await request(app).patch(`/api/products/${productId}`).set('Cookie', staffCookies).send({ active: false }).expect(200);
      expect((await prisma.product.findUniqueOrThrow({ where: { id: productId } })).active).toBe(false);
    });

    it('rejects an unknown identifier and an empty body', async () => {
      await request(app)
        .patch('/api/products/11111111-1111-4111-8111-111111111111')
        .set('Cookie', staffCookies)
        .send({ name: 'Ghost product' })
        .expect(404);
      await request(app).patch(`/api/products/${productId}`).set('Cookie', staffCookies).send({}).expect(422);
    });
  });

  describe('listing', () => {
    beforeEach(async () => {
      const dairy = await createCategoryRecord({ name: 'Dairy' });
      await createProductRecord(categoryId, { name: 'Basmati Rice 5kg', sku: 'RICE-5KG' });
      await createProductRecord(dairy.id, { name: 'Full Cream Milk', sku: 'MILK-1L' });
      await createProductRecord(categoryId, { name: 'Discontinued Flour', sku: 'FLOUR-OLD', active: false });
    });

    it('paginates and reports totals', async () => {
      const response = await request(app).get('/api/products?page=2&pageSize=2').set('Cookie', staffCookies).expect(200);
      expect(response.body.meta).toMatchObject({ total: 3, page: 2, pageSize: 2, pageCount: 2 });
      expect(response.body.data).toHaveLength(1);
    });

    it('reads a picker’s whole list, past 100 products, in one page of up to 2,000', async () => {
      // The sale screen keeps every active product, stock and all, and reads it again after
      // each sale. At 100 a page that was a request per hundred, each counted against the limit.
      for (let i = 0; i < 110; i++) {
        await createProductRecord(categoryId, { name: `Picker ${i}`, sku: `PICKER-${i}` });
      }

      const response = await request(app).get('/api/products?status=active&pageSize=2000').set('Cookie', staffCookies).expect(200);

      expect(response.body.data).toHaveLength(112);
      expect(response.body.meta).toMatchObject({ total: 112, page: 1, pageSize: 2000, pageCount: 1 });
    });

    it('rejects an out-of-range page size', async () => {
      await request(app).get('/api/products?pageSize=2001').set('Cookie', staffCookies).expect(422);
      await request(app).get('/api/products?pageSize=0').set('Cookie', staffCookies).expect(422);
    });

    it('searches by name and by SKU', async () => {
      const byName = await request(app).get('/api/products?search=milk').set('Cookie', staffCookies).expect(200);
      expect(byName.body.data).toHaveLength(1);

      const bySku = await request(app).get('/api/products?search=RICE-5').set('Cookie', staffCookies).expect(200);
      expect(bySku.body.data[0].sku).toBe('RICE-5KG');
    });

    it('filters by category and by status', async () => {
      const byCategory = await request(app)
        .get(`/api/products?categoryId=${categoryId}&status=all`)
        .set('Cookie', staffCookies)
        .expect(200);
      expect(byCategory.body.data).toHaveLength(2);

      const inactive = await request(app).get('/api/products?status=inactive').set('Cookie', staffCookies).expect(200);
      expect(inactive.body.data[0].name).toBe('Discontinued Flour');
    });
  });

  describe('product image', () => {
    let productId: string;

    beforeEach(async () => {
      const created = await request(app).post('/api/products').set('Cookie', staffCookies).send(validProduct()).expect(201);
      productId = created.body.data.id;
    });

    it('stores an image and returns its public path', async () => {
      const response = await request(app)
        .post(`/api/products/${productId}/image`)
        .set('Cookie', staffCookies)
        .attach('image', PNG, { filename: 'rice.png', contentType: 'image/png' })
        .expect(200);

      expect(response.body.data.imagePath).toMatch(/^\/uploads\/products\/[0-9a-f-]{36}\.png$/);
      await request(app).get(response.body.data.imagePath).expect(200);
    });

    it('removes the previous file when the image is replaced', async () => {
      for (const filename of ['first.png', 'second.png']) {
        await request(app)
          .post(`/api/products/${productId}/image`)
          .set('Cookie', staffCookies)
          .attach('image', PNG, { filename, contentType: 'image/png' })
          .expect(200);
      }

      expect(await readdir(path.join(env.UPLOAD_ROOT, 'products'))).toHaveLength(1);
    });

    it('rejects a non-image upload', async () => {
      const response = await request(app)
        .post(`/api/products/${productId}/image`)
        .set('Cookie', staffCookies)
        .attach('image', Buffer.from('#!/bin/sh'), { filename: 'payload.sh', contentType: 'application/x-sh' })
        .expect(422);

      expect(response.body.error.message).toMatch(/unsupported file type/i);
    });

    it('clears the image and deletes the file', async () => {
      await request(app)
        .post(`/api/products/${productId}/image`)
        .set('Cookie', staffCookies)
        .attach('image', PNG, { filename: 'rice.png', contentType: 'image/png' })
        .expect(200);

      const response = await request(app).delete(`/api/products/${productId}/image`).set('Cookie', staffCookies).expect(200);
      expect(response.body.data.imagePath).toBeNull();
      expect(await readdir(path.join(env.UPLOAD_ROOT, 'products'))).toHaveLength(0);
    });

    it('rejects an upload for an unknown product', async () => {
      await request(app)
        .post('/api/products/11111111-1111-4111-8111-111111111111/image')
        .set('Cookie', staffCookies)
        .attach('image', PNG, { filename: 'rice.png', contentType: 'image/png' })
        .expect(404);
    });
  });
});
