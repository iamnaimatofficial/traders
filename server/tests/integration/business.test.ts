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

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

const validSettings = {
  name: 'Naimat Traders',
  address: '12 Market Road, Lahore',
  phone: '+92 300 1234567',
  invoicePrefix: 'NT-',
  currency: 'PKR',
  timezone: 'Asia/Karachi',
  defaultPaymentMethod: 'Cash',
  lowStockThreshold: 5,
  invoiceNote: 'Please check the stock and amount on the spot.',
};

suite('/api/business — settings', () => {
  let app: Express;
  let adminCookies: string[];
  let staffCookies: string[];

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
    adminCookies = await signIn(app, await createTestUser({ role: 'administrator' }));
    staffCookies = await signIn(app, await createTestUser({ role: 'staff' }));
  });

  describe('reading', () => {
    it('requires a session', async () => {
      await request(app).get('/api/business').expect(401);
    });

    it('is readable by Staff — invoices and reports need currency and branding', async () => {
      const response = await request(app).get('/api/business').set('Cookie', staffCookies).expect(200);
      expect(response.body.data.name).toBe('Naimat Traders');
    });

    it('serialises the decimal threshold as a string so precision is not lost', async () => {
      const response = await request(app).get('/api/business').set('Cookie', adminCookies).expect(200);
      expect(typeof response.body.data.lowStockThreshold).toBe('string');
    });
  });

  describe('updating', () => {
    it('persists a full settings payload', async () => {
      const response = await request(app)
        .put('/api/business')
        .set('Cookie', adminCookies)
        .send({ ...validSettings, name: 'Naimat Traders & Sons', currency: 'PKR', lowStockThreshold: 12.5 })
        .expect(200);

      expect(response.body.data).toMatchObject({ name: 'Naimat Traders & Sons', invoicePrefix: 'NT-' });
      expect(response.body.data.lowStockThreshold).toBe('12.5');

      const stored = await prisma.business.findFirstOrThrow();
      expect(stored.name).toBe('Naimat Traders & Sons');
      expect(stored.lowStockThreshold.toString()).toBe('12.5');
    });

    it('stores the SKU switch, which decides what the printed invoice shows', async () => {
      const off = await request(app)
        .put('/api/business')
        .set('Cookie', adminCookies)
        .send({ ...validSettings, invoiceShowSku: false })
        .expect(200);

      expect(off.body.data.invoiceShowSku).toBe(false);
      expect((await prisma.business.findFirstOrThrow()).invoiceShowSku).toBe(false);

      const on = await request(app)
        .put('/api/business')
        .set('Cookie', adminCookies)
        .send({ ...validSettings, invoiceShowSku: true })
        .expect(200);

      expect(on.body.data.invoiceShowSku).toBe(true);
    });

    it('leaves the SKU switch alone when the body does not mention it', async () => {
      // A whole-record PUT from a client built before the field existed. It must
      // not quietly switch codes back on for a shop that turned them off — and
      // it must not be refused either, or that client can no longer save at all.
      await request(app)
        .put('/api/business')
        .set('Cookie', adminCookies)
        .send({ ...validSettings, invoiceShowSku: false })
        .expect(200);

      const response = await request(app)
        .put('/api/business')
        .set('Cookie', adminCookies)
        .send({ ...validSettings, name: 'Renamed By An Older Client' })
        .expect(200);

      expect(response.body.data.name).toBe('Renamed By An Older Client');
      expect(response.body.data.invoiceShowSku).toBe(false);
    });

    it('starts with thermal printing off, and stores the roll and the after-sale switch', async () => {
      const before = await request(app).get('/api/business').set('Cookie', adminCookies).expect(200);
      expect(before.body.data).toMatchObject({ slipPaper: 'OFF', slipAfterSale: false });

      const response = await request(app)
        .put('/api/business')
        .set('Cookie', adminCookies)
        .send({ ...validSettings, slipPaper: 'MM58', slipAfterSale: true })
        .expect(200);

      expect(response.body.data).toMatchObject({ slipPaper: 'MM58', slipAfterSale: true });
      expect(await prisma.business.findFirstOrThrow()).toMatchObject({ slipPaper: 'MM58', slipAfterSale: true });
    });

    it('starts with the barcode scanner off, stores the switch, and leaves it alone when a body does not mention it', async () => {
      const before = await request(app).get('/api/business').set('Cookie', adminCookies).expect(200);
      expect(before.body.data.barcodeScanner).toBe(false);

      const on = await request(app)
        .put('/api/business')
        .set('Cookie', adminCookies)
        .send({ ...validSettings, barcodeScanner: true })
        .expect(200);
      expect(on.body.data.barcodeScanner).toBe(true);
      expect((await prisma.business.findFirstOrThrow()).barcodeScanner).toBe(true);

      // An older screen that knows nothing of the scanner must not switch it off.
      const older = await request(app).put('/api/business').set('Cookie', adminCookies).send(validSettings).expect(200);
      expect(older.body.data.barcodeScanner).toBe(true);

      const refused = await request(app)
        .put('/api/business')
        .set('Cookie', adminCookies)
        .send({ ...validSettings, barcodeScanner: 'yes' })
        .expect(422);
      expect(refused.body.error.details.fieldErrors.barcodeScanner).toBeDefined();
    });

    it('leaves the printer settings alone when the body does not mention them, and refuses an unknown roll', async () => {
      await request(app)
        .put('/api/business')
        .set('Cookie', adminCookies)
        .send({ ...validSettings, slipPaper: 'MM80', slipAfterSale: true })
        .expect(200);

      const older = await request(app).put('/api/business').set('Cookie', adminCookies).send(validSettings).expect(200);
      expect(older.body.data).toMatchObject({ slipPaper: 'MM80', slipAfterSale: true });

      const refused = await request(app)
        .put('/api/business')
        .set('Cookie', adminCookies)
        .send({ ...validSettings, slipPaper: 'MM110' })
        .expect(422);
      expect(refused.body.error.details.fieldErrors.slipPaper).toBeDefined();
    });

    it('rejects Staff — the write is blocked on the server', async () => {
      await request(app).put('/api/business').set('Cookie', staffCookies).send(validSettings).expect(403);
      const stored = await prisma.business.findFirstOrThrow();
      expect(stored.name).toBe('Naimat Traders');
    });

    it('stores the trading time zone, which decides where a reporting day starts', async () => {
      const response = await request(app)
        .put('/api/business')
        .set('Cookie', adminCookies)
        .send({ ...validSettings, timezone: 'Europe/London' })
        .expect(200);

      expect(response.body.data.timezone).toBe('Europe/London');
      expect((await prisma.business.findFirstOrThrow()).timezone).toBe('Europe/London');
    });

    it('rejects a time zone the runtime does not recognise', async () => {
      const response = await request(app)
        .put('/api/business')
        .set('Cookie', adminCookies)
        .send({ ...validSettings, timezone: 'Mars/Olympus_Mons' })
        .expect(422);

      expect(response.body.error.details.fieldErrors.timezone).toBeDefined();
      // The stored value is untouched, so a bad edit cannot silently shift
      // every date-based figure in the system.
      expect((await prisma.business.findFirstOrThrow()).timezone).toBe('Asia/Karachi');
    });

    it('requires a time zone rather than falling back to the server clock', async () => {
      const { timezone, ...withoutTimezone } = validSettings;
      void timezone;

      await request(app).put('/api/business').set('Cookie', adminCookies).send(withoutTimezone).expect(422);
    });

    it('rejects an invoice prefix containing traversal characters', async () => {
      const response = await request(app)
        .put('/api/business')
        .set('Cookie', adminCookies)
        .send({ ...validSettings, invoicePrefix: '../../etc' })
        .expect(422);

      expect(response.body.error.details.fieldErrors.invoicePrefix).toBeDefined();
    });

    it('stores blank optional text as null rather than an empty string', async () => {
      await request(app)
        .put('/api/business')
        .set('Cookie', adminCookies)
        .send({ ...validSettings, address: '   ' })
        .expect(200);

      const stored = await prisma.business.findFirstOrThrow();
      expect(stored.address).toBeNull();
    });

    it('accepts a default customer type that exists and is active', async () => {
      const type = await prisma.customerType.create({ data: { name: 'Wholesale' } });
      const response = await request(app)
        .put('/api/business')
        .set('Cookie', adminCookies)
        .send({ ...validSettings, defaultCustomerTypeId: type.id })
        .expect(200);

      expect(response.body.data.defaultCustomerTypeId).toBe(type.id);
    });

    it('rejects a default customer type that is unknown or inactive', async () => {
      await request(app)
        .put('/api/business')
        .set('Cookie', adminCookies)
        .send({ ...validSettings, defaultCustomerTypeId: '11111111-1111-4111-8111-111111111111' })
        .expect(422);

      const inactive = await prisma.customerType.create({ data: { name: 'Retired', active: false } });
      await request(app)
        .put('/api/business')
        .set('Cookie', adminCookies)
        .send({ ...validSettings, defaultCustomerTypeId: inactive.id })
        .expect(422);

      const stored = await prisma.business.findFirstOrThrow();
      expect(stored.defaultCustomerTypeId).toBeNull();
    });
  });

  describe('logo upload', () => {
    it('stores the logo and records its public path', async () => {
      const response = await request(app)
        .post('/api/business/logo')
        .set('Cookie', adminCookies)
        .attach('logo', PNG, { filename: 'logo.png', contentType: 'image/png' })
        .expect(200);

      expect(response.body.data.logoPath).toMatch(/^\/uploads\/business\/[0-9a-f-]{36}\.png$/);

      const files = await readdir(path.join(env.UPLOAD_ROOT, 'business'));
      expect(files.length).toBeGreaterThan(0);
    });

    it('serves the stored logo over HTTP', async () => {
      const upload = await request(app)
        .post('/api/business/logo')
        .set('Cookie', adminCookies)
        .attach('logo', PNG, { filename: 'logo.png', contentType: 'image/png' })
        .expect(200);

      await request(app).get(upload.body.data.logoPath).expect(200);
    });

    it('removes the previous file when the logo is replaced', async () => {
      await request(app)
        .post('/api/business/logo')
        .set('Cookie', adminCookies)
        .attach('logo', PNG, { filename: 'first.png', contentType: 'image/png' })
        .expect(200);

      await request(app)
        .post('/api/business/logo')
        .set('Cookie', adminCookies)
        .attach('logo', PNG, { filename: 'second.png', contentType: 'image/png' })
        .expect(200);

      const files = await readdir(path.join(env.UPLOAD_ROOT, 'business'));
      expect(files).toHaveLength(1);
    });

    it('rejects a non-image file type', async () => {
      const response = await request(app)
        .post('/api/business/logo')
        .set('Cookie', adminCookies)
        .attach('logo', Buffer.from('#!/bin/sh\nrm -rf /'), { filename: 'payload.sh', contentType: 'application/x-sh' })
        .expect(422);

      expect(response.body.error.message).toMatch(/unsupported file type/i);
    });

    it('rejects a request with no file attached', async () => {
      await request(app).post('/api/business/logo').set('Cookie', adminCookies).expect(422);
    });

    it('rejects Staff', async () => {
      await request(app)
        .post('/api/business/logo')
        .set('Cookie', staffCookies)
        .attach('logo', PNG, { filename: 'logo.png', contentType: 'image/png' })
        .expect(403);
    });

    it('clears the logo and deletes the file', async () => {
      await request(app)
        .post('/api/business/logo')
        .set('Cookie', adminCookies)
        .attach('logo', PNG, { filename: 'logo.png', contentType: 'image/png' })
        .expect(200);

      const response = await request(app).delete('/api/business/logo').set('Cookie', adminCookies).expect(200);
      expect(response.body.data.logoPath).toBeNull();

      const files = await readdir(path.join(env.UPLOAD_ROOT, 'business'));
      expect(files).toHaveLength(0);
    });
  });

  describe('upload directory', () => {
    it('does not expose a directory listing', async () => {
      await request(app).get('/uploads/business/').expect(404);
    });

    it('does not serve files outside the upload root', async () => {
      await request(app).get('/uploads/../.env').expect(404);
      await request(app).get('/uploads/%2e%2e/%2e%2e/.env').expect(404);
    });
  });
});
