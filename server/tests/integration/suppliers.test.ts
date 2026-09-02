import type { Express } from 'express';
import request from 'supertest';
import { LedgerEntryType, UserRole } from '@prisma/client';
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
import { createSupplier as createSupplierService } from '../../src/modules/suppliers/supplier.service.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

suite('/api/suppliers', () => {
  let app: Express;
  let adminCookies: string[];
  let adminId: string;
  let staffCookies: string[];

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });

  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    const admin = await createTestUser({ role: UserRole.ADMIN });
    adminId = admin.id;
    adminCookies = await signIn(app, admin);
    staffCookies = await signIn(app, await createTestUser({ role: UserRole.STAFF }));
  });

  describe('authorisation', () => {
    it('requires a session', async () => {
      await request(app).get('/api/suppliers').expect(401);
    });

    it('lets Staff read suppliers but not create or change them', async () => {
      await prisma.supplier.create({ data: { companyName: 'Metro Wholesale' } });

      await request(app).get('/api/suppliers').set('Cookie', staffCookies).expect(200);
      await request(app).post('/api/suppliers').set('Cookie', staffCookies).send({ companyName: 'New Co' }).expect(403);

      const existing = await prisma.supplier.findFirstOrThrow();
      await request(app).patch(`/api/suppliers/${existing.id}`).set('Cookie', staffCookies).send({ phone: '0300' }).expect(403);

      expect(await prisma.supplier.count()).toBe(1);
    });
  });

  describe('creation', () => {
    it('creates a supplier with the opening balance serialised as a string', async () => {
      const response = await request(app)
        .post('/api/suppliers')
        .set('Cookie', adminCookies)
        .send({ companyName: 'Metro Wholesale', contactPerson: 'Imran', phone: '04211234567' })
        .expect(201);

      expect(response.body.data).toMatchObject({
        companyName: 'Metro Wholesale',
        contactPerson: 'Imran',
        openingBalance: '0',
        active: true,
      });
      expect(typeof response.body.data.openingBalance).toBe('string');
    });

    it('records a positive opening payable as a ledger transaction in the same write', async () => {
      const response = await request(app)
        .post('/api/suppliers')
        .set('Cookie', adminCookies)
        .send({ companyName: 'Metro Wholesale', openingBalance: '100000.25' })
        .expect(201);

      const entries = await prisma.supplierTransaction.findMany({ where: { supplierId: response.body.data.id } });
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        type: LedgerEntryType.OPENING_BALANCE,
        referenceType: 'SUPPLIER',
        createdById: adminId,
      });
      // Positive means the business owes the supplier.
      expect(entries[0]?.amount.toString()).toBe('100000.25');
    });

    it('writes no ledger entry when the opening balance is zero', async () => {
      await request(app).post('/api/suppliers').set('Cookie', adminCookies).send({ companyName: 'Cash Only Co' }).expect(201);
      expect(await prisma.supplierTransaction.count()).toBe(0);
    });

    it('rejects a negative opening balance and writes nothing', async () => {
      const response = await request(app)
        .post('/api/suppliers')
        .set('Cookie', adminCookies)
        .send({ companyName: 'Metro', openingBalance: -1 })
        .expect(422);

      expect(response.body.error.details.fieldErrors.openingBalance).toBeDefined();
      expect(await prisma.supplier.count()).toBe(0);
    });

    it('rolls back the supplier when its opening ledger entry cannot be written', async () => {
      await expect(
        createSupplierService(
          {
            companyName: 'Orphan Supplies',
            contactPerson: null,
            phone: null,
            address: null,
            openingBalance: '5000',
            notes: null,
            active: true,
          },
          '99999999-9999-4999-8999-999999999999',
        ),
      ).rejects.toThrowError();

      expect(await prisma.supplier.count()).toBe(0);
      expect(await prisma.supplierTransaction.count()).toBe(0);
    });

    it('requires a company name', async () => {
      const response = await request(app).post('/api/suppliers').set('Cookie', adminCookies).send({ phone: '0300' }).expect(422);
      expect(response.body.error.details.fieldErrors.companyName).toBeDefined();
    });
  });

  describe('updates', () => {
    let supplierId: string;

    beforeEach(async () => {
      const created = await request(app)
        .post('/api/suppliers')
        .set('Cookie', adminCookies)
        .send({ companyName: 'Metro Wholesale', openingBalance: '50000' })
        .expect(201);
      supplierId = created.body.data.id;
    });

    it('ignores an attempt to rewrite the opening balance', async () => {
      await request(app)
        .patch(`/api/suppliers/${supplierId}`)
        .set('Cookie', adminCookies)
        .send({ companyName: 'Metro Wholesale Ltd', openingBalance: '999999' })
        .expect(200);

      const stored = await prisma.supplier.findUniqueOrThrow({ where: { id: supplierId } });
      expect(stored.openingBalance.toString()).toBe('50000');
      expect(await prisma.supplierTransaction.count({ where: { supplierId } })).toBe(1);
    });

    it('deactivates a supplier rather than deleting it, keeping its ledger history', async () => {
      await request(app).patch(`/api/suppliers/${supplierId}`).set('Cookie', adminCookies).send({ active: false }).expect(200);

      expect((await prisma.supplier.findUniqueOrThrow({ where: { id: supplierId } })).active).toBe(false);
      expect(await prisma.supplierTransaction.count({ where: { supplierId } })).toBe(1);
    });

    it('rejects an unknown identifier and an empty body', async () => {
      await request(app)
        .patch('/api/suppliers/11111111-1111-4111-8111-111111111111')
        .set('Cookie', adminCookies)
        .send({ companyName: 'Ghost Supplies' })
        .expect(404);
      await request(app).patch(`/api/suppliers/${supplierId}`).set('Cookie', adminCookies).send({}).expect(422);
    });
  });

  describe('listing', () => {
    beforeEach(async () => {
      await prisma.supplier.createMany({
        data: [
          { companyName: 'Metro Wholesale', contactPerson: 'Imran', phone: '04211234567' },
          { companyName: 'Sunrise Foods', contactPerson: 'Nadia' },
          { companyName: 'Closed Traders', active: false },
        ],
      });
    });

    it('paginates and reports totals', async () => {
      const response = await request(app).get('/api/suppliers?page=1&pageSize=2').set('Cookie', adminCookies).expect(200);
      expect(response.body.data).toHaveLength(2);
      expect(response.body.meta).toMatchObject({ total: 3, pageCount: 2 });
    });

    it('searches across company name, contact person and phone', async () => {
      const byCompany = await request(app).get('/api/suppliers?search=sunrise').set('Cookie', adminCookies).expect(200);
      expect(byCompany.body.data).toHaveLength(1);

      const byContact = await request(app).get('/api/suppliers?search=imran').set('Cookie', adminCookies).expect(200);
      expect(byContact.body.data[0].companyName).toBe('Metro Wholesale');
    });

    it('filters by status', async () => {
      const active = await request(app).get('/api/suppliers?status=active').set('Cookie', adminCookies).expect(200);
      expect(active.body.data).toHaveLength(2);
    });
  });
});
