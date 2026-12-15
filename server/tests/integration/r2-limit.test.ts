import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import request from 'supertest';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { FAKE_BUCKET, startFakeS3 } from '../helpers/fake-s3.js';

/**
 * What a person sees once this month's allowance of R2 requests is used up.
 *
 * The allowance is set to 5 Class A requests and the usage row is written already
 * at 5, so R2 is "used up" from the first request. Once a process has learnt that,
 * it keeps it until the month turns: every test in this file is therefore in the
 * used-up state, and a counter that is still counting lives in r2-images.test.ts.
 */

const fake = await startFakeS3();
const PUBLIC = 'https://media.example.test';
Object.assign(process.env, {
  STORAGE_DRIVER: 'r2',
  CLOUDFLARE_ACCOUNT_ID: 'acct',
  R2_ACCESS_KEY_ID: 'test-access-key',
  R2_SECRET_ACCESS_KEY: 'test-secret-key',
  R2_BUCKET_NAME: FAKE_BUCKET,
  R2_PUBLIC_URL: PUBLIC,
  R2_ENDPOINT: fake.endpoint,
  R2_LOCAL_CACHE_MAX_MB: '0',
  R2_MONTHLY_CLASS_A_LIMIT: '5',
});

const { prisma } = await import('../../src/config/prisma.js');
const { env } = await import('../../src/config/env.js');
const { usageMonth, LIMIT_REACHED_MESSAGE } = await import('../../src/modules/storage/r2-usage.js');
const database = await import('../helpers/database.js');
const masterData = await import('../helpers/master-data.js');

const suite = database.databaseAvailable ? describe : describe.skip;
if (!database.databaseAvailable) console.warn(database.SKIP_REASON);

const picture = (colour: string) =>
  sharp({ create: { width: 800, height: 600, channels: 3, background: colour } }).jpeg().toBuffer();
const logoPng = (colour: string) =>
  sharp({ create: { width: 900, height: 300, channels: 3, background: colour } }).png().toBuffer();

