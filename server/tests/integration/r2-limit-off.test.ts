import { rm } from 'node:fs/promises';
import request from 'supertest';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { FAKE_BUCKET, startFakeS3 } from '../helpers/fake-s3.js';

/**
 * R2_USAGE_LIMIT_ENABLED=false: nothing is counted and nothing is refused, even
 * with a usage row that would otherwise mean the allowance was long gone.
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
  R2_USAGE_LIMIT_ENABLED: 'false',
  R2_MONTHLY_CLASS_A_LIMIT: '1',
});

const { prisma } = await import('../../src/config/prisma.js');
const { env } = await import('../../src/config/env.js');
const { usageMonth, r2Usage } = await import('../../src/modules/storage/r2-usage.js');
const database = await import('../helpers/database.js');
const masterData = await import('../helpers/master-data.js');

const suite = database.databaseAvailable ? describe : describe.skip;
if (!database.databaseAvailable) console.warn(database.SKIP_REASON);

const picture = (colour: string) =>
  sharp({ create: { width: 800, height: 600, channels: 3, background: colour } }).jpeg().toBuffer();

suite('pictures with the monthly limit switched off', () => {
  let app: Express;
  let staffCookies: string[];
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
    await database.resetDatabase();
    // Far past the limit of 1, if there were one.
    await prisma.storageUsage.create({ data: { month: usageMonth(new Date()), classA: 999, classB: 999 } });
    await database.createBusinessRecord();
    staffCookies = await database.signIn(app, await database.createTestUser({ role: 'staff' }));
    const categoryId = (await masterData.createCategoryRecord({ name: 'Grains' })).id;
    productId = (await masterData.createProductRecord(categoryId, { name: 'Rice', sku: 'RICE' })).id;
  });

  it('has no limiter at all', () => {
    expect(env.R2?.usage.enabled).toBe(false);
    expect(r2Usage()).toBeNull();
  });

  it('stores pictures and counts nothing', async () => {
    await request(app)
      .post(`/api/products/${productId}/image`)
      .set('Cookie', staffCookies)
      .attach('image', await picture('#aa5522'), { filename: 'rice.jpg', contentType: 'image/jpeg' })
      .expect(200);

    expect(fake.count('PUT')).toBe(1);
    const usage = await prisma.storageUsage.findUniqueOrThrow({ where: { month: usageMonth(new Date()) } });
    expect(usage).toMatchObject({ classA: 999, classB: 999 });
  });

  it('keeps showing pictures that live in R2', async () => {
    await request(app)
      .post(`/api/products/${productId}/image`)
      .set('Cookie', staffCookies)
      .attach('image', await picture('#2255aa'), { filename: 'rice.jpg', contentType: 'image/jpeg' })
      .expect(200);

    const response = await request(app).get(`/api/products/${productId}`).set('Cookie', staffCookies).expect(200);
    expect(response.body.data.imagePath).toMatch(new RegExp(`^${PUBLIC}/products/${productId}/`));
  });
});
