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

  const challan = (areaIds: string, cookies = staffCookies) =>
    request(app).get(`/api/recovery/challan?areaIds=${areaIds}`).set('Cookie', cookies);

  /**
   * The one sheet in a single-round response.
   *
   * A challan is a stack of sheets now, even when the stack is one deep. These
   * tests are about what goes on a sheet, so they reach past the stack; the
   * stacking itself is covered separately below.
   */
  const only = (response: { body: { data: { sheets: unknown[] } } }) =>
    response.body.data.sheets[0] as {
      area: { id: string; name: string; routeDay: string };
      orderBookerNames: string[];
      lines: {
        index: number;
        name: string;
        customerId: string;
        balance: string;
        code: string;
        lastPaymentAt: string | null;
        lastPaymentAmount: string | null;
        lastSaleAt: string | null;
        lastSaleAmount: string | null;
      }[];
      customerCount: number;
      totalOutstanding: string;
    };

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

      expect(only(response).area).toMatchObject({ name: 'Iqbal Town', routeDay: 'MONDAY' });
      expect(only(response).lines.map((line: { name: string }) => line.name)).toEqual([
        'Alpha Store',
        'Zeta Store',
      ]);
      expect(only(response).lines[0]).toMatchObject({ index: 1, customerId: alsoOwing.id, balance: '1500' });
      expect(only(response).lines[1]).toMatchObject({ index: 2, customerId: owing.id, balance: '5000' });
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
      expect(only(response).lines).toEqual([]);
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
      expect(only(response).lines).toHaveLength(1);
      expect(only(response).lines[0]!.balance).toBe('6500');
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
      const [first, second] = only(response).lines;

      // The latest of the two, not the first or the sum.
      expect(String(first!.lastPaymentAt)).toContain('2026-09-01');
      expect(second!.lastPaymentAt).toBeNull();
      // The amount is the one paid on that day (500), not the larger earlier one
      // and not a total of the two.
      expect(first!.lastPaymentAmount).toBe('500');
      expect(second!.lastPaymentAmount).toBeNull();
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
      expect(only(response).lines[0]).toMatchObject({ balance: '2500' });
      expect(only(response).lines[0]!.lastPaymentAt).not.toBeNull();
    });

    describe('the last sale', () => {
      const sale = (customerId: string, unitPrice: string) =>
        request(app)
          .post('/api/invoices')
          .set('Cookie', adminCookies)
          .send({ customerId, items: [{ productId: riceId, quantity: '10', unitPrice }] })
          .expect(201);

      const dated = (invoice: { body: { data: { invoice: { id: string } } } }, when: string) =>
        prisma.invoice.update({ where: { id: invoice.body.data.invoice.id }, data: { date: new Date(when) } });

      const withStock = () =>
        request(app)
          .post('/api/stock/movements')
          .set('Cookie', adminCookies)
          .send({ productId: riceId, movementType: 'OPENING', quantity: '100' })
          .expect(201);

      it('is the date of the latest sale that stands, not the latest one raised', async () => {
        const area = (await createArea({ name: 'Iqbal Town', routeDay: 'MONDAY' }).expect(201)).body.data;
        const customer = (await createCustomer({ name: 'Ali Traders', typeId, areaId: area.id }).expect(201)).body.data;
        await withStock();

        await dated(await sale(customer.id, '1000'), '2026-08-10T09:00:00Z');
        await dated(await sale(customer.id, '1200'), '2026-09-05T09:00:00Z');
        const cancelled = await sale(customer.id, '900');
        await dated(cancelled, '2026-09-20T09:00:00Z');
        await request(app)
          .post(`/api/invoices/${cancelled.body.data.invoice.id}/cancel`)
          .set('Cookie', adminCookies)
          .send({ reason: 'Customer changed their mind' })
          .expect(200);

        const [line] = only(await challan(area.id).expect(200)).lines;

        // 20 September was cancelled, so the collector must not be told the
        // customer bought on the 20th: that sale did not happen.
        expect(String(line!.lastSaleAt)).toContain('2026-09-05');
        // Two standing sales, 10,000 and 12,000. A second correlated value on the
        // same query must not multiply the ledger sum; this is the balance as it
        // was before the column existed.
        expect(line!.balance).toBe('22000');
        // The amount belongs to that same sale (10 × 1,200), not the cancelled
        // 900 one or the largest.
        expect(line!.lastSaleAmount).toBe('12000');
        expect(line!.code).toMatch(/^C-\d+$/);
      });

      it('is null for a customer with a balance and no sale on record', async () => {
        const area = (await createArea({ name: 'Iqbal Town', routeDay: 'MONDAY' }).expect(201)).body.data;
        // A balance carried in from older books: owed, but never sold to here.
        await createCustomer({ name: 'Old Books', typeId, areaId: area.id, openingBalance: '2000' }).expect(201);

        const [line] = only(await challan(area.id).expect(200)).lines;

        expect(line).toMatchObject({ balance: '2000', lastSaleAt: null, lastSaleAmount: null });
      });
    });

    it('rejects an unknown or malformed area', async () => {
      await request(app)
        .get('/api/recovery/challan?areaIds=99999999-9999-4999-8999-999999999999')
        .set('Cookie', staffCookies)
        .expect(404);
      await request(app).get('/api/recovery/challan?areaIds=nonsense').set('Cookie', staffCookies).expect(422);
      await request(app).get('/api/recovery/challan?routeDays=FUNDAY').set('Cookie', staffCookies).expect(422);
    });

    it('covers every active round when nothing is asked for', async () => {
      // No filter means "the lot", not "nothing". A manager printing the week
      // should not have to name seven days to get them.
      await createArea({ name: 'Iqbal Town', routeDay: 'MONDAY' }).expect(201);
      await createArea({ name: 'Model Town', routeDay: 'TUESDAY' }).expect(201);
      const retired = (await createArea({ name: 'Old Round', routeDay: 'FRIDAY' }).expect(201)).body.data;
      await request(app)
        .patch(`/api/recovery-areas/${retired.id}`)
        .set('Cookie', adminCookies)
        .send({ active: false })
        .expect(200);

      const response = await request(app).get('/api/recovery/challan').set('Cookie', staffCookies).expect(200);

      // The retired round is configuration that has been put away; its
      // customers keep their balances and appear on whichever round they move
      // to, but it is not something anyone is sent out to walk.
      expect(response.body.data.sheets.map((sheet: { area: { name: string } }) => sheet.area.name)).toEqual([
        'Iqbal Town',
        'Model Town',
      ]);
    });

    it('narrows to the days asked for, and to named rounds within them', async () => {
      const monday = (await createArea({ name: 'Iqbal Town', routeDay: 'MONDAY' }).expect(201)).body.data;
      await createArea({ name: 'Model Town', routeDay: 'TUESDAY' }).expect(201);
      const alsoTuesday = (await createArea({ name: 'Shad Bagh', routeDay: 'TUESDAY' }).expect(201)).body.data;

      const tuesday = await request(app)
        .get('/api/recovery/challan?routeDays=TUESDAY')
        .set('Cookie', staffCookies)
        .expect(200);
      expect(tuesday.body.data.sheets.map((sheet: { area: { name: string } }) => sheet.area.name)).toEqual([
        'Model Town',
        'Shad Bagh',
      ]);

      // Days come back in the order the week is walked, not alphabetically.
      const both = await request(app)
        .get('/api/recovery/challan?routeDays=MONDAY,TUESDAY')
        .set('Cookie', staffCookies)
        .expect(200);
      expect(both.body.data.sheets.map((sheet: { area: { name: string } }) => sheet.area.name)).toEqual([
        'Iqbal Town',
        'Model Town',
        'Shad Bagh',
      ]);

      // Hand-picked rounds, given as a repeated parameter this time.
      const picked = await request(app)
        .get(`/api/recovery/challan?areaIds=${monday.id}&areaIds=${alsoTuesday.id}`)
        .set('Cookie', staffCookies)
        .expect(200);
      expect(picked.body.data.sheets.map((sheet: { area: { name: string } }) => sheet.area.name)).toEqual([
        'Iqbal Town',
        'Shad Bagh',
      ]);

      // Both filters apply, so a round outside the chosen day drops out.
      const contradictory = await request(app)
        .get(`/api/recovery/challan?routeDays=TUESDAY&areaIds=${monday.id}`)
        .set('Cookie', staffCookies)
        .expect(200);
      expect(contradictory.body.data.sheets).toHaveLength(0);
    });

    it('adds the rounds up across the whole stack', async () => {
      const first = (await createArea({ name: 'Iqbal Town', routeDay: 'MONDAY' }).expect(201)).body.data;
      const second = (await createArea({ name: 'Model Town', routeDay: 'TUESDAY' }).expect(201)).body.data;
      await createCustomer({ name: 'Owes On One', typeId, areaId: first.id, openingBalance: '4000' }).expect(201);
      await createCustomer({ name: 'Owes On Two', typeId, areaId: second.id, openingBalance: '2500' }).expect(201);

      const response = await request(app).get('/api/recovery/challan').set('Cookie', staffCookies).expect(200);

      expect(response.body.data.sheets[0]).toMatchObject({ customerCount: 1, totalOutstanding: '4000' });
      expect(response.body.data.sheets[1]).toMatchObject({ customerCount: 1, totalOutstanding: '2500' });
      expect(response.body.data).toMatchObject({ customerCount: 2, totalOutstanding: '6500' });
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

      const response = await fetchPdf(`/api/recovery/challan/pdf?areaIds=${area.id}`).expect(200);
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

      const binary = await fetchPdf(`/api/recovery/challan/pdf?areaIds=${area.id}`).expect(200);

      const encoded = await request(app)
        .get(`/api/recovery/challan/pdf?areaIds=${area.id}&encoding=base64`)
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

      const response = await fetchPdf(`/api/recovery/challan/pdf?areaIds=${area.id}&download=true`).expect(200);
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

      const response = await fetchPdf(`/api/recovery/challan/pdf?areaIds=${area.id}`).expect(200);
      const pages = countPages(response.body as Buffer);
      expect(pages).toBeGreaterThan(1);
      // Forty rows overflow one page but nowhere near five.
      expect(pages).toBeLessThanOrEqual(4);
    });

    it('renders an area with nobody owing, rather than failing', async () => {
      const area = (await createArea({ name: 'Empty Round', routeDay: 'SUNDAY' }).expect(201)).body.data;
      const response = await fetchPdf(`/api/recovery/challan/pdf?areaIds=${area.id}`).expect(200);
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

      expect(only(response).lines[0]!.balance).toBe(ledger._sum.amount?.toString());
      expect(response.body.data.totalOutstanding).toBe(ledger._sum.amount?.toString());
      expect(adminId).toBeTruthy();
    });
  });
});