suite('pictures when the month’s R2 allowance is used up', () => {
  let app: Express;
  let staffCookies: string[];
  let adminCookies: string[];
  let categoryId: string;
  let inR2: string;
  let onDisk: string;
  let bare: string;

  beforeAll(() => {
    database.migrateTestDatabase();
    app = database.testApp();
  });

  afterAll(async () => {
    await fake.stop();
    await rm(env.UPLOAD_ROOT, { recursive: true, force: true });
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    fake.reset();
    await database.resetDatabase();
    // The allowance is used up. Written before the first request of the test: a process looks
    // at the database at most every 30 seconds, and the first request is where it looks.
    await prisma.storageUsage.create({
      data: { month: usageMonth(new Date()), classA: env.R2!.usage.classA, classB: 0 },
    });
    await database.createBusinessRecord();
    staffCookies = await database.signIn(app, await database.createTestUser({ role: 'staff' }));
    adminCookies = await database.signIn(app, await database.createTestUser({ role: 'administrator' }));
    categoryId = (await masterData.createCategoryRecord({ name: 'Grains' })).id;

    inR2 = (await masterData.createProductRecord(categoryId, { name: 'In R2', sku: 'IN-R2' })).id;
    onDisk = (await masterData.createProductRecord(categoryId, { name: 'On disk', sku: 'ON-DISK' })).id;
    bare = (await masterData.createProductRecord(categoryId, { name: 'No picture', sku: 'NO-PIC' })).id;
    const key = `products/${inR2}/abcdef012345.webp`;
    await prisma.product.update({ where: { id: inR2 }, data: { imagePath: `${PUBLIC}/${key}`, imageKey: key } });
    await prisma.product.update({ where: { id: onDisk }, data: { imagePath: '/uploads/products/legacy.webp' } });
  });

  const imageOf = (rows: { sku: string; imagePath: string | null }[], sku: string) =>
    rows.find((row) => row.sku === sku)?.imagePath;

  describe('what the screens are given', () => {
    it('leaves a picture that lives in R2 out of the product list, so the default image shows, and keeps the others', async () => {
      const response = await request(app).get('/api/products?pageSize=50').set('Cookie', staffCookies).expect(200);

      const rows = response.body.data as { sku: string; imagePath: string | null }[];
      expect(imageOf(rows, 'IN-R2')).toBeNull();
      expect(imageOf(rows, 'ON-DISK')).toBe('/uploads/products/legacy.webp');
      expect(imageOf(rows, 'NO-PIC')).toBeNull();
    });

    it('does the same for one product', async () => {
      const response = await request(app).get(`/api/products/${inR2}`).set('Cookie', staffCookies).expect(200);
      expect(response.body.data.imagePath).toBeNull();
    });

    it('does not touch the database row: the picture is only withheld, not forgotten', async () => {
      await request(app).get('/api/products?pageSize=50').set('Cookie', staffCookies).expect(200);

      const row = await prisma.product.findUniqueOrThrow({ where: { id: inR2 }, select: { imagePath: true, imageKey: true } });
      expect(row.imagePath).toBe(`${PUBLIC}/products/${inR2}/abcdef012345.webp`);
      expect(row.imageKey).toBe(`products/${inR2}/abcdef012345.webp`);
    });

    it('withholds an R2 logo from the business settings', async () => {
      const business = await prisma.business.findFirstOrThrow({ select: { id: true } });
      const key = `business/${business.id}/logo-abcdef012345.png`;
      await prisma.business.update({ where: { id: business.id }, data: { logoPath: `${PUBLIC}/${key}`, logoKey: key } });

      const response = await request(app).get('/api/business').set('Cookie', adminCookies).expect(200);

      expect(response.body.data.logoPath).toBeNull();
    });

    it('makes no request to R2 for any of it', async () => {
      await request(app).get('/api/products?pageSize=50').set('Cookie', staffCookies).expect(200);
      await request(app).get('/api/business').set('Cookie', adminCookies).expect(200);

      expect(fake.calls).toEqual([]);
    });
  });

  describe('a new picture', () => {
    it('is refused for a product, with the reason, without reaching R2, and the picture it had is left alone', async () => {
      const before = await prisma.product.findUniqueOrThrow({ where: { id: inR2 }, select: { imagePath: true, imageKey: true } });

      const response = await request(app)
        .post(`/api/products/${inR2}/image`)
        .set('Cookie', staffCookies)
        .attach('image', await picture('#aa5522'), { filename: 'rice.jpg', contentType: 'image/jpeg' })
        .expect(503);

      expect(response.body.error.code).toBe('STORAGE_LIMIT_REACHED');
      expect(response.body.error.message).toBe(LIMIT_REACHED_MESSAGE);
      expect(fake.calls).toEqual([]);
      expect(await prisma.product.findUniqueOrThrow({ where: { id: inR2 }, select: { imagePath: true, imageKey: true } })).toEqual(before);
    });

    it('is refused for the logo in the same way', async () => {
      const response = await request(app)
        .post('/api/business/logo')
        .set('Cookie', adminCookies)
        .attach('logo', await logoPng('#112233'), { filename: 'logo.png', contentType: 'image/png' })
        .expect(503);

      expect(response.body.error.code).toBe('STORAGE_LIMIT_REACHED');
      expect(fake.calls).toEqual([]);
    });

    it('leaves the picture as it was in the product list when the upload is refused', async () => {
      await request(app)
        .post(`/api/products/${bare}/image`)
        .set('Cookie', staffCookies)
        .attach('image', await picture('#2255aa'), { filename: 'x.jpg', contentType: 'image/jpeg' })
        .expect(503);

      const row = await prisma.product.findUniqueOrThrow({ where: { id: bare }, select: { imagePath: true, imageKey: true } });
      expect(row).toEqual({ imagePath: null, imageKey: null });
    });
  });

  describe('removing a picture', () => {
    it('still works for the shop: the row is cleared, and R2 is left alone, so the object stays as an orphan', async () => {
      const response = await request(app).delete(`/api/products/${inR2}/image`).set('Cookie', staffCookies).expect(200);

      expect(response.body.data.imagePath).toBeNull();
      const row = await prisma.product.findUniqueOrThrow({ where: { id: inR2 }, select: { imagePath: true, imageKey: true } });
      expect(row).toEqual({ imagePath: null, imageKey: null });
      expect(fake.calls).toEqual([]);
    });
  });

  describe('a document', () => {
    let invoiceId: string;

    beforeEach(async () => {
      const typeId = (await masterData.createCustomerTypeRecord({ name: 'Regular' })).id;
      const customerId = (
        await prisma.customer.create({ data: { code: masterData.customerCodeFixture(), name: 'Ali Traders', typeId } })
      ).id;
      await request(app)
        .post('/api/stock/movements')
        .set('Cookie', adminCookies)
        .send({ productId: inR2, movementType: 'OPENING', quantity: '100' })
        .expect(201);
      const created = await request(app)
        .post('/api/invoices')
        .set('Cookie', staffCookies)
        .send({ customerId, items: [{ productId: inR2, quantity: '1', unitPrice: '150' }] })
        .expect(201);
      invoiceId = created.body.data.invoice.id;

      const business = await prisma.business.findFirstOrThrow({ select: { id: true } });
      const key = `business/${business.id}/logo-abcdef012345.png`;
      await prisma.business.update({ where: { id: business.id }, data: { logoPath: `${PUBLIC}/${key}`, logoKey: key } });
      fake.reset();
    });

    it('still prints, with the bundled logo, and without a request to R2', async () => {
      const response = await request(app).get(`/api/invoices/${invoiceId}/pdf`).set('Cookie', staffCookies).buffer(true).expect(200);

      expect(response.headers['content-type']).toContain('application/pdf');
      expect(fake.calls).toEqual([]);
    });

    it('is not given the address of an R2 picture for its lines', async () => {
      const response = await request(app).get(`/api/invoices/${invoiceId}`).set('Cookie', staffCookies).expect(200);

      const items = response.body.data.items as { imagePath: string | null }[];
      expect(items).toHaveLength(1);
      expect(items[0]?.imagePath).toBeNull();
    });
  });

  describe('an order booking', () => {
    it('is not given the address of an R2 picture for its lines', async () => {
      const typeId = (await masterData.createCustomerTypeRecord({ name: 'Regular' })).id;
      const customerId = (
        await prisma.customer.create({ data: { code: masterData.customerCodeFixture(), name: 'Ali Traders', typeId } })
      ).id;
      const created = await request(app)
        .post('/api/bookings')
        .set('Cookie', adminCookies)
        .send({
          clientRequestId: randomUUID(),
          customerId,
          items: [{ productId: inR2, quantity: '2', unitPrice: '150' }],
          discount: '0',
          notes: null,
        })
        .expect(201);

      const response = await request(app).get(`/api/bookings/${created.body.data.id}`).set('Cookie', adminCookies).expect(200);

      const items = response.body.data.items as { imagePath: string | null }[];
      expect(items).toHaveLength(1);
      expect(items[0]?.imagePath).toBeNull();
    });
  });
});
