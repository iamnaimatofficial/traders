import type { Express } from 'express';
import request from 'supertest';
import { StockDirection, StockMovementType } from '@prisma/client';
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
import { createCategoryRecord, createProductRecord, createProductUnitRecord } from '../helpers/master-data.js';
import {
  deriveStockStatus,
  getCurrentStock,
  listStockLevels,
  postStockTransaction,
} from '../../src/modules/stock/stock.service.js';

interface StockUnitBody {
  unitId: string;
  name: string;
  conversion: string;
  quantity: string;
  isBase: boolean;
}

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

suite('/api/stock', () => {
  let app: Express;
  let adminCookies: string[];
  let adminId: string;
  let staffCookies: string[];
  let categoryId: string;
  let productId: string;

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
    categoryId = (await createCategoryRecord({ name: 'Grains' })).id;
    productId = (await createProductRecord(categoryId, { name: 'Basmati Rice 5kg', sku: 'RICE-5KG' })).id;
  });

  const postMovement = (body: Record<string, unknown>, cookies = adminCookies) =>
    request(app).post('/api/stock/movements').set('Cookie', cookies).send(body);

  describe('authorisation', () => {
    it('requires a session', async () => {
      await request(app).get('/api/stock').expect(401);
      await request(app).post('/api/stock/movements').send({ productId, movementType: 'ENTRY', quantity: '5' }).expect(401);
    });

    it('lets Staff view stock but not change it by hand', async () => {
      await request(app).get('/api/stock').set('Cookie', staffCookies).expect(200);
      await request(app).get('/api/stock/summary').set('Cookie', staffCookies).expect(200);
      await request(app).get('/api/stock/movements').set('Cookie', staffCookies).expect(200);

      await postMovement({ productId, movementType: 'ENTRY', quantity: '5' }, staffCookies).expect(403);
      expect(await getCurrentStock(productId)).toBe('0');
    });
  });

  describe('recording movements', () => {
    it('starts every product at zero until a movement is recorded', async () => {
      expect(await getCurrentStock(productId)).toBe('0');
      expect(await prisma.stockTransaction.count()).toBe(0);
    });

    it('records opening stock and increases the cached quantity', async () => {
      const response = await postMovement({
        productId,
        movementType: 'OPENING',
        quantity: '100',
        notes: 'Carried in from previous records',
      }).expect(201);

      expect(response.body.data).toMatchObject({ resultingStock: '100', direction: StockDirection.IN });

      const movement = await prisma.stockTransaction.findFirstOrThrow();
      expect(movement).toMatchObject({
        productId,
        movementType: StockMovementType.OPENING,
        direction: StockDirection.IN,
        referenceType: 'MANUAL',
        createdById: adminId,
      });
      expect(movement.quantity.toString()).toBe('100');
      expect(movement.resultingStock.toString()).toBe('100');
      expect(await getCurrentStock(productId)).toBe('100');
    });

    it('refuses a second opening entry for the same product', async () => {
      await postMovement({ productId, movementType: 'OPENING', quantity: '100' }).expect(201);

      const response = await postMovement({ productId, movementType: 'OPENING', quantity: '50' }).expect(409);
      expect(response.body.error.details.fieldErrors.movementType).toBeDefined();

      expect(await getCurrentStock(productId)).toBe('100');
      expect(await prisma.stockTransaction.count()).toBe(1);
    });

    it('adds a stock entry on top of existing stock', async () => {
      await postMovement({ productId, movementType: 'OPENING', quantity: '100' }).expect(201);
      const response = await postMovement({ productId, movementType: 'ENTRY', quantity: '50.5' }).expect(201);

      expect(response.body.data.resultingStock).toBe('150.5');
      expect(await getCurrentStock(productId)).toBe('150.5');
    });

    it('records a customer return as an inbound movement', async () => {
      await postMovement({ productId, movementType: 'OPENING', quantity: '10' }).expect(201);
      const response = await postMovement({ productId, movementType: 'RETURN', quantity: '2' }).expect(201);

      expect(response.body.data).toMatchObject({ direction: StockDirection.IN, resultingStock: '12' });
    });

    it('records an adjustment in either direction', async () => {
      await postMovement({ productId, movementType: 'OPENING', quantity: '100' }).expect(201);

      const down = await postMovement({
        productId,
        movementType: 'ADJUSTMENT',
        direction: 'OUT',
        quantity: '3',
        notes: 'Damaged in storage',
      }).expect(201);
      expect(down.body.data.resultingStock).toBe('97');

      const up = await postMovement({ productId, movementType: 'ADJUSTMENT', direction: 'IN', quantity: '1' }).expect(201);
      expect(up.body.data.resultingStock).toBe('98');
    });

    it('rejects an adjustment with no direction', async () => {
      const response = await postMovement({ productId, movementType: 'ADJUSTMENT', quantity: '5' }).expect(422);
      expect(response.body.error.details.fieldErrors.direction).toBeDefined();
    });

    it('refuses to post a sale or a reversal by hand', async () => {
      for (const movementType of ['SALE', 'REVERSAL']) {
        const response = await postMovement({ productId, movementType, quantity: '1' }).expect(422);
        expect(response.body.error.details.fieldErrors.movementType).toBeDefined();
      }
      expect(await prisma.stockTransaction.count()).toBe(0);
    });

    it('keeps fractional quantities exact', async () => {
      await postMovement({ productId, movementType: 'OPENING', quantity: '0.1' }).expect(201);
      await postMovement({ productId, movementType: 'ENTRY', quantity: '0.2' }).expect(201);

      // 0.1 + 0.2 is 0.3 in decimal arithmetic, unlike in floating point.
      expect(await getCurrentStock(productId)).toBe('0.3');
    });

    it('rejects movements against an unknown or inactive product', async () => {
      await postMovement({
        productId: '99999999-9999-4999-8999-999999999999',
        movementType: 'ENTRY',
        quantity: '5',
      }).expect(404);

      await prisma.product.update({ where: { id: productId }, data: { active: false } });
      const response = await postMovement({ productId, movementType: 'ENTRY', quantity: '5' }).expect(422);
      expect(response.body.error.details.fieldErrors.productId).toBeDefined();
    });
  });

  describe('stock can never go negative', () => {
    beforeEach(async () => {
      await postMovement({ productId, movementType: 'OPENING', quantity: '10' }).expect(201);
    });

    it('rejects an outbound movement larger than the quantity on hand', async () => {
      const response = await postMovement({
        productId,
        movementType: 'ADJUSTMENT',
        direction: 'OUT',
        quantity: '11',
      }).expect(409);

      expect(response.body.error.message).toMatch(/only 10 .* is available/i);
      expect(await getCurrentStock(productId)).toBe('10');
      // The rejected attempt left no movement behind.
      expect(await prisma.stockTransaction.count({ where: { productId } })).toBe(1);
    });

    it('allows a movement that takes stock to exactly zero', async () => {
      const response = await postMovement({
        productId,
        movementType: 'ADJUSTMENT',
        direction: 'OUT',
        quantity: '10',
      }).expect(201);

      expect(response.body.data.resultingStock).toBe('0');
    });
  });

  describe('concurrency', () => {
    it('serialises simultaneous outbound movements so stock cannot be oversold', async () => {
      await postMovement({ productId, movementType: 'OPENING', quantity: '10' }).expect(201);

      // Ten concurrent requests each take 2 units from a stock of 10. Exactly
      // five can succeed; without the row lock several would read the same
      // stale figure and drive the balance negative.
      const attempts = Array.from({ length: 10 }, () =>
        postMovement({ productId, movementType: 'ADJUSTMENT', direction: 'OUT', quantity: '2' }),
      );
      const responses = await Promise.all(attempts.map((attempt) => attempt.then((r) => r.status)));

      expect(responses.filter((status) => status === 201)).toHaveLength(5);
      expect(responses.filter((status) => status === 409)).toHaveLength(5);

      expect(await getCurrentStock(productId)).toBe('0');
      expect(await prisma.stockTransaction.count({ where: { productId, direction: StockDirection.OUT } })).toBe(5);
    });

    it('lets only one of two simultaneous opening entries through', async () => {
      // Pins the invariant under concurrency: one opening entry per product, no
      // matter how many requests arrive together.
      //
      // Honest scope note: this does NOT reproduce the defect it guards. The
      // check used to run on the global client before the transaction opened,
      // which made it advisory, but at four concurrent requests the later
      // counts still land after the first has committed, so the old code passes
      // this too. The check now sits behind the product row lock, which makes
      // it binding by construction rather than by timing.
      const attempts = Array.from({ length: 4 }, () =>
        postMovement({ productId, movementType: 'OPENING', quantity: '10' }),
      );
      const responses = await Promise.all(attempts.map((attempt) => attempt.then((r) => r.status)));

      expect(responses.filter((status) => status === 201)).toHaveLength(1);
      expect(responses.filter((status) => status === 409)).toHaveLength(3);

      // One opening movement, and the cache agrees with it.
      expect(
        await prisma.stockTransaction.count({ where: { productId, movementType: StockMovementType.OPENING } }),
      ).toBe(1);
      expect(await getCurrentStock(productId)).toBe('10');
    });
    it('keeps the cache and the movement history in step under concurrent inbound movements', async () => {
      const attempts = Array.from({ length: 8 }, () => postMovement({ productId, movementType: 'ENTRY', quantity: '5' }));
      await Promise.all(attempts);

      expect(await getCurrentStock(productId)).toBe('40');

      const detail = await request(app).get(`/api/stock/${productId}`).set('Cookie', adminCookies).expect(200);
      expect(detail.body.data.movementsTotal).toBe('40');
      expect(detail.body.data.reconciles).toBe(true);
    });

    it('records a distinct resulting balance for every movement', async () => {
      await Promise.all(
        Array.from({ length: 5 }, () => postMovement({ productId, movementType: 'ENTRY', quantity: '1' })),
      );

      const movements = await prisma.stockTransaction.findMany({
        where: { productId },
        orderBy: { resultingStock: 'asc' },
        select: { resultingStock: true },
      });

      expect(movements.map((movement) => movement.resultingStock.toString())).toEqual(['1', '2', '3', '4', '5']);
    });
  });

  describe('transaction rollback', () => {
    it('leaves stock untouched when the movement record cannot be written', async () => {
      await postMovement({ productId, movementType: 'OPENING', quantity: '100' }).expect(201);

      // An actor id with no matching User breaks the movement row's foreign key
      // after `currentStock` has already been updated inside the transaction.
      // The quantity change must disappear with it.
      await expect(
        prisma.$transaction(async (tx) =>
          postStockTransaction(tx, {
            productId,
            quantity: '25',
            direction: StockDirection.IN,
            movementType: StockMovementType.ENTRY,
            referenceType: 'MANUAL',
            createdById: '99999999-9999-4999-8999-999999999999',
          }),
        ),
      ).rejects.toThrowError();

      expect(await getCurrentStock(productId)).toBe('100');
      expect(await prisma.stockTransaction.count({ where: { productId } })).toBe(1);
    });

    it('rolls back every movement when a later one in the same transaction fails', async () => {
      const second = await createProductRecord(categoryId, { name: 'Wheat Flour 10kg', sku: 'FLOUR-10KG' });
      await postMovement({ productId, movementType: 'OPENING', quantity: '10' }).expect(201);

      // Composing two movements the way the invoice service will: the first
      // succeeds, the second exceeds available stock, and neither survives.
      await expect(
        prisma.$transaction(async (tx) => {
          await postStockTransaction(tx, {
            productId,
            quantity: '5',
            direction: StockDirection.OUT,
            movementType: StockMovementType.SALE,
            referenceType: 'INVOICE',
            createdById: adminId,
          });
          await postStockTransaction(tx, {
            productId: second.id,
            quantity: '1',
            direction: StockDirection.OUT,
            movementType: StockMovementType.SALE,
            referenceType: 'INVOICE',
            createdById: adminId,
          });
        }),
      ).rejects.toThrowError();

      expect(await getCurrentStock(productId)).toBe('10');
      expect(await getCurrentStock(second.id)).toBe('0');
      expect(await prisma.stockTransaction.count({ where: { referenceType: 'INVOICE' } })).toBe(0);
    });
  });

  describe('stock levels and status', () => {
    let lowId: string;
    let outId: string;

    beforeEach(async () => {
      // Business fallback threshold of 5; this product overrides it with 20.
      await prisma.product.update({ where: { id: productId }, data: { minimumStock: '20' } });
      await postMovement({ productId, movementType: 'OPENING', quantity: '100' }).expect(201);

      const low = await createProductRecord(categoryId, { name: 'Low Item', sku: 'LOW-1' });
      lowId = low.id;
      await postMovement({ productId: lowId, movementType: 'OPENING', quantity: '4' }).expect(201);

      const out = await createProductRecord(categoryId, { name: 'Out Item', sku: 'OUT-1' });
      outId = out.id;
    });

    it('classifies products against the product minimum, falling back to the business threshold', async () => {
      const response = await request(app).get('/api/stock?pageSize=100').set('Cookie', adminCookies).expect(200);
      const byId = new Map<string, { status: string; effectiveThreshold: string }>(
        response.body.data.map((row: { productId: string; status: string; effectiveThreshold: string }) => [
          row.productId,
          row,
        ]),
      );

      expect(byId.get(productId)).toMatchObject({ status: 'IN_STOCK', effectiveThreshold: '20' });
      expect(byId.get(lowId)).toMatchObject({ status: 'LOW_STOCK', effectiveThreshold: '5' });
      expect(byId.get(outId)).toMatchObject({ status: 'OUT_OF_STOCK' });
    });

    it('says what the holding comes to in every unit the product is handled in', async () => {
      // 100 pcs, handled in cartons of 24 and pallets of 240.
      await createProductUnitRecord(productId, 'ctn', { conversion: '24' });
      await createProductUnitRecord(productId, 'pallet', { conversion: '240' });

      const response = await request(app).get('/api/stock?pageSize=100').set('Cookie', adminCookies).expect(200);
      const row = (response.body.data as { productId: string; units: StockUnitBody[] }[]).find(
        (entry) => entry.productId === productId,
      );

      // The base unit first: it is what the threshold, the movements and the
      // reorder status are all counted in.
      expect(row?.units[0]).toMatchObject({ name: 'pcs', conversion: '1', quantity: '100', isBase: true });
      // Converted in the database's decimal arithmetic, not in the browser:
      // 100 / 24 in floating point is 4.166666666666667.
      expect(row?.units[1]).toMatchObject({ name: 'ctn', conversion: '24', quantity: '4.167', isBase: false });
      expect(row?.units[2]).toMatchObject({ name: 'pallet', quantity: '0.417', isBase: false });
    });

    it('leaves a retired pack size out of the breakdown', async () => {
      // A pack that is no longer a way this shop handles the goods is not a
      // way to read its holding either — and showing one invites recording it.
      await createProductUnitRecord(productId, 'ctn', { conversion: '24' });
      await prisma.productUnit.updateMany({ where: { productId }, data: { active: false } });

      const response = await request(app).get(`/api/stock/${productId}`).set('Cookie', adminCookies).expect(200);

      expect((response.body.data.units as StockUnitBody[]).map((unit) => unit.name)).toEqual(['pcs']);
    });

    it('agrees with the shared status function, so SQL and TypeScript cannot drift apart', async () => {
      const { rows } = await listStockLevels({
        search: '',
        status: 'all',
        categoryId: 'all',
        stockStatus: 'all',
        page: 1,
        pageSize: 100,
      });

      const business = await prisma.business.findFirstOrThrow({ select: { lowStockThreshold: true } });
      for (const row of rows) {
        expect(deriveStockStatus(row.currentStock, row.minimumStock, business.lowStockThreshold.toString())).toBe(row.status);
      }
    });

    it('filters by stock status, category and search term', async () => {
      const low = await request(app).get('/api/stock?stockStatus=LOW_STOCK').set('Cookie', adminCookies).expect(200);
      expect(low.body.data).toHaveLength(1);
      expect(low.body.data[0].productId).toBe(lowId);

      const out = await request(app).get('/api/stock?stockStatus=OUT_OF_STOCK').set('Cookie', adminCookies).expect(200);
      expect(out.body.data.map((row: { productId: string }) => row.productId)).toEqual([outId]);

      const bySku = await request(app).get('/api/stock?search=RICE-5').set('Cookie', adminCookies).expect(200);
      expect(bySku.body.data).toHaveLength(1);

      const otherCategory = await createCategoryRecord({ name: 'Dairy' });
      const byCategory = await request(app)
        .get(`/api/stock?categoryId=${otherCategory.id}`)
        .set('Cookie', adminCookies)
        .expect(200);
      expect(byCategory.body.data).toHaveLength(0);
    });

    it('paginates and reports totals', async () => {
      const response = await request(app).get('/api/stock?page=1&pageSize=2').set('Cookie', adminCookies).expect(200);
      expect(response.body.data).toHaveLength(2);
      expect(response.body.meta).toMatchObject({ total: 3, page: 1, pageSize: 2, pageCount: 2 });
    });

    it('summarises counts by status across active products', async () => {
      const response = await request(app).get('/api/stock/summary').set('Cookie', adminCookies).expect(200);
      expect(response.body.data).toEqual({ totalProducts: 3, inStock: 1, lowStock: 1, outOfStock: 1 });
    });

    it('excludes inactive products from the summary', async () => {
      await prisma.product.update({ where: { id: outId }, data: { active: false } });
      const response = await request(app).get('/api/stock/summary').set('Cookie', adminCookies).expect(200);
      expect(response.body.data).toMatchObject({ totalProducts: 2, outOfStock: 0 });
    });
  });

  describe('history and reconciliation', () => {
    beforeEach(async () => {
      await postMovement({ productId, movementType: 'OPENING', quantity: '100' }).expect(201);
      await postMovement({ productId, movementType: 'ADJUSTMENT', direction: 'OUT', quantity: '20' }).expect(201);
      await postMovement({ productId, movementType: 'ENTRY', quantity: '50' }).expect(201);
      await postMovement({ productId, movementType: 'RETURN', quantity: '5' }).expect(201);
    });

    it('returns the movement history newest first, with the balance after each movement', async () => {
      const response = await request(app)
        .get(`/api/stock/movements?productId=${productId}`)
        .set('Cookie', adminCookies)
        .expect(200);

      expect(response.body.meta.total).toBe(4);
      const balances = response.body.data.map((row: { resultingStock: string }) => row.resultingStock);
      expect(balances).toEqual(['135', '130', '80', '100']);
    });

    it('names the product and the person who recorded each movement', async () => {
      const response = await request(app)
        .get(`/api/stock/movements?productId=${productId}&pageSize=1`)
        .set('Cookie', adminCookies)
        .expect(200);

      expect(response.body.data[0]).toMatchObject({
        productName: 'Basmati Rice 5kg',
        sku: 'RICE-5KG',
        createdByName: 'Test User',
        referenceType: 'MANUAL',
      });
    });

    it('filters the movement log by product and by movement type', async () => {
      const other = await createProductRecord(categoryId, { name: 'Wheat Flour 10kg', sku: 'FLOUR-10KG' });
      await postMovement({ productId: other.id, movementType: 'OPENING', quantity: '7' }).expect(201);

      const all = await request(app).get('/api/stock/movements').set('Cookie', adminCookies).expect(200);
      expect(all.body.meta.total).toBe(5);

      const openings = await request(app)
        .get('/api/stock/movements?movementType=OPENING')
        .set('Cookie', adminCookies)
        .expect(200);
      expect(openings.body.meta.total).toBe(2);

      const forProduct = await request(app)
        .get(`/api/stock/movements?productId=${other.id}`)
        .set('Cookie', adminCookies)
        .expect(200);
      expect(forProduct.body.meta.total).toBe(1);
    });

    it('reconciles the cached quantity against the sum of its movements', async () => {
      const response = await request(app).get(`/api/stock/${productId}`).set('Cookie', adminCookies).expect(200);

      // 100 − 20 + 50 + 5 = 135
      expect(response.body.data).toMatchObject({ currentStock: '135', movementsTotal: '135', reconciles: true });
    });

    it('reports a mismatch rather than hiding it if the cache is corrupted out of band', async () => {
      await prisma.product.update({ where: { id: productId }, data: { currentStock: '999' } });

      const response = await request(app).get(`/api/stock/${productId}`).set('Cookie', adminCookies).expect(200);
      expect(response.body.data).toMatchObject({ currentStock: '999', movementsTotal: '135', reconciles: false });
    });

    it('rejects an unknown or malformed product identifier', async () => {
      await request(app)
        .get('/api/stock/99999999-9999-4999-8999-999999999999')
        .set('Cookie', adminCookies)
        .expect(404);
      await request(app).get('/api/stock/not-a-uuid').set('Cookie', adminCookies).expect(422);
    });
  });

  describe('the database backstop', () => {
    it('refuses a negative quantity written straight to the table', async () => {
      // The rule users meet is in postStockTransaction, under the row lock, and
      // that is what produces a readable error. This asserts the constraint
      // underneath it: a seed, a repair script or a future service that writes
      // currentStock without going through the stock service still cannot leave
      // the catalogue in a state the business rules call impossible.
      await expect(
        prisma.product.update({ where: { id: productId }, data: { currentStock: '-1' } }),
      ).rejects.toThrow(/Product_currentStock_non_negative|check constraint/i);
    });

    it('allows exactly zero, which is a legitimate resting state', async () => {
      await expect(
        prisma.product.update({ where: { id: productId }, data: { currentStock: '0' } }),
      ).resolves.toMatchObject({ id: productId });
    });

    it('leaves the quantity untouched when the write is refused', async () => {
      await postMovement({ productId, movementType: 'OPENING', quantity: '7' }).expect(201);
      await expect(
        prisma.product.update({ where: { id: productId }, data: { currentStock: '-0.001' } }),
      ).rejects.toThrow();
      expect(await getCurrentStock(productId)).toBe('7');
    });
  });
  describe('service helpers', () => {
    it('reads the cached quantity without changing anything', async () => {
      // validateAvailableStock used to live here as a pre-flight helper. It
      // was removed: nothing called it, and an exported function shaped like a
      // stock gate invites a future caller to treat it as one. Availability is
      // decided in postStockTransaction, under the row lock, and nowhere else.
      await postMovement({ productId, movementType: 'OPENING', quantity: '10' }).expect(201);

      expect(await getCurrentStock(productId)).toBe('10');
      expect(await prisma.stockTransaction.count({ where: { productId } })).toBe(1);
    });
  });
});
