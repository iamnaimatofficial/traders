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
import { createCategoryRecord, createCustomerTypeRecord, createProductRecord } from '../helpers/master-data.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/** The width of the PDF's page, in millimetres. */
const pageWidthMm = (pdf: Buffer): number => {
  const box = /\/MediaBox \[([^\]]+)\]/.exec(pdf.toString('latin1'))?.[1]?.trim().split(/\s+/).map(Number);
  return ((box?.[2] ?? 0) * 25.4) / 72;
};

/** An invoice printed on a thermal printer's roll, from a real sale. */
suite('GET /api/invoices/:id/slip', () => {
  let app: Express;
  let adminCookies: string[];
  let staffCookies: string[];
  let invoiceId: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });

  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    adminCookies = await signIn(app, await createTestUser({ role: 'administrator' }));
    staffCookies = await signIn(app, await createTestUser({ name: 'Sara', role: 'staff' }));

    const typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
    const categoryId = (await createCategoryRecord({ name: 'Snacks' })).id;
    const productId = (await createProductRecord(categoryId, { name: 'Spicy Nimko', sku: 'WOOW-SN-001' })).id;
    await request(app)
      .post('/api/stock/movements')
      .set('Cookie', adminCookies)
      .send({ productId, movementType: 'OPENING', quantity: '100' })
      .expect(201);
    const customer = await request(app)
      .post('/api/customers')
      .set('Cookie', staffCookies)
      .send({ name: 'Ali Traders', typeId })
      .expect(201);
    const sale = await request(app)
      .post('/api/invoices')
      .set('Cookie', staffCookies)
      .send({ customerId: customer.body.data.id, items: [{ productId, quantity: '10', unitPrice: '240' }], paidAmount: '1000' })
      .expect(201);
    invoiceId = sale.body.data.invoice.id;
  });

  const slip = (query = '', cookies = staffCookies) =>
    request(app)
      .get(`/api/invoices/${invoiceId}/slip${query}`)
      .set('Cookie', cookies)
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      });

  it('prints the sale on the roll set in Business settings, to show in the print preview', async () => {
    await prisma.business.updateMany({ data: { slipPaper: 'MM58' } });

    const response = await slip().expect(200);

    expect(response.headers['content-type']).toContain('application/pdf');
    expect(response.headers['content-disposition']).toMatch(/^inline; filename="invoice-NT-000001-slip\.pdf"/);
    const pdf = response.body as Buffer;
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pageWidthMm(pdf)).toBeCloseTo(58, 1);
  });

  it('prints on the 80 mm roll when thermal printing is off, and on the roll asked for', async () => {
    expect(pageWidthMm((await slip().expect(200)).body as Buffer)).toBeCloseTo(80, 1);

    await prisma.business.updateMany({ data: { slipPaper: 'MM80' } });
    expect(pageWidthMm((await slip('?paper=58').expect(200)).body as Buffer)).toBeCloseTo(58, 1);
  });

  it('downloads it, as text for a download manager when asked', async () => {
    const saved = await slip('?download=true').expect(200);
    expect(saved.headers['content-disposition']).toMatch(/^attachment/);

    const encoded = JSON.parse(((await slip('?encoding=base64').expect(200)).body as Buffer).toString()).data;
    expect(encoded).toMatchObject({ filename: 'invoice-NT-000001-slip.pdf', contentType: 'application/pdf' });
    expect(Buffer.from(encoded.data, 'base64').subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('is for those who may see the invoice, and refuses a roll it cannot print', async () => {
    const viewer = await prisma.role.create({ data: { slug: 'no-invoices', name: 'No invoices', permissions: { create: [{ permission: 'stock.view' }] } } });
    const outsider = await signIn(app, await createTestUser({ roleId: viewer.id }));

    await request(app).get(`/api/invoices/${invoiceId}/slip`).expect(401);
    await slip('', outsider).expect(403);
    await slip('?paper=110').expect(422);
    await request(app)
      .get('/api/invoices/99999999-9999-4999-8999-999999999999/slip')
      .set('Cookie', staffCookies)
      .expect(404);
  });
});
