import type { Express } from 'express';
import request from 'supertest';
import { PaymentPartyType } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { countPages } from '../../src/modules/documents/pdf.js';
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

/**
 * Recovery routes and the collector's challan.
 *
 * The figure that matters is the outstanding balance, and it has one
 * derivation. These tests exist mostly to prove the sheet agrees with the
 * ledger it is drawn from — including under the join shapes that would quietly
 * inflate it.
 */
suite('recovery areas and challan', () => {
  let app: Express;
  let adminCookies: string[];
  let staffCookies: string[];
  let adminId: string;
  let typeId: string;
  let categoryId: string;
  let riceId: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });

  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    const admin = await createTestUser({ role: 'administrator' });
    adminId = admin.id;
    adminCookies = await signIn(app, admin);
    staffCookies = await signIn(app, await createTestUser({ role: 'staff' }));

    typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
    categoryId = (await createCategoryRecord({ name: 'Grains' })).id;
    riceId = (await createProductRecord(categoryId, { name: 'Basmati Rice 5kg', sku: 'RICE-5KG' })).id;
  });

  const createArea = (body: Record<string, unknown>, cookies = adminCookies) =>
    request(app).post('/api/recovery-areas').set('Cookie', cookies).send(body);

  const createCustomer = (body: Record<string, unknown>) =>
    request(app).post('/api/customers').set('Cookie', adminCookies).send(body);

  const challan = (areaId: string, cookies = staffCookies) =>
    request(app).get(`/api/recovery/challan?areaId=${areaId}`).set('Cookie', cookies);

  /** Puts stock on the shelf, then sells it on credit so a balance exists. */
  const sellOnCredit = async (customerId: string, quantity: string, unitPrice: string) => {
    await request(app)
      .post('/api/stock/movements')
      .set('Cookie', adminCookies)
      .send({ productId: riceId, movementType: 'OPENING', quantity })
      .expect(201);

    return request(app)
      .post('/api/invoices')
      .set('Cookie', adminCookies)
      .send({ customerId, items: [{ productId: riceId, quantity, unitPrice }] })
      .expect(201);
  };

  describe('areas', () => {
    it('requires a session, and lets Staff read but not write', async () => {
      await request(app).get('/api/recovery-areas').expect(401);
      await request(app).get('/api/recovery-areas').set('Cookie', staffCookies).expect(200);
      await createArea({ name: 'Iqbal Town', routeDay: 'MONDAY' }, staffCookies).expect(403);
    });

    it('creates an area with its day and reports how many customers are on it', async () => {
      const created = await createArea({ name: '  Iqbal Town  ', routeDay: 'MONDAY' }).expect(201);
      expect(created.body.data).toMatchObject({
        name: 'Iqbal Town',
        routeDay: 'MONDAY',
        active: true,
        customerCount: 0,
      });

      await createCustomer({ name: 'Naimat Store', typeId, areaId: created.body.data.id }).expect(201);

      const detail = await request(app)
        .get(`/api/recovery-areas/${created.body.data.id}`)
        .set('Cookie', staffCookies)
        .expect(200);
      expect(detail.body.data.customerCount).toBe(1);
    });

    it('rejects a duplicate name whatever its case, and an invalid day', async () => {
      await createArea({ name: 'Iqbal Town', routeDay: 'MONDAY' }).expect(201);

      const duplicate = await createArea({ name: 'iqbal town', routeDay: 'FRIDAY' }).expect(409);
      expect(duplicate.body.error.details.fieldErrors.name).toBeDefined();

      await createArea({ name: 'Cantt', routeDay: 'FUNDAY' }).expect(422);
    });

    it('filters the list by route day', async () => {
      await createArea({ name: 'Iqbal Town', routeDay: 'MONDAY' }).expect(201);
      await createArea({ name: 'Cantt', routeDay: 'FRIDAY' }).expect(201);

      const monday = await request(app)
        .get('/api/recovery-areas?routeDay=MONDAY')
        .set('Cookie', staffCookies)
        .expect(200);
      expect(monday.body.data.map((row: { name: string }) => row.name)).toEqual(['Iqbal Town']);
    });

    it('deactivates an area without moving the customers already on it', async () => {
      const area = (await createArea({ name: 'Iqbal Town', routeDay: 'MONDAY' }).expect(201)).body.data;
      const customer = (await createCustomer({ name: 'Naimat Store', typeId, areaId: area.id }).expect(201)).body.data;

      await request(app)
        .patch(`/api/recovery-areas/${area.id}`)
        .set('Cookie', adminCookies)
        .send({ active: false })
        .expect(200);

      const stored = await prisma.customer.findUniqueOrThrow({ where: { id: customer.id } });
      expect(stored.areaId).toBe(area.id);

      // …but it can no longer be newly assigned.
      const refused = await createCustomer({ name: 'Late Shop', typeId, areaId: area.id }).expect(422);
      expect(refused.body.error.details.fieldErrors.areaId).toBeDefined();
    });
  });

  describe('assigning customers', () => {
    it('assigns an area on create, moves it on edit, and clears it with null', async () => {
      const monday = (await createArea({ name: 'Iqbal Town', routeDay: 'MONDAY' }).expect(201)).body.data;
      const friday = (await createArea({ name: 'Cantt', routeDay: 'FRIDAY' }).expect(201)).body.data;

      const created = await createCustomer({ name: 'Naimat Store', typeId, areaId: monday.id }).expect(201);
      expect(created.body.data).toMatchObject({
        areaId: monday.id,
        area: { id: monday.id, name: 'Iqbal Town', routeDay: 'MONDAY' },
      });

      const moved = await request(app)
        .patch(`/api/customers/${created.body.data.id}`)
        .set('Cookie', adminCookies)
        .send({ areaId: friday.id })
        .expect(200);
      expect(moved.body.data.area).toMatchObject({ name: 'Cantt', routeDay: 'FRIDAY' });

      const cleared = await request(app)
        .patch(`/api/customers/${created.body.data.id}`)
        .set('Cookie', adminCookies)
        .send({ areaId: null })
        .expect(200);
      expect(cleared.body.data.areaId).toBeNull();
      expect(cleared.body.data.area).toBeNull();
    });

    it('finds the customers no round covers', async () => {
      const area = (await createArea({ name: 'Iqbal Town', routeDay: 'MONDAY' }).expect(201)).body.data;
      await createCustomer({ name: 'On A Round', typeId, areaId: area.id }).expect(201);
      await createCustomer({ name: 'Unrouted Shop', typeId }).expect(201);

      const none = await request(app).get('/api/customers?areaId=none').set('Cookie', staffCookies).expect(200);
      expect(none.body.data.map((row: { name: string }) => row.name)).toEqual(['Unrouted Shop']);
    });
  });

  describe('the challan', () => {
    it('lists only the customers on the area who owe money, by name', async () => {
      const area = (await createArea({ name: 'Iqbal Town', routeDay: 'MONDAY' }).expect(201)).body.data;
      const other = (await createArea({ name: 'Cantt', routeDay: 'FRIDAY' }).expect(201)).body.data;

      const owing = (
        await createCustomer({ name: 'Zeta Store', typeId, areaId: area.id, openingBalance: '5000' }).expect(201)
      ).body.data;
      const alsoOwing = (
        await createCustomer({ name: 'Alpha Store', typeId, areaId: area.id, openingBalance: '1500' }).expect(201)
      ).body.data;
      // Settled: on the round, but nothing to collect.
      await createCustomer({ name: 'Settled Store', typeId, areaId: area.id }).expect(201);
      // Owes, but on a different round.
      await createCustomer({ name: 'Other Area', typeId, areaId: other.id, openingBalance: '9000' }).expect(201);
      // Owes, but on no round at all.
      await createCustomer({ name: 'Unrouted', typeId, openingBalance: '7000' }).expect(201);

      const response = await challan(area.id).expect(200);

      expect(response.body.data.area).toMatchObject({ name: 'Iqbal Town', routeDay: 'MONDAY' });
      expect(response.body.data.lines.map((line: { name: string }) => line.name)).toEqual([
        'Alpha Store',
        'Zeta Store',
      ]);
      expect(response.body.data.lines[0]).toMatchObject({ index: 1, customerId: alsoOwing.id, balance: '1500' });
      expect(response.body.data.lines[1]).toMatchObject({ index: 2, customerId: owing.id, balance: '5000' });
      expect(response.body.data).toMatchObject({ customerCount: 2, totalOutstanding: '6500' });
    });

    it('excludes an inactive customer, and one whose account is in advance', async () => {
      const area = (await createArea({ name: 'Iqbal Town', routeDay: 'MONDAY' }).expect(201)).body.data;

      const inactive = (
        await createCustomer({ name: 'Closed Shop', typeId, areaId: area.id, openingBalance: '4000' }).expect(201)
      ).body.data;
      await request(app)
        .patch(`/api/customers/${inactive.id}`)
        .set('Cookie', adminCookies)
        .send({ active: false })
        .expect(200);

      const inAdvance = (await createCustomer({ name: 'Paid Ahead', typeId, areaId: area.id }).expect(201)).body.data;
      await request(app)
        .post('/api/payments')
        .set('Cookie', adminCookies)
        .send({
          partyType: PaymentPartyType.CUSTOMER,
          customerId: inAdvance.id,
          amount: '2000',
          paymentMethod: 'Cash',
        })
        .expect(201);

      const response = await challan(area.id).expect(200);
      expect(response.body.data.lines).toEqual([]);
      expect(response.body.data).toMatchObject({ customerCount: 0, totalOutstanding: '0' });
    });

    it('reports the balance from the ledger, not inflated by how many payments there are', async () => {
      // The regression this guards: joining Payment beside CustomerTransaction
      // to find the last payment date multiplies every ledger row by every
      // payment row, and the balance comes back as a multiple of itself.
      const area = (await createArea({ name: 'Iqbal Town', routeDay: 'MONDAY' }).expect(201)).body.data;
      const customer = (
        await createCustomer({ name: 'Many Payments', typeId, areaId: area.id, openingBalance: '10000' }).expect(201)
      ).body.data;

      for (const amount of ['1000', '2000', '500']) {
        await request(app)
          .post('/api/payments')
          .set('Cookie', adminCookies)
          .send({ partyType: PaymentPartyType.CUSTOMER, customerId: customer.id, amount, paymentMethod: 'Cash' })
          .expect(201);
      }

      const response = await challan(area.id).expect(200);

      // 10,000 opening − 3,500 paid. Three payments and four ledger rows: a
      // fan-out would report 26,000 here.
      expect(response.body.data.lines).toHaveLength(1);
      expect(response.body.data.lines[0].balance).toBe('6500');
      expect(response.body.data.totalOutstanding).toBe('6500');

      // And it agrees with the credits screen, which reads the same ledger.
      const credits = await request(app)
        .get('/api/credits/customers?balance=owing')
        .set('Cookie', adminCookies)
        .expect(200);
      const row = credits.body.data.find((entry: { partyId: string }) => entry.partyId === customer.id);
      expect(row.balance).toBe('6500');
    });

    it('carries the date of the most recent payment, and says so when there has never been one', async () => {
      const area = (await createArea({ name: 'Iqbal Town', routeDay: 'MONDAY' }).expect(201)).body.data;

      const paid = (
        await createCustomer({ name: 'Aa Paid Once', typeId, areaId: area.id, openingBalance: '9000' }).expect(201)
      ).body.data;
      await createCustomer({ name: 'Bb Never Paid', typeId, areaId: area.id, openingBalance: '3000' }).expect(201);

      await request(app)
        .post('/api/payments')
        .set('Cookie', adminCookies)
        .send({
          partyType: PaymentPartyType.CUSTOMER,
          customerId: paid.id,
          amount: '1000',
          paymentMethod: 'Cash',
          date: '2026-08-20T09:00:00.000Z',
        })
        .expect(201);
      await request(app)
        .post('/api/payments')
        .set('Cookie', adminCookies)
        .send({
          partyType: PaymentPartyType.CUSTOMER,
          customerId: paid.id,
          amount: '500',
          paymentMethod: 'Cash',
          date: '2026-09-01T09:00:00.000Z',
        })
        .expect(201);

      const response = await challan(area.id).expect(200);
      const [first, second] = response.body.data.lines;

      // The latest of the two, not the first or the sum.
      expect(String(first.lastPaymentAt)).toContain('2026-09-01');
      expect(second.lastPaymentAt).toBeNull();
    });

    it('counts money taken at the counter with a sale as a payment', async () => {
      const area = (await createArea({ name: 'Iqbal Town', routeDay: 'MONDAY' }).expect(201)).body.data;
      const customer = (await createCustomer({ name: 'Counter Shop', typeId, areaId: area.id }).expect(201)).body.data;

      await request(app)
        .post('/api/stock/movements')
        .set('Cookie', adminCookies)
        .send({ productId: riceId, movementType: 'OPENING', quantity: '100' })
        .expect(201);
      await request(app)
        .post('/api/invoices')
        .set('Cookie', adminCookies)
        .send({
          customerId: customer.id,
          items: [{ productId: riceId, quantity: '4', unitPrice: '1000' }],
          paidAmount: '1500',
        })
        .expect(201);

      const response = await challan(area.id).expect(200);
      // 4,000 sold, 1,500 taken at the counter.
      expect(response.body.data.lines[0]).toMatchObject({ balance: '2500' });
      expect(response.body.data.lines[0].lastPaymentAt).not.toBeNull();
    });

    it('rejects an unknown or malformed area', async () => {
      await request(app)
        .get('/api/recovery/challan?areaId=99999999-9999-4999-8999-999999999999')
        .set('Cookie', staffCookies)
        .expect(404);
      await request(app).get('/api/recovery/challan?areaId=nonsense').set('Cookie', staffCookies).expect(422);
      await request(app).get('/api/recovery/challan').set('Cookie', staffCookies).expect(422);
    });

    it('does not ship the logo bytes to the screen', async () => {
      const area = (await createArea({ name: 'Iqbal Town', routeDay: 'MONDAY' }).expect(201)).body.data;
      const response = await challan(area.id).expect(200);
      expect(response.body.data.business).not.toHaveProperty('logo');
      expect(response.body.data.business).toMatchObject({ currency: 'PKR' });
    });
  });

  describe('the PDF', () => {
    const fetchPdf = (url: string, cookies = staffCookies) =>
      request(app)
        .get(url)
        .set('Cookie', cookies)
        .buffer(true)
        .parse((res, callback) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => callback(null, Buffer.concat(chunks)));
        });

    it('renders a complete one-page A4 sheet, inline by default', async () => {
      const area = (await createArea({ name: 'Iqbal Town', routeDay: 'MONDAY' }).expect(201)).body.data;
      await createCustomer({ name: 'Naimat Store', typeId, areaId: area.id, openingBalance: '5000' }).expect(201);

      const response = await fetchPdf(`/api/recovery/challan/pdf?areaId=${area.id}`).expect(200);
      const body = response.body as Buffer;

      expect(response.headers['content-type']).toContain('application/pdf');
      expect(response.headers['content-disposition']).toContain('inline');
      expect(response.headers['content-disposition']).toContain('recovery-challan-iqbal-town.pdf');
      expect(body.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      expect(body.subarray(-8).toString('latin1')).toContain('%%EOF');
      expect(countPages(body)).toBe(1);
    });

it('delivers the same sheet as base64 JSON, which a download manager cannot claim', async () => {
      // The IDM defect. Its "advanced browser integration" hooks the network
      // layer and takes any response typed `application/pdf` — from a `fetch()`
      // as readily as from a navigation, inline or attachment alike — answering
      // the page with `204 Intercepted by the IDM Advanced Integration` and an
      // empty body. Nothing the request sends opts out, because the decision is
      // made on the response. JSON is not a file type, so there is nothing to
      // match on and the bytes arrive intact.
      const area = (await createArea({ name: 'Iqbal Town', routeDay: 'MONDAY' }).expect(201)).body.data;
      await createCustomer({ name: 'Naimat Store', typeId, areaId: area.id, openingBalance: '5000' }).expect(201);

      const binary = await fetchPdf(`/api/recovery/challan/pdf?areaId=${area.id}`).expect(200);

      const encoded = await request(app)
        .get(`/api/recovery/challan/pdf?areaId=${area.id}&encoding=base64`)
        .set('Cookie', staffCookies)
        .expect(200);

      // No file content type on the wire — that is the whole point.
      expect(encoded.headers['content-type']).toContain('application/json');
      expect(encoded.headers['content-disposition']).toBeUndefined();

      expect(encoded.body.data).toMatchObject({
        filename: 'recovery-challan-iqbal-town.pdf',
        contentType: 'application/pdf',
      });

      // And it is the same document. Not compared byte for byte: each render
      // stamps its own generation time, so two renders of one sheet legitimately
      // differ by a few bytes. Same page count and same size to within that.
      const rebuilt = Buffer.from(encoded.body.data.data as string, 'base64');
      expect(rebuilt.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      expect(rebuilt.subarray(-8).toString('latin1')).toContain('%%EOF');
      expect(countPages(rebuilt)).toBe(1);
      expect(Math.abs(rebuilt.length - (binary.body as Buffer).length)).toBeLessThan(64);
    });

    it('offers the same sheet as an attachment for a till with no printer', async () => {
      const area = (await createArea({ name: 'Iqbal Town', routeDay: 'MONDAY' }).expect(201)).body.data;

      const response = await fetchPdf(`/api/recovery/challan/pdf?areaId=${area.id}&download=true`).expect(200);
      expect(response.headers['content-disposition']).toContain('attachment');
    });

    it('paginates a long round rather than running off the page', async () => {
      const area = (await createArea({ name: 'Iqbal Town', routeDay: 'MONDAY' }).expect(201)).body.data;

      for (let index = 0; index < 40; index += 1) {
        await createCustomer({
          name: `Customer ${String(index).padStart(2, '0')} With A Fairly Long Trading Name`,
          typeId,
          areaId: area.id,
          address: 'Shop 12, Main Bazaar Road, Near the Clock Tower, Dera Ismail Khan',
          openingBalance: '1000',
        }).expect(201);
      }

      const response = await fetchPdf(`/api/recovery/challan/pdf?areaId=${area.id}`).expect(200);
      const pages = countPages(response.body as Buffer);
      expect(pages).toBeGreaterThan(1);
      // Forty rows overflow one page but nowhere near five.
      expect(pages).toBeLessThanOrEqual(4);
    });

    it('renders an area with nobody owing, rather than failing', async () => {
      const area = (await createArea({ name: 'Empty Round', routeDay: 'SUNDAY' }).expect(201)).body.data;
      const response = await fetchPdf(`/api/recovery/challan/pdf?areaId=${area.id}`).expect(200);
      expect(countPages(response.body as Buffer)).toBe(1);
    });
  });

  describe('phase gate — the sheet traces to the ledger', () => {
    it('totals exactly what the customer transactions say', async () => {
      const area = (await createArea({ name: 'Iqbal Town', routeDay: 'MONDAY' }).expect(201)).body.data;
      const customer = (
        await createCustomer({ name: 'Reconcile Ltd', typeId, areaId: area.id, openingBalance: '2500' }).expect(201)
      ).body.data;

      await sellOnCredit(customer.id, '3', '1200');

      const response = await challan(area.id).expect(200);
      const ledger = await prisma.customerTransaction.aggregate({
        where: { customerId: customer.id },
        _sum: { amount: true },
      });

      expect(response.body.data.lines[0].balance).toBe(ledger._sum.amount?.toString());
      expect(response.body.data.totalOutstanding).toBe(ledger._sum.amount?.toString());
      expect(adminId).toBeTruthy();
    });
  });
});
