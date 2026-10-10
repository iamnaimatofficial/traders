import type { Express } from 'express';
import request from 'supertest';
import { LedgerEntryType, Prisma } from '@prisma/client';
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
  createCategoryRecord,
  createCustomerTypeRecord,
  createProductRecord,
  customerCodeFixture,
} from '../helpers/master-data.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/**
 * The totals bands above the customer, supplier and product lists.
 *
 * As with the sales and payment bands, two things are tested: that the figures
 * are right, and that they describe exactly the rows the list under them shows.
 * The second is checked for every filter against the list's own `meta.total`, so
 * a band can never say "12 customers" over a table of 11.
 */
suite('the totals bands — customers, suppliers and products', () => {
  let app: Express;
  let adminCookies: string[];
  let adminId: string;
  let typeId: string;
  let iqbal: string;
  let gulberg: string;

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
    typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
    iqbal = (await prisma.recoveryArea.create({ data: { name: 'Iqbal Town', routeDay: 'MONDAY' } })).id;
    gulberg = (await prisma.recoveryArea.create({ data: { name: 'Gulberg', routeDay: 'TUESDAY' } })).id;
  });

  const get = (path: string, cookies = adminCookies) => request(app).get(path).set('Cookie', cookies);

  describe('customers', () => {
    let aliId: string;
    let closedId: string;

    const customer = async (input: {
      name: string;
      areaId: string | null;
      limit?: string;
      balance?: string;
      active?: boolean;
    }) => {
      const row = await prisma.customer.create({
        data: {
          code: customerCodeFixture(),
          name: input.name,
          typeId,
          areaId: input.areaId,
          creditLimit: input.limit ?? null,
          active: input.active ?? true,
        },
      });
      if (input.balance && Number(input.balance) !== 0) {
        await prisma.customerTransaction.create({
          data: {
            customerId: row.id,
            type: LedgerEntryType.ADJUSTMENT,
            amount: input.balance,
            referenceType: 'CUSTOMER',
            referenceId: row.id,
            createdById: adminId,
          },
        });
      }
      return row.id;
    };

    beforeEach(async () => {
      // Over its limit.
      aliId = await customer({ name: 'Ali Traders', areaId: iqbal, limit: '10000', balance: '12000' });
      // Owes, but inside the limit.
      await customer({ name: 'Bilal Store', areaId: gulberg, limit: '50000', balance: '3000' });
      // Paid ahead, no limit, no route.
      await customer({ name: 'Walk-in Customer', areaId: null, balance: '-500' });
      // Owes, but closed.
      closedId = await customer({ name: 'Closed Shop', areaId: iqbal, balance: '700', active: false });
    });

    it('counts the customers and adds up what is owed and what is held in advance', async () => {
      const { body } = await get('/api/customers/stats').expect(200);

      expect(body.data).toEqual({
        customers: 4,
        active: 3,
        inactive: 1,
        // 12,000 + 3,000 + 700. The 500 advance is not netted off what others owe.
        receivable: '15700',
        owing: 3,
        advance: '500',
        inAdvance: 1,
        withLimit: 2,
        overLimit: 1,
      });
    });

    it('answers an empty selection with zeros', async () => {
      await prisma.customerTransaction.deleteMany();
      await prisma.customer.deleteMany();

      const { body } = await get('/api/customers/stats').expect(200);

      expect(body.data).toEqual({
        customers: 0,
        active: 0,
        inactive: 0,
        receivable: '0',
        owing: 0,
        advance: '0',
        inAdvance: 0,
        withLimit: 0,
        overLimit: 0,
      });
    });

    it('narrows to one route', async () => {
      const { body } = await get(`/api/customers/stats?areaId=${iqbal}`).expect(200);

      // Ali and the closed shop. Ali is over his limit; the closed shop has none.
      expect(body.data).toMatchObject({
        customers: 2,
        active: 1,
        inactive: 1,
        receivable: '12700',
        owing: 2,
        withLimit: 1,
        overLimit: 1,
      });
    });

    it('applies the status filter, because it decides who is in the list', async () => {
      const { body } = await get('/api/customers/stats?status=active').expect(200);

      expect(body.data).toMatchObject({ customers: 3, active: 3, inactive: 0, receivable: '15000', owing: 2 });
    });

    it('does not count a customer who sits exactly on their limit as over it', async () => {
      await prisma.customer.update({ where: { id: aliId }, data: { creditLimit: '12000' } });

      const { body } = await get('/api/customers/stats').expect(200);

      expect(body.data.overLimit).toBe(0);
    });

    it('counts a limited customer with no ledger entries as inside their limit', async () => {
      await customer({ name: 'Brand New', areaId: iqbal, limit: '1000' });

      const { body } = await get('/api/customers/stats').expect(200);

      expect(body.data.withLimit).toBe(3);
      expect(body.data.overLimit).toBe(1);
    });

    it.each([
      ['no filters', ''],
      ['a route', '?areaId=ROUTE_IQBAL'],
      ['no route', '?areaId=none'],
      ['active only', '?status=active'],
      ['inactive only', '?status=inactive'],
      ['a route and a status', '?areaId=ROUTE_IQBAL&status=active'],
      ['a search term', '?search=store'],
      ['a customer code', '?search=C-'],
    ])('counts exactly the customers the list shows — %s', async (_label, template) => {
      const query = template.replace('ROUTE_IQBAL', iqbal);
      const stats = (await get(`/api/customers/stats${query}`).expect(200)).body.data;
      const listed = await get(`/api/customers${query}${query ? '&' : '?'}pageSize=100`).expect(200);

      expect(stats.customers).toBe(listed.body.meta.total);
    });

    it('confines an order booker to their own round, exactly as the list does', async () => {
      const booker = await createTestUser({ role: 'order-booker' });
      await prisma.userRoute.create({ data: { userId: booker.id, areaId: iqbal } });
      const bookerCookies = await signIn(app, booker);

      const stats = (await get('/api/customers/stats', bookerCookies).expect(200)).body.data;
      const listed = await get('/api/customers?pageSize=100', bookerCookies).expect(200);

      // Only Iqbal Town's two customers — Bilal and the walk-in are not theirs to
      // see, so a band that counted them would be leaking the size of the book.
      expect(stats.customers).toBe(2);
      expect(stats.customers).toBe(listed.body.meta.total);
      expect(stats.receivable).toBe('12700');

      // Asking for somebody else's round gets nothing, not that round.
      const elsewhere = (await get(`/api/customers/stats?areaId=${gulberg}`, bookerCookies).expect(200)).body.data;
      expect(elsewhere.customers).toBe(0);
      expect(elsewhere.receivable).toBe('0');
    });

    it('requires a session', async () => {
      await request(app).get('/api/customers/stats').expect(401);
      await get('/api/customers/stats?areaId=nope').expect(422);
      void closedId;
    });
  });

  describe('suppliers', () => {
    const supplier = async (input: { name: string; balance?: string; active?: boolean }) => {
      const row = await prisma.supplier.create({
        data: { companyName: input.name, contactPerson: 'Imran', active: input.active ?? true },
      });
      if (input.balance && Number(input.balance) !== 0) {
        await prisma.supplierTransaction.create({
          data: {
            supplierId: row.id,
            type: LedgerEntryType.ADJUSTMENT,
            amount: input.balance,
            referenceType: 'SUPPLIER',
            referenceId: row.id,
            createdById: adminId,
          },
        });
      }
    };

    beforeEach(async () => {
      await supplier({ name: 'Metro Wholesale', balance: '40000' });
      await supplier({ name: 'Settled Traders' });
      await supplier({ name: 'Paid Ahead Foods', balance: '-5000' });
      await supplier({ name: 'Dormant Dairy', balance: '1000', active: false });
    });

    it('counts the suppliers and adds up what is owed and what was paid ahead', async () => {
      const { body } = await get('/api/suppliers/stats').expect(200);

      expect(body.data).toEqual({
        suppliers: 4,
        active: 3,
        inactive: 1,
        payable: '41000',
        owed: 2,
        advance: '5000',
        inAdvance: 1,
      });
    });

    it('applies the status filter, because it decides who is in the list', async () => {
      const { body } = await get('/api/suppliers/stats?status=active').expect(200);

      expect(body.data).toMatchObject({ suppliers: 3, inactive: 0, payable: '40000', owed: 1 });
    });

    it.each([
      ['no filters', ''],
      ['active only', '?status=active'],
      ['inactive only', '?status=inactive'],
      ['a search term', '?search=foods'],
      ['a contact name', '?search=imran'],
    ])('counts exactly the suppliers the list shows — %s', async (_label, query) => {
      const stats = (await get(`/api/suppliers/stats${query}`).expect(200)).body.data;
      const listed = await get(`/api/suppliers${query}${query ? '&' : '?'}pageSize=100`).expect(200);

      expect(stats.suppliers).toBe(listed.body.meta.total);
    });

    it('requires a session', async () => {
      await request(app).get('/api/suppliers/stats').expect(401);
    });
  });

  describe('products', () => {
    let grains: string;
    let drinks: string;

    beforeEach(async () => {
      grains = (await createCategoryRecord({ name: 'Grains' })).id;
      drinks = (await createCategoryRecord({ name: 'Drinks' })).id;

      // Healthy: 100 on hand against a reorder level of 10.
      await createProductRecord(grains, {
        name: 'Basmati Rice',
        sku: 'RICE_5KG',
        currentStock: '100',
        minimumStock: '10',
        purchasePrice: '50',
        sellingPrice: '70',
      });
      // Low: 5 on hand, at or under its own reorder level of 10.
      await createProductRecord(grains, {
        name: 'Wheat Flour',
        sku: 'FLOUR-10KG',
        currentStock: '5',
        minimumStock: '10',
        purchasePrice: '20',
        sellingPrice: '30',
      });
      // Out.
      await createProductRecord(grains, { name: 'Lentils', sku: 'LENT-1KG', currentStock: '0' });
      // Inactive, but still holding stock worth money.
      await createProductRecord(drinks, {
        name: 'Old Cola',
        sku: 'COLA-OLD',
        active: false,
        currentStock: '40',
        purchasePrice: '10',
        sellingPrice: '15',
      });
      // No reorder level of its own — falls back to the shop's default (5).
      await createProductRecord(drinks, {
        name: 'Orange Juice',
        sku: 'JUICE-1L',
        currentStock: '3',
        purchasePrice: '100',
        sellingPrice: '120',
      });
    });

    it('counts the catalogue and values the stock on hand at cost and at the selling price', async () => {
      const { body } = await get('/api/products/stats').expect(200);

      expect(body.data).toEqual({
        products: 5,
        active: 4,
        inactive: 1,
        // Flour (5 on hand, level 10) and juice (3 on hand, shop default 5).
        lowStock: 2,
        outOfStock: 1,
        // 100×50 + 5×20 + 0 + 40×10 + 3×100
        stockValue: '5800',
        // 100×70 + 5×30 + 0 + 40×15 + 3×120
        retailValue: '8110',
      });
    });

    it('does not count an inactive product as low or out of stock, because nobody sells it', async () => {
      await prisma.product.updateMany({ where: { sku: 'COLA-OLD' }, data: { currentStock: '0' } });

      const { body } = await get('/api/products/stats').expect(200);

      expect(body.data.outOfStock).toBe(1);
      expect(body.data.inactive).toBe(1);
    });

    it('narrows to one category', async () => {
      const { body } = await get(`/api/products/stats?categoryId=${drinks}`).expect(200);

      expect(body.data).toMatchObject({ products: 2, active: 1, inactive: 1, lowStock: 1, outOfStock: 0 });
      expect(body.data.stockValue).toBe('700');
    });

    it('applies the status filter, because it decides who is in the list', async () => {
      const { body } = await get('/api/products/stats?status=active').expect(200);

      expect(body.data).toMatchObject({ products: 4, inactive: 0, stockValue: '5400' });
    });

    it('answers an empty catalogue with zeros', async () => {
      await prisma.product.deleteMany();

      const { body } = await get('/api/products/stats').expect(200);

      expect(body.data).toEqual({
        products: 0,
        active: 0,
        inactive: 0,
        lowStock: 0,
        outOfStock: 0,
        stockValue: '0',
        retailValue: '0',
      });
    });

    it.each([
      ['no filters', ''],
      ['a category', '?categoryId=CAT_GRAINS'],
      ['active only', '?status=active'],
      ['inactive only', '?status=inactive'],
      ['a name', '?search=rice'],
      // An underscore is a wildcard to ILIKE. The list searches through Prisma and
      // the band through SQL; this holds both to the same reading of it.
      ['a term with an underscore', '?search=RICE_5'],
      ['a term with a hyphen', '?search=FLOUR-10'],
      ['a category and a term', '?categoryId=CAT_DRINKS&search=juice'],
    ])('counts exactly the products the list shows — %s', async (_label, template) => {
      const query = template.replace('CAT_GRAINS', grains).replace('CAT_DRINKS', drinks);
      const stats = (await get(`/api/products/stats${query}`).expect(200)).body.data;
      const listed = await get(`/api/products${query}${query ? '&' : '?'}pageSize=100`).expect(200);

      expect(stats.products).toBe(listed.body.meta.total);
    });

    it('finds a product by a unit-level barcode, as the list does', async () => {
      const product = await prisma.product.findFirstOrThrow({ where: { sku: 'RICE_5KG' } });
      const unit = await prisma.unit.create({ data: { name: 'carton' } });
      await prisma.productUnit.create({
        data: {
          productId: product.id,
          unitId: unit.id,
          conversion: new Prisma.Decimal(24),
          sellingPrice: '1500',
          barcode: '6291041500213',
        },
      });

      const stats = (await get('/api/products/stats?search=6291041500213').expect(200)).body.data;
      const listed = await get('/api/products?search=6291041500213').expect(200);

      expect(stats.products).toBe(1);
      expect(stats.products).toBe(listed.body.meta.total);
    });

    it('requires a session', async () => {
      await request(app).get('/api/products/stats').expect(401);
    });
  });
});
