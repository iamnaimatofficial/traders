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
import {
  createCategoryRecord,
  createCustomerTypeRecord,
  createProductRecord,
  createProductUnitRecord,
  customerCodeFixture,
} from '../helpers/master-data.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/**
 * Purchases.
 *
 * A stock entry that carries a cost is a purchase, and a purchase does three
 * things together: it brings the stock in, it raises what the supplier is owed,
 * and it moves the product's cost price to the weighted average. The point of
 * most of these tests is the word "together" — that none of the three can
 * happen without the others, and that none of them reaches backwards into
 * profit already reported.
 */

interface ReportBody {
  columns: { key: string; header: string }[];
  rows: Record<string, string | number | null>[];
  totals: Record<string, string>;
}

suite('purchases', () => {
  let app: Express;
  let adminCookies: string[];
  let categoryId: string;
  let supplierId: string;
  let otherSupplierId: string;
  let riceId: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });

  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    await prisma.business.updateMany({ data: { timezone: 'Asia/Karachi', currency: 'PKR' } });

    const admin = await createTestUser({ role: 'administrator' });
    adminCookies = await signIn(app, admin);

    categoryId = (await createCategoryRecord({ name: 'Grains' })).id;
    supplierId = (await prisma.supplier.create({ data: { companyName: 'Punjab Mills' } })).id;
    otherSupplierId = (await prisma.supplier.create({ data: { companyName: 'Sindh Traders' } })).id;
    riceId = (
      await createProductRecord(categoryId, {
        name: 'Basmati Rice 5kg',
        sku: 'RICE-5KG',
        unit: 'bag',
        purchasePrice: '2000',
        sellingPrice: '2500',
      })
    ).id;
  });

  const post = (body: Record<string, unknown>) =>
    request(app).post('/api/stock/movements').set('Cookie', adminCookies).send(body);

  const opening = (productId: string, quantity: string) =>
    post({ productId, movementType: 'OPENING', quantity }).expect(201);

  const buy = (body: Record<string, unknown>) =>
    post({ productId: riceId, movementType: 'ENTRY', ...body });

  const product = (productId = riceId) =>
    prisma.product.findUniqueOrThrow({ where: { id: productId }, select: { purchasePrice: true, currentStock: true } });

  /** What the shop owes a supplier: the sum of their ledger. */
  const owed = async (id = supplierId) =>
    (await prisma.supplierTransaction.aggregate({ where: { supplierId: id }, _sum: { amount: true } }))._sum.amount?.toString() ??
    '0';

  const report = async (query = ''): Promise<ReportBody> =>
    (await request(app).get(`/api/reports/purchases${query ? `?${query}` : ''}`).set('Cookie', adminCookies).expect(200)).body
      .data;

  describe('a priced stock entry', () => {
    beforeEach(async () => {
      await opening(riceId, '100');
    });

    it('brings the stock in, posts the supplier balance and moves the cost together', async () => {
      const response = await buy({ quantity: '50', unitCost: '2300', supplierId }).expect(201);

      // 50 bags at 2,300 is 115,000. With 100 bags already on the shelf at 2,000
      // the average comes to (200,000 + 115,000) / 150 = 2,100.
      expect(response.body.data.purchase).toEqual({
        totalCost: '115000',
        supplierName: 'Punjab Mills',
        costPrice: '2100',
        previousCostPrice: '2000',
      });

      const after = await product();
      expect(after.currentStock.toString()).toBe('150');
      expect(after.purchasePrice.toString()).toBe('2100');

      // The supplier is owed what the delivery cost, traced back to the movement.
      expect(await owed()).toBe('115000');
      const ledger = await prisma.supplierTransaction.findFirstOrThrow({ where: { supplierId } });
      expect(ledger).toMatchObject({ type: 'INVOICE', referenceType: 'PURCHASE', referenceId: response.body.data.movementId });
      expect(ledger.notes).toContain('Basmati Rice 5kg');

      // And the movement itself remembers what it cost and from whom.
      const movement = await prisma.stockTransaction.findUniqueOrThrow({ where: { id: response.body.data.movementId } });
      expect(movement).toMatchObject({ supplierId, costEstimated: false });
      expect(movement.unitCost?.toString()).toBe('2300');
      expect(movement.totalCost?.toString()).toBe('115000');
    });

    it('prices a delivery in the unit it arrived in, and averages in the unit stock is counted in', async () => {
      // Cartons of 24 bought for 4,800 each, into a product counted in bags.
      const pack = await createProductUnitRecord(riceId, 'ctn', { conversion: '24' });

      const response = await buy({ quantity: '2', unitId: pack.unitId, unitCost: '4800', supplierId }).expect(201);

      // 2 cartons at 4,800 is 9,600, for 48 bags: 200 a bag. With 100 bags at
      // 2,000 already held: (200,000 + 9,600) / 148 = 1,416.22…
      expect(response.body.data.purchase.totalCost).toBe('9600');
      expect(response.body.data.purchase.costPrice).toBe('1416.22');
      expect((await product()).currentStock.toString()).toBe('148');
      expect(await owed()).toBe('9600');

      const movement = await prisma.stockTransaction.findUniqueOrThrow({ where: { id: response.body.data.movementId } });
      expect(movement.unitName).toBe('ctn');
      expect(movement.unitCost?.toString()).toBe('4800');
    });

    it('records a purchase with no supplier, moving the cost and owing nobody', async () => {
      // Bought for cash from a stall: there is no supplier to owe.
      const response = await buy({ quantity: '50', unitCost: '2300' }).expect(201);

      expect(response.body.data.purchase).toMatchObject({ supplierName: null, costPrice: '2100' });
      expect(await prisma.supplierTransaction.count()).toBe(0);
      expect((await product()).purchasePrice.toString()).toBe('2100');
    });

    it('leaves a plain entry exactly as it always was', async () => {
      const response = await buy({ quantity: '50' }).expect(201);

      expect(response.body.data.purchase).toBeUndefined();
      expect((await product()).purchasePrice.toString()).toBe('2000');
      expect(await prisma.supplierTransaction.count()).toBe(0);

      const movement = await prisma.stockTransaction.findUniqueOrThrow({ where: { id: response.body.data.movementId } });
      expect(movement.unitCost).toBeNull();
      expect(movement.totalCost).toBeNull();
      expect(movement.supplierId).toBeNull();
    });

    it('shows up in what the shop owes, on the supplier outstanding report', async () => {
      await prisma.supplierTransaction.create({
        data: {
          supplierId,
          type: 'OPENING_BALANCE',
          amount: '15000',
          createdById: (await prisma.user.findFirstOrThrow()).id,
        },
      });

      await buy({ quantity: '50', unitCost: '2300', supplierId }).expect(201);

      const body = await request(app).get('/api/reports/credit-suppliers').set('Cookie', adminCookies).expect(200);
      const row = (body.body.data.rows as Record<string, string>[]).find((entry) => entry.supplier === 'Punjab Mills');

      // 15,000 owed already, plus the 115,000 delivery.
      expect(Number(row?.balance)).toBe(130_000);
    });

    it('never rewrites a sale made before the cost moved', async () => {
      const typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
      const customerId = (await prisma.customer.create({ data: { code: customerCodeFixture(), name: 'Ali Traders', typeId } })).id;
      const sell = () =>
        request(app)
          .post('/api/invoices')
          .set('Cookie', adminCookies)
          .send({ customerId, items: [{ productId: riceId, quantity: '1', unitPrice: '2500' }] })
          .expect(201);

      const first = await sell();
      await buy({ quantity: '50', unitCost: '2300', supplierId }).expect(201);
      const second = await sell();

      const costOf = async (invoiceId: string) =>
        (await prisma.invoiceItem.findFirstOrThrow({ where: { invoiceId } })).purchasePrice.toString();

      // Profit already reported on the first sale does not move; only a sale made
      // after the purchase is costed at the new average. The first sale took a
      // bag, so 99 were on the shelf when the delivery landed:
      // (99 × 2,000 + 115,000) / 149 = 2,100.67.
      expect(await costOf(first.body.data.invoice.id)).toBe('2000');
      expect(await costOf(second.body.data.invoice.id)).toBe('2100.67');
    });
  });

  describe('what is refused', () => {
    beforeEach(async () => {
      await opening(riceId, '100');
    });

    it('refuses a supplier with no cost', async () => {
      const response = await buy({ quantity: '50', supplierId }).expect(422);

      expect(JSON.stringify(response.body)).toContain('what it cost');
      expect((await product()).currentStock.toString()).toBe('100');
    });

    it.each(['OPENING', 'RETURN', 'ADJUSTMENT'])('refuses a cost on a %s', async (movementType) => {
      // A price on stock that was never bought would move the product's cost.
      const productId = (await createProductRecord(categoryId, { name: `Other ${movementType}`, sku: `O-${movementType}` })).id;
      await post({ productId, movementType, direction: 'IN', quantity: '5', unitCost: '100' }).expect(422);
      expect((await product(productId)).purchasePrice.toString()).toBe('100');
    });

    it('refuses an inactive supplier, and leaves no trace of the attempt', async () => {
      await prisma.supplier.update({ where: { id: supplierId }, data: { active: false } });
      const movementsBefore = await prisma.stockTransaction.count();

      await buy({ quantity: '50', unitCost: '2300', supplierId }).expect(422);

      // The supplier check sits inside the same transaction as the stock write,
      // so a refusal rolls the whole thing back: nothing received, nothing owed,
      // no price moved.
      const after = await product();
      expect(after.currentStock.toString()).toBe('100');
      expect(after.purchasePrice.toString()).toBe('2000');
      expect(await prisma.stockTransaction.count()).toBe(movementsBefore);
      expect(await prisma.supplierTransaction.count()).toBe(0);
    });

    it('refuses a supplier that does not exist', async () => {
      await buy({ quantity: '50', unitCost: '2300', supplierId: '99999999-9999-4999-8999-999999999999' }).expect(404);
      expect((await product()).currentStock.toString()).toBe('100');
    });

    it('refuses a cost so small the total rounds to nothing', async () => {
      const response = await buy({ quantity: '0.001', unitCost: '0.01', supplierId }).expect(422);

      expect(JSON.stringify(response.body)).toContain('rounds to zero');
      expect(await prisma.supplierTransaction.count()).toBe(0);
    });
  });

  describe('two purchases at once', () => {
    it('ends at the same cost whichever lands first, and loses neither', async () => {
      await opening(riceId, '100');

      // Both are read against the same shelf unless the row lock serialises
      // them. Without it one average would overwrite the other and the cost
      // would reflect only one of the deliveries.
      const [a, b] = await Promise.all([
        buy({ quantity: '50', unitCost: '2300', supplierId }),
        buy({ quantity: '50', unitCost: '2500', supplierId }),
      ]);
      expect([a.status, b.status]).toEqual([201, 201]);

      // (100 × 2,000 + 115,000 + 125,000) / 200 = 2,200 in either order.
      const after = await product();
      expect(after.currentStock.toString()).toBe('200');
      expect(after.purchasePrice.toString()).toBe('2200');
      expect(await owed()).toBe('240000');
      expect(await prisma.supplierTransaction.count({ where: { supplierId } })).toBe(2);
    });
  });

  describe('the purchases report', () => {
    beforeEach(async () => {
      await opening(riceId, '100');
    });

    it('lists the deliveries, newest first, with who from and what they cost', async () => {
      await buy({ quantity: '50', unitCost: '2300', supplierId }).expect(201);
      await buy({ quantity: '10', unitCost: '2400', supplierId: otherSupplierId }).expect(201);

      const body = await report();

      expect(body.rows.map((row) => row.supplier)).toEqual(['Sindh Traders', 'Punjab Mills']);
      expect(body.rows[1]).toMatchObject({
        product: 'Basmati Rice 5kg',
        quantity: '50',
        unit: 'bag',
        unitCost: '2300',
        total: '115000',
        basis: 'Recorded',
      });
      expect(body.totals.total).toBe('139000');
    });

    it('leaves opening stock out, because it is where the shelf started and not something bought', async () => {
      const body = await report();

      // The 100 opening bags are on the shelf but are not a purchase; counting
      // them would swell every purchases figure by the whole opening position.
      expect(body.rows).toEqual([]);
    });

    it('lists an unpriced entry with its cost blank rather than leaving the delivery out', async () => {
      await buy({ quantity: '50', unitCost: '2300', supplierId }).expect(201);
      await buy({ quantity: '20' }).expect(201);

      const body = await report();
      const unpriced = body.rows.find((row) => row.quantity === '20');

      expect(unpriced).toMatchObject({ unitCost: null, total: null, basis: 'No cost recorded' });
      // It contributes nothing to the total — it is not zero, it is unknown.
      expect(body.totals.total).toBe('115000');
    });

    it('marks an estimated cost as such, so it cannot be mistaken for a price paid', async () => {
      const movement = await prisma.stockTransaction.findFirstOrThrow({ where: { movementType: 'OPENING' } });
      await prisma.stockTransaction.update({
        where: { id: movement.id },
        data: { movementType: 'ENTRY', unitCost: '2000', totalCost: '200000', costEstimated: true },
      });

      const body = await report();

      expect(body.rows[0]).toMatchObject({ total: '200000', basis: 'Estimated' });
    });

    it('filters by supplier and searches by supplier name', async () => {
      await buy({ quantity: '50', unitCost: '2300', supplierId }).expect(201);
      await buy({ quantity: '10', unitCost: '2400', supplierId: otherSupplierId }).expect(201);

      expect((await report(`supplierId=${supplierId}`)).rows.map((row) => row.supplier)).toEqual(['Punjab Mills']);
      expect((await report('search=Sindh')).rows.map((row) => row.supplier)).toEqual(['Sindh Traders']);
      expect((await report('search=Nobody')).rows).toEqual([]);
    });

    it('is listed under the stock reports, and can be exported', async () => {
      await buy({ quantity: '50', unitCost: '2300', supplierId }).expect(201);

      const catalogue = await request(app).get('/api/reports').set('Cookie', adminCookies).expect(200);
      const entry = (catalogue.body.data as { key: string; group: string }[]).find((row) => row.key === 'purchases');
      expect(entry?.group).toBe('Stock');

      await request(app).get('/api/reports/purchases/export?format=xlsx').set('Cookie', adminCookies).expect(200);
      await request(app).get('/api/reports/purchases/export?format=pdf').set('Cookie', adminCookies).expect(200);
    });
  });

  describe('the movement history', () => {
    it('shows what an entry cost and who it came from', async () => {
      await opening(riceId, '100');
      await buy({ quantity: '50', unitCost: '2300', supplierId }).expect(201);

      const response = await request(app)
        .get(`/api/stock/movements?productId=${riceId}&movementType=ENTRY`)
        .set('Cookie', adminCookies)
        .expect(200);

      expect(response.body.data[0]).toMatchObject({
        unitCost: '2300',
        totalCost: '115000',
        supplierName: 'Punjab Mills',
        costEstimated: false,
      });
    });
  });

  describe('the database backstop', () => {
    it('refuses a cost written straight onto a movement that is not an entry', async () => {
      // The service never does this, and the request schema refuses it. This is
      // the constraint underneath both: a seed, a repair script or a future
      // service cannot put a price on stock that was never bought.
      await opening(riceId, '100');
      const movement = await prisma.stockTransaction.findFirstOrThrow({ where: { movementType: 'OPENING' } });

      await expect(
        prisma.stockTransaction.update({ where: { id: movement.id }, data: { unitCost: '5', totalCost: '500' } }),
      ).rejects.toThrow(/StockTransaction_purchase_fields_check|check constraint/i);
    });

    it('refuses a unit cost with no total, which would leave the ledger amount unknowable', async () => {
      await opening(riceId, '100');
      await buy({ quantity: '50', unitCost: '2300', supplierId }).expect(201);
      const entry = await prisma.stockTransaction.findFirstOrThrow({ where: { movementType: 'ENTRY' } });

      await expect(
        prisma.stockTransaction.update({ where: { id: entry.id }, data: { totalCost: null } }),
      ).rejects.toThrow(/StockTransaction_purchase_fields_check|check constraint/i);
    });

    it('stops a supplier with purchases from being deleted out from under them', async () => {
      await opening(riceId, '100');
      await buy({ quantity: '50', unitCost: '2300', supplierId }).expect(201);

      await expect(prisma.supplier.delete({ where: { id: supplierId } })).rejects.toThrow();
    });
  });
});
