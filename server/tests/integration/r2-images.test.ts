import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Express } from 'express';
import { FAKE_BUCKET, startFakeS3 } from '../helpers/fake-s3.js';

/**
 * Pictures with STORAGE_DRIVER=r2, through the real HTTP API and a real
 * database, against a stand-in for R2. The environment is set before anything
 * that reads it is imported, which is why those imports are dynamic.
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
});

const { prisma } = await import('../../src/config/prisma.js');
const { env } = await import('../../src/config/env.js');
const { usageMonth } = await import('../../src/modules/storage/r2-usage.js');
const database = await import('../helpers/database.js');
const masterData = await import('../helpers/master-data.js');

const suite = database.databaseAvailable ? describe : describe.skip;
if (!database.databaseAvailable) console.warn(database.SKIP_REASON);

const picture = (colour: string, width = 1600, height = 1200) =>
  sharp({ create: { width, height, channels: 3, background: colour } }).jpeg().toBuffer();
const logoPng = (colour: string) =>
  sharp({ create: { width: 900, height: 300, channels: 3, background: colour } }).png().toBuffer();

const keyOf = (url: string) => url.slice(`${PUBLIC}/`.length);

suite('pictures on R2', () => {
  let app: Express;
  let staffCookies: string[];
  let adminCookies: string[];
  let productId: string;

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
    await rm(env.UPLOAD_ROOT, { recursive: true, force: true });
    await database.resetDatabase();
    await database.createBusinessRecord();
    staffCookies = await database.signIn(app, await database.createTestUser({ role: 'staff' }));
    adminCookies = await database.signIn(app, await database.createTestUser({ role: 'administrator' }));
    const categoryId = (await masterData.createCategoryRecord({ name: 'Grains' })).id;
    productId = (await masterData.createProductRecord(categoryId, { name: 'Basmati Rice 5kg', sku: 'RICE-5KG' })).id;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps a person's own picture under their id, redrawn small, and removes it again", async () => {
    const response = await request(app)
      .post('/api/profile/picture')
      .set('Cookie', staffCookies)
      .attach('picture', await picture('#225588'), { filename: 'me.jpg', contentType: 'image/jpeg' });

    expect(response.status).toBe(200);
    const url = response.body.data.picturePath as string;
    expect(url).toMatch(/^https:\/\/media\.example\.test\/users\/[0-9a-f-]+\/[0-9a-f]{12}\.webp$/);
    const stored = fake.objects.get(keyOf(url));
    expect(stored?.contentType).toBe('image/webp');
    expect((await sharp(stored!.body).metadata()).width).toBe(512);

    await request(app).delete('/api/profile/picture').set('Cookie', staffCookies).expect(200);
    expect(fake.objects.has(keyOf(url))).toBe(false);
  });

  const upload = (buffer: Buffer, contentType = 'image/jpeg', filename = 'rice.jpg') =>
    request(app)
      .post(`/api/products/${productId}/image`)
      .set('Cookie', staffCookies)
      .attach('image', buffer, { filename, contentType });

  const row = () =>
    prisma.product.findUniqueOrThrow({ where: { id: productId }, select: { imagePath: true, imageKey: true } });

  describe('a product picture', () => {
    it('is stored in R2 and the row records both its address and its key', async () => {
      const response = await upload(await picture('#aa5522')).expect(200);

      const url = response.body.data.imagePath as string;
      expect(url).toMatch(new RegExp(`^${PUBLIC}/products/${productId}/[0-9a-f]{12}\\.webp$`));
      expect(response.body.data.imageKey).toBeUndefined();

      const stored = await row();
      expect(stored).toEqual({ imagePath: url, imageKey: keyOf(url) });

      const object = fake.objects.get(keyOf(url));
      expect(object?.contentType).toBe('image/webp');
      expect(object?.cacheControl).toBe('public, max-age=31536000, immutable');
      expect((await sharp(object!.body).metadata()).width).toBe(1024);
    });

    it('counts the requests it makes to R2 against this month: the upload is Class A, the check before it Class B', async () => {
      await upload(await picture('#aa5522')).expect(200);

      const usage = await prisma.storageUsage.findUniqueOrThrow({ where: { month: usageMonth(new Date()) } });
      expect(usage).toMatchObject({ classA: 1, classB: 1 });
    });

    it('counts nothing for a picture it did not have to write again, apart from the check', async () => {
      const picked = await picture('#aa5522');
      await upload(picked).expect(200);
      await upload(picked).expect(200);

      const usage = await prisma.storageUsage.findUniqueOrThrow({ where: { month: usageMonth(new Date()) } });
      expect(usage).toMatchObject({ classA: 1, classB: 2 });
    });

    it('replaces the old one: the new object is there and the old one is gone', async () => {
      const first = await upload(await picture('#aa5522')).expect(200);
      const second = await upload(await picture('#2255aa')).expect(200);

      expect(second.body.data.imagePath).not.toBe(first.body.data.imagePath);
      expect([...fake.objects.keys()]).toEqual([keyOf(second.body.data.imagePath)]);
      expect((await row()).imageKey).toBe(keyOf(second.body.data.imagePath));
    });

    it('is not rewritten, nor removed, when the same picture is uploaded again', async () => {
      const picked = await picture('#aa5522');
      const first = await upload(picked).expect(200);
      const second = await upload(picked).expect(200);

      expect(second.body.data.imagePath).toBe(first.body.data.imagePath);
      expect(fake.count('PUT')).toBe(1);
      expect(fake.objects.has(keyOf(first.body.data.imagePath))).toBe(true);
    });

    it('is cleared by removing it, and the object goes with it', async () => {
      await upload(await picture('#aa5522')).expect(200);

      const response = await request(app).delete(`/api/products/${productId}/image`).set('Cookie', staffCookies).expect(200);

      expect(response.body.data.imagePath).toBeNull();
      expect(await row()).toEqual({ imagePath: null, imageKey: null });
      expect(fake.objects.size).toBe(0);
    });

    it('still clears the picture when R2 cannot be reached to delete the object: an orphan is left, not an error', async () => {
      await upload(await picture('#aa5522')).expect(200);

      fake.failNext(50, 'status500');
      const response = await request(app).delete(`/api/products/${productId}/image`).set('Cookie', staffCookies).expect(200);

      expect(response.body.data.imagePath).toBeNull();
      expect(await row()).toEqual({ imagePath: null, imageKey: null });
      expect(fake.objects.size).toBe(1);
    });

    it.each([
      ['a script', Buffer.from('#!/bin/sh\nrm -rf /'), 'application/x-sh', 'payload.sh'],
      ['an SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), 'image/svg+xml', 'x.svg'],
      ['text called a PNG', Buffer.from('not a picture at all'), 'image/png', 'fake.png'],
    ])('refuses %s and changes nothing', async (_label, bytes, contentType, filename) => {
      await upload(bytes, contentType, filename).expect(422);

      expect(await row()).toEqual({ imagePath: null, imageKey: null });
      expect(fake.objects.size).toBe(0);
    });

    it('refuses a file over 3 MB', async () => {
      await upload(Buffer.alloc(3 * 1024 * 1024 + 1), 'image/png', 'big.png').expect(413);

      expect(await row()).toEqual({ imagePath: null, imageKey: null });
      expect(fake.calls).toHaveLength(0);
    });

    it('says storage is unavailable when R2 does not answer, and leaves the row alone', async () => {
      await upload(await picture('#aa5522')).expect(200);
      const before = await row();

      fake.failNext(50, 'status500');
      const response = await upload(await picture('#2255aa')).expect(503);

      expect(response.body.error.code).toBe('STORAGE_UNAVAILABLE');
      expect(await row()).toEqual(before);
      await request(app).get('/api/products').set('Cookie', staffCookies).expect(200);
    });

    it('takes back the object a failed save wrote', async () => {
      vi.spyOn(prisma.product, 'updateMany').mockRejectedValueOnce(new Error('the database went away'));

      await upload(await picture('#aa5522')).expect(500);

      expect(fake.objects.size).toBe(0);
      expect(await row()).toEqual({ imagePath: null, imageKey: null });
    });

    it('does not take back an object a row is already using when a repeat save fails', async () => {
      const picked = await picture('#aa5522');
      const first = await upload(picked).expect(200);

      vi.spyOn(prisma.product, 'updateMany').mockRejectedValueOnce(new Error('the database went away'));
      await upload(picked).expect(500);

      expect(fake.objects.has(keyOf(first.body.data.imagePath))).toBe(true);
      expect((await row()).imagePath).toBe(first.body.data.imagePath);
    });
  });

  describe('two requests changing the same picture at once', () => {
    it('refuses the one that read the product before the other saved, and takes nothing from the one that won', async () => {
      const first = await upload(await picture('#aa5522')).expect(200);
      const before = await row();
      // This request read the product before the first picture was saved.
      vi.spyOn(prisma.product, 'findUnique').mockResolvedValueOnce({ id: productId, imagePath: null, imageKey: null } as never);

      const response = await upload(await picture('#2255aa')).expect(409);

      expect(response.body.error.code).toBe('CONFLICT');
      expect(await row()).toEqual(before);
      // The winner's object stays; the loser's own object is taken back.
      expect([...fake.objects.keys()]).toEqual([keyOf(first.body.data.imagePath)]);
    });

    it('answers both when the same new picture is sent twice together, and the row names an object that exists', async () => {
      const bytes = await picture('#aa5522');

      const [a, b] = await Promise.all([upload(bytes), upload(bytes)]);

      expect([a.status, b.status]).toEqual([200, 200]);
      const stored = await row();
      expect(stored.imageKey).not.toBeNull();
      expect(fake.objects.has(stored.imageKey!)).toBe(true);
    });

    it('never leaves the row naming an object that is gone, whichever of a replacement and a re-send of the current picture lands first', async () => {
      const current = await picture('#aa5522');
      const next = await picture('#2255aa');
      await upload(current).expect(200);

      const results = await Promise.all([upload(next), upload(current)]);

      expect(results.every((result) => result.status === 200 || result.status === 409)).toBe(true);
      const stored = await row();
      expect(fake.objects.has(stored.imageKey!)).toBe(true);
      expect(fake.objects.size).toBe(1);
    });
  });

  describe('a picture from before R2', () => {
    const directory = () => path.join(env.UPLOAD_ROOT, 'products');

    beforeEach(async () => {
      await mkdir(directory(), { recursive: true });
      await writeFile(path.join(directory(), 'legacy.png'), await sharp({ create: { width: 8, height: 8, channels: 3, background: '#000' } }).png().toBuffer());
      await prisma.product.update({ where: { id: productId }, data: { imagePath: '/uploads/products/legacy.png' } });
    });

    it('is still served by the API', async () => {
      await request(app).get('/uploads/products/legacy.png').expect(200);
    });

    it('is left on disk when it is replaced by a picture in R2', async () => {
      const response = await upload(await picture('#aa5522')).expect(200);

      expect(response.body.data.imagePath).toMatch(new RegExp(`^${PUBLIC}/products/`));
      expect((await readFile(path.join(directory(), 'legacy.png'))).byteLength).toBeGreaterThan(0);
    });

    it('is left on disk when it is removed', async () => {
      await request(app).delete(`/api/products/${productId}/image`).set('Cookie', staffCookies).expect(200);

      expect((await row()).imagePath).toBeNull();
      expect((await readFile(path.join(directory(), 'legacy.png'))).byteLength).toBeGreaterThan(0);
    });
  });

  describe('the logo', () => {
    const uploadLogo = (buffer: Buffer, contentType = 'image/png') =>
      request(app).post('/api/business/logo').set('Cookie', adminCookies).attach('logo', buffer, { filename: 'logo.png', contentType });
    const business = () => prisma.business.findFirstOrThrow({ select: { id: true, logoPath: true, logoKey: true } });

    it('is stored in R2 as a PNG under the business, and uploads stay switched on', async () => {
      const response = await uploadLogo(await logoPng('#cc3366')).expect(200);

      const { id, logoPath, logoKey } = await business();
      expect(response.body.data.logoPath).toBe(logoPath);
      expect(logoPath).toMatch(new RegExp(`^${PUBLIC}/business/${id}/logo-[0-9a-f]{12}\\.png$`));
      expect(logoKey).toBe(keyOf(logoPath!));
      expect(fake.objects.get(logoKey!)?.contentType).toBe('image/png');
      expect(response.body.data.uploadsEnabled).toBe(true);
      expect(response.body.data.logoKey).toBeUndefined();
    });

    it('replaces the old one and leaves one object', async () => {
      await uploadLogo(await logoPng('#cc3366')).expect(200);
      await uploadLogo(await logoPng('#33cc66')).expect(200);

      const { logoKey } = await business();
      expect([...fake.objects.keys()]).toEqual([logoKey]);
    });

    it('is cleared by removing it', async () => {
      await uploadLogo(await logoPng('#cc3366')).expect(200);

      const response = await request(app).delete('/api/business/logo').set('Cookie', adminCookies).expect(200);

      expect(response.body.data.logoPath).toBeNull();
      expect(await business()).toMatchObject({ logoPath: null, logoKey: null });
      expect(fake.objects.size).toBe(0);
    });

    it('is refused with a clear message when R2 does not answer, and the old logo stays', async () => {
      await uploadLogo(await logoPng('#cc3366')).expect(200);
      const before = await business();

      fake.failNext(50, 'status500');
      const response = await uploadLogo(await logoPng('#33cc66')).expect(503);

      expect(response.body.error.code).toBe('STORAGE_UNAVAILABLE');
      expect(await business()).toEqual(before);
    });
  });

  it('a banner picture is stored in R2 as a wide WebP, and the same one again is the same object', async () => {
    const send = async () =>
      request(app)
        .post('/api/shop-design/pictures')
        .set('Cookie', adminCookies)
        .attach('picture', await sharp({ create: { width: 3200, height: 1040, channels: 3, background: '#cc3366' } }).png().toBuffer(), { filename: 'eid.png', contentType: 'image/png' })
        .expect(200);
    const { url } = (await send()).body.data;
    expect(url).toMatch(new RegExp(`^${PUBLIC}/banners/[0-9a-f-]{36}/[0-9a-f]{12}\\.webp$`));
    const stored = fake.objects.get(keyOf(url))!;
    expect(stored.contentType).toBe('image/webp');
    expect(await sharp(stored.body).metadata()).toMatchObject({ width: 1600, height: 520 });
    expect((await send()).body.data.url).toBe(url);
    expect(fake.objects.size).toBe(1);
    expect(await prisma.shopPicture.findMany()).toMatchObject([{ url, key: keyOf(url) }]);
  });

  describe('two requests changing the logo at once', () => {
    it('refuses the one that read the logo before the other saved, and takes nothing from the one that won', async () => {
      const uploadLogo = (buffer: Buffer) =>
        request(app).post('/api/business/logo').set('Cookie', adminCookies).attach('logo', buffer, { filename: 'logo.png', contentType: 'image/png' });
      await uploadLogo(await logoPng('#cc3366')).expect(200);
      const before = await prisma.business.findFirstOrThrow({ select: { logoPath: true, logoKey: true } });
      vi.spyOn(prisma.business, 'findUniqueOrThrow').mockResolvedValueOnce({ logoPath: null, logoKey: null } as never);

      const response = await uploadLogo(await logoPng('#33cc66')).expect(409);

      expect(response.body.error.code).toBe('CONFLICT');
      expect(await prisma.business.findFirstOrThrow({ select: { logoPath: true, logoKey: true } })).toEqual(before);
      expect([...fake.objects.keys()]).toEqual([before.logoKey]);
    });
  });

  describe('a document that carries the logo', () => {
    let invoiceId: string;

    beforeEach(async () => {
      const typeId = (await masterData.createCustomerTypeRecord({ name: 'Regular' })).id;
      const customerId = (
        await prisma.customer.create({ data: { code: masterData.customerCodeFixture(), name: 'Ali Traders', typeId } })
      ).id;
      await request(app)
        .post('/api/stock/movements')
        .set('Cookie', adminCookies)
        .send({ productId, movementType: 'OPENING', quantity: '100' })
        .expect(201);
      const created = await request(app)
        .post('/api/invoices')
        .set('Cookie', staffCookies)
        .send({ customerId, items: [{ productId, quantity: '1', unitPrice: '150' }] })
        .expect(201);
      invoiceId = created.body.data.invoice.id;
    });

    const pdf = () => request(app).get(`/api/invoices/${invoiceId}/pdf`).set('Cookie', staffCookies);

    it('reads the logo from R2 and prints', async () => {
      await request(app)
        .post('/api/business/logo')
        .set('Cookie', adminCookies)
        .attach('logo', await logoPng('#112233'), { filename: 'logo.png', contentType: 'image/png' })
        .expect(200);

      const response = await pdf().buffer(true).expect(200);

      expect(response.headers['content-type']).toContain('application/pdf');
      expect(fake.count('GET')).toBeGreaterThanOrEqual(1);
    });

    it('still prints, with the bundled logo, when R2 cannot be reached', async () => {
      await request(app)
        .post('/api/business/logo')
        .set('Cookie', adminCookies)
        .attach('logo', await logoPng('#445566'), { filename: 'logo.png', contentType: 'image/png' })
        .expect(200);

      fake.failNext(50, 'status500');
      const response = await pdf().buffer(true).expect(200);

      expect(response.headers['content-type']).toContain('application/pdf');
    });
  });
});
