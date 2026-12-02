import type { Express } from 'express';
import request from 'supertest';
import { LedgerEntryType } from '@prisma/client';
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
import {
  createCustomerTypeRecord,
  customerCodeFixture,
} from '../helpers/master-data.js';
import { createCustomer as createCustomerService } from '../../src/modules/customers/customer.service.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

suite('/api/customers', () => {
  let app: Express;
  let staffCookies: string[];
  let staffId: string;
  let typeId: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });

  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    const staff = await createTestUser({ role: 'staff' });
    staffId = staff.id;
    staffCookies = await signIn(app, staff);
    typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
  });

  describe('authorisation', () => {
    it('requires a session', async () => {
      await request(app).get('/api/customers').expect(401);
      await request(app).post('/api/customers').send({ name: 'Ali', typeId }).expect(401);
    });

    it('allows Staff to manage customers — an explicit capability in the role rules', async () => {
      const created = await request(app)
        .post('/api/customers')
        .set('Cookie', staffCookies)
        .send({ name: 'Ali Traders', typeId })
        .expect(201);

      await request(app)
        .patch(`/api/customers/${created.body.data.id}`)
        .set('Cookie', staffCookies)
        .send({ phone: '03001234567' })
        .expect(200);
    });
  });

  describe('creation', () => {
    it('creates a customer with its type expanded and decimals as strings', async () => {
      const response = await request(app)
        .post('/api/customers')
        .set('Cookie', staffCookies)
        .send({ name: 'Ali Traders', phone: '03001234567', typeId, creditLimit: '50000' })
        .expect(201);

      expect(response.body.data).toMatchObject({
        name: 'Ali Traders',
        phone: '03001234567',
        openingBalance: '0',
        creditLimit: '50000',
        active: true,
      });
      expect(response.body.data.type).toMatchObject({ id: typeId, name: 'Regular' });
      expect(typeof response.body.data.openingBalance).toBe('string');
    });

    it('issues a sequential customer code, which the invoice prints', async () => {
      const first = await request(app)
        .post('/api/customers')
        .set('Cookie', staffCookies)
        .send({ name: 'First Shop', typeId })
        .expect(201);
      const second = await request(app)
        .post('/api/customers')
        .set('Cookie', staffCookies)
        .send({ name: 'Second Shop', typeId })
        .expect(201);

      // Padded and prefixed so it is readable off a printed invoice and down a
      // phone line, and drawn from a counter so two clerks saving at once are
      // handed different ones.
      expect(first.body.data.code).toMatch(/^C-\d{6}$/);
      expect(second.body.data.code).not.toBe(first.body.data.code);
      expect(Number(second.body.data.code.slice(2))).toBe(Number(first.body.data.code.slice(2)) + 1);
    });

    it('finds a customer by the code printed on their invoice', async () => {
      const created = await request(app)
        .post('/api/customers')
        .set('Cookie', staffCookies)
        .send({ name: 'Quoted By Code', typeId })
        .expect(201);

      const response = await request(app)
        .get(`/api/customers?search=${created.body.data.code}`)
        .set('Cookie', staffCookies)
        .expect(200);

      expect(response.body.data).toHaveLength(1);
      expect(response.body.data[0].name).toBe('Quoted By Code');
    });

    it('records a positive opening balance as a ledger transaction in the same write', async () => {
      const response = await request(app)
        .post('/api/customers')
        .set('Cookie', staffCookies)
        .send({ name: 'Ali Traders', typeId, openingBalance: '25000.50' })
        .expect(201);

      const entries = await prisma.customerTransaction.findMany({ where: { customerId: response.body.data.id } });
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        type: LedgerEntryType.OPENING_BALANCE,
        referenceType: 'CUSTOMER',
        createdById: staffId,
      });
      // Positive means the customer owes the business, matching the invoice sign.
      expect(entries[0]?.amount.toString()).toBe('25000.5');
      expect(entries[0]?.referenceId).toBe(response.body.data.id);
    });

    it('writes no ledger entry when the opening balance is zero', async () => {
      const response = await request(app)
        .post('/api/customers')
        .set('Cookie', staffCookies)
        .send({ name: 'Walk-in', typeId, openingBalance: 0 })
        .expect(201);

      expect(await prisma.customerTransaction.count({ where: { customerId: response.body.data.id } })).toBe(0);
      expect((await prisma.customer.findFirstOrThrow()).openingBalance.toString()).toBe('0');
    });

    it('stores the opening balance exactly, without floating-point drift', async () => {
      await request(app)
        .post('/api/customers')
        .set('Cookie', staffCookies)
        .send({ name: 'Precision Ltd', typeId, openingBalance: '0.07' })
        .expect(201);

      const entry = await prisma.customerTransaction.findFirstOrThrow();
      expect(entry.amount.toString()).toBe('0.07');
    });

    it('rejects an unknown or inactive customer type against the typeId field', async () => {
      const unknown = await request(app)
        .post('/api/customers')
        .set('Cookie', staffCookies)
        .send({ name: 'Ali', typeId: '11111111-1111-4111-8111-111111111111' })
        .expect(422);
      expect(unknown.body.error.details.fieldErrors.typeId).toBeDefined();

      const inactive = await createCustomerTypeRecord({ name: 'Retired', active: false });
      await request(app).post('/api/customers').set('Cookie', staffCookies).send({ name: 'Ali', typeId: inactive.id }).expect(422);

      expect(await prisma.customer.count()).toBe(0);
    });

    it('rejects a negative opening balance and writes nothing', async () => {
      const response = await request(app)
        .post('/api/customers')
        .set('Cookie', staffCookies)
        .send({ name: 'Ali', typeId, openingBalance: -500 })
        .expect(422);

      expect(response.body.error.details.fieldErrors.openingBalance).toBeDefined();
      expect(await prisma.customer.count()).toBe(0);
      expect(await prisma.customerTransaction.count()).toBe(0);
    });

    it('rolls back the customer when its opening ledger entry cannot be written', async () => {
      // Driven at the service boundary because the failure has to occur *inside*
      // the transaction: an actor id with no matching User violates the ledger
      // row's foreign key after the customer row has already been inserted.
      // Both writes must disappear together.
      await expect(
        createCustomerService(
          {
            name: 'Orphan Ltd',
            phone: null,
            address: null,
            typeId,
            openingBalance: '1000',
            creditLimit: null,
            notes: null,
            active: true,
          },
          { id: '99999999-9999-4999-8999-999999999999', permissions: [] },
        ),
      ).rejects.toThrowError();

      expect(await prisma.customer.count()).toBe(0);
      expect(await prisma.customerTransaction.count()).toBe(0);
    });
  });

  describe('updates', () => {
    let customerId: string;

    beforeEach(async () => {
      const created = await request(app)
        .post('/api/customers')
        .set('Cookie', staffCookies)
        .send({ name: 'Ali Traders', typeId, openingBalance: '10000' })
        .expect(201);
      customerId = created.body.data.id;
    });

    it('updates contact details without disturbing the opening ledger entry', async () => {
      await request(app)
        .patch(`/api/customers/${customerId}`)
        .set('Cookie', staffCookies)
        .send({ name: 'Ali Traders Ltd', address: '12 Market Road' })
        .expect(200);

      expect(await prisma.customerTransaction.count({ where: { customerId } })).toBe(1);
      expect((await prisma.customer.findUniqueOrThrow({ where: { id: customerId } })).openingBalance.toString()).toBe('10000');
    });

    it('ignores an attempt to rewrite the opening balance', async () => {
      await request(app)
        .patch(`/api/customers/${customerId}`)
        .set('Cookie', staffCookies)
        .send({ name: 'Ali Traders Ltd', openingBalance: '999999' })
        .expect(200);

      const stored = await prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
      expect(stored.openingBalance.toString()).toBe('10000');
      expect(await prisma.customerTransaction.count({ where: { customerId } })).toBe(1);
    });

    it('clears the credit limit when null is sent', async () => {
      await request(app).patch(`/api/customers/${customerId}`).set('Cookie', staffCookies).send({ creditLimit: '' }).expect(200);
      expect((await prisma.customer.findUniqueOrThrow({ where: { id: customerId } })).creditLimit).toBeNull();
    });

    it('refuses to move a customer to an inactive type', async () => {
      const inactive = await createCustomerTypeRecord({ name: 'Retired', active: false });
      await request(app).patch(`/api/customers/${customerId}`).set('Cookie', staffCookies).send({ typeId: inactive.id }).expect(422);
    });

    it('still allows editing a customer whose type was deactivated after assignment', async () => {
      await prisma.customerType.update({ where: { id: typeId }, data: { active: false } });

      await request(app).patch(`/api/customers/${customerId}`).set('Cookie', staffCookies).send({ phone: '03111111111' }).expect(200);
    });

    it('deactivates a customer rather than deleting it', async () => {
      await request(app).patch(`/api/customers/${customerId}`).set('Cookie', staffCookies).send({ active: false }).expect(200);

      const stored = await prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
      expect(stored.active).toBe(false);
      expect(await prisma.customerTransaction.count({ where: { customerId } })).toBe(1);
    });

    it('rejects an unknown identifier and an empty body', async () => {
      await request(app)
        .patch('/api/customers/11111111-1111-4111-8111-111111111111')
        .set('Cookie', staffCookies)
        .send({ name: 'Ghost' })
        .expect(404);
      await request(app).patch(`/api/customers/${customerId}`).set('Cookie', staffCookies).send({}).expect(422);
    });
  });

  describe('listing', () => {
    beforeEach(async () => {
      const wholesale = await createCustomerTypeRecord({ name: 'Wholesale' });
      await prisma.customer.createMany({
        data: [
          { code: customerCodeFixture(), name: 'Ali Traders', phone: '03001234567', typeId },
          { code: customerCodeFixture(), name: 'Bilal Store', phone: '03119876543', typeId: wholesale.id },
          { code: customerCodeFixture(), name: 'Closed Shop', typeId, active: false },
        ],
      });
    });

    it('paginates and reports totals', async () => {
      const response = await request(app).get('/api/customers?page=1&pageSize=2').set('Cookie', staffCookies).expect(200);
      expect(response.body.data).toHaveLength(2);
      expect(response.body.meta).toMatchObject({ total: 3, page: 1, pageSize: 2, pageCount: 2 });
    });

    it('searches across name and phone', async () => {
      const byName = await request(app).get('/api/customers?search=bilal').set('Cookie', staffCookies).expect(200);
      expect(byName.body.data).toHaveLength(1);

      const byPhone = await request(app).get('/api/customers?search=0311').set('Cookie', staffCookies).expect(200);
      expect(byPhone.body.data[0].name).toBe('Bilal Store');
    });

    it('filters by status and by customer type', async () => {
      const active = await request(app).get('/api/customers?status=active').set('Cookie', staffCookies).expect(200);
      expect(active.body.data).toHaveLength(2);

      const inactive = await request(app).get('/api/customers?status=inactive').set('Cookie', staffCookies).expect(200);
      expect(inactive.body.data[0].name).toBe('Closed Shop');

      const byType = await request(app).get(`/api/customers?typeId=${typeId}&status=all`).set('Cookie', staffCookies).expect(200);
      expect(byType.body.data).toHaveLength(2);
    });

    it('reads a picker’s whole list, past 100 customers, in one page of up to 2,000', async () => {
      // The sale screen keeps every active customer to search and to sell from offline. At
      // 100 a page that was a request per hundred, each one counted against the rate limit.
      await prisma.customer.createMany({
        data: Array.from({ length: 150 }, (_, i) => ({ code: customerCodeFixture(), name: `Picker ${i}`, typeId })),
      });

      const response = await request(app).get('/api/customers?status=active&pageSize=2000').set('Cookie', staffCookies).expect(200);

      expect(response.body.data).toHaveLength(152);
      expect(response.body.meta).toMatchObject({ total: 152, page: 1, pageSize: 2000, pageCount: 1 });
    });

    it('rejects an out-of-range page size', async () => {
      await request(app).get('/api/customers?pageSize=2001').set('Cookie', staffCookies).expect(422);
      await request(app).get('/api/customers?pageSize=0').set('Cookie', staffCookies).expect(422);
    });
  });
});
