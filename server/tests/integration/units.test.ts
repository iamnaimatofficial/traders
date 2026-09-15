import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { countPages } from '../../src/modules/documents/pdf.js';
import { getCurrentStock } from '../../src/modules/stock/stock.service.js';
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
  ensureUnitRecord,
  customerCodeFixture,
} from '../helpers/master-data.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/**
 * Units of measure, multi-unit products, and the sale of a product in a unit
 * other than the one its stock is counted in.
 */
suite('units, selling units and multi-unit sales', () => {
  let app: Express;
  let adminCookies: string[];
  let staffCookies: string[];
  let categoryId: string;
  let customerId: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });

  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    adminCookies = await signIn(app, await createTestUser({ role: 'administrator' }));
    staffCookies = await signIn(app, await createTestUser({ role: 'staff' }));
    categoryId = (await createCategoryRecord({ name: 'Snacks' })).id;
    const typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
    customerId = (await prisma.customer.create({ data: { code: customerCodeFixture(), name: 'Naimat Store', typeId } })).id;
  });

  const stockUp = (productId: string, quantity: string) =>
    request(app)
      .post('/api/stock/movements')
      .set('Cookie', adminCookies)
      .send({ productId, movementType: 'OPENING', quantity })
      .expect(201);

  const createInvoice = (body: Record<string, unknown>) =>
    request(app).post('/api/invoices').set('Cookie', staffCookies).send(body);

  describe('/api/units', () => {
    it('requires a session and lets Staff read but not write', async () => {
      await request(app).get('/api/units').expect(401);
      await request(app).get('/api/units').set('Cookie', staffCookies).expect(200);
      await request(app).post('/api/units').set('Cookie', staffCookies).send({ name: 'ctn' }).expect(403);
    });

    it('creates a unit, trimmed, and rejects a case-insensitive duplicate', async () => {
      const created = await request(app).post('/api/units').set('Cookie', adminCookies).send({ name: '  ctn ' }).expect(201);
      expect(created.body.data).toMatchObject({ name: 'ctn', active: true, productCount: 0 });

      const duplicate = await request(app).post('/api/units').set('Cookie', adminCookies).send({ name: 'CTN' }).expect(409);
      expect(duplicate.body.error.details.fieldErrors.name).toBeDefined();
    });

    it('counts the products that use a unit as base or selling unit', async () => {
      const bag = await ensureUnitRecord('bag');
      const product = await createProductRecord(categoryId, { unit: 'pcs' });
      await createProductUnitRecord(product.id, 'bag', { conversion: '5' });

      const response = await request(app).get(`/api/units/${bag.id}`).set('Cookie', staffCookies).expect(200);
      expect(response.body.data.productCount).toBe(1);
    });

    it('deactivates a unit without touching the products that use it', async () => {
      const bag = await ensureUnitRecord('bag');
      const product = await createProductRecord(categoryId, { unit: 'bag' });

      await request(app).patch(`/api/units/${bag.id}`).set('Cookie', adminCookies).send({ active: false }).expect(200);

      const stored = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
      expect(stored.baseUnitId).toBe(bag.id);

      // …but it can no longer be newly assigned.
      const refused = await request(app)
        .post('/api/products')
        .set('Cookie', staffCookies)
        .send({ name: 'Late Bag', sku: 'LATE', categoryId, unit: 'bag', purchasePrice: '1', sellingPrice: '2' })
        .expect(422);
      expect(refused.body.error.details.fieldErrors.unit).toBeDefined();
    });
  });

  describe('products with selling units', () => {
    it('creates a product with a base unit by name and a carton with its own price and barcode', async () => {
      await ensureUnitRecord('pcs');
      const ctn = await ensureUnitRecord('ctn');

      const response = await request(app)
        .post('/api/products')
        .set('Cookie', staffCookies)
        .send({
          name: 'Tastoo Chips',
          sku: 'tastoo',
          barcode: 'PC-1',
          categoryId,
          unit: 'pcs',
          purchasePrice: '15',
          sellingPrice: '20',
          units: [{ unitId: ctn.id, conversion: '24', sellingPrice: '450', barcode: 'CTN-1' }],
        })
        .expect(201);

      expect(response.body.data).toMatchObject({ unit: 'pcs', sellingPrice: '20' });
      expect(response.body.data.units).toEqual([
        expect.objectContaining({ unitId: ctn.id, unitName: 'ctn', conversion: '24', sellingPrice: '450', barcode: 'CTN-1' }),
      ]);
    });

    it('rejects the base unit as a selling unit and an unknown unit name', async () => {
      const pcs = await ensureUnitRecord('pcs');

      const sameUnit = await request(app)
        .post('/api/products')
        .set('Cookie', staffCookies)
        .send({
          name: 'Twice',
          sku: 'TWICE',
          categoryId,
          baseUnitId: pcs.id,
          purchasePrice: '1',
          sellingPrice: '2',
          units: [{ unitId: pcs.id, conversion: '1', sellingPrice: '2' }],
        })
        .expect(422);
      expect(sameUnit.body.error.details.fieldErrors['units.0.unitId']).toBeDefined();

      const unknown = await request(app)
        .post('/api/products')
        .set('Cookie', staffCookies)
        .send({ name: 'Unknown', sku: 'UNK', categoryId, unit: 'sack', purchasePrice: '1', sellingPrice: '2' })
        .expect(422);
      expect(unknown.body.error.details.fieldErrors.unit).toBeDefined();
    });

    it('keeps barcodes unique across products and their units, naming the field', async () => {
      const ctn = await ensureUnitRecord('ctn');
      await createProductRecord(categoryId, { barcode: 'TAKEN' });

      const response = await request(app)
        .post('/api/products')
        .set('Cookie', staffCookies)
        .send({
          name: 'Clash',
          sku: 'CLASH',
          categoryId,
          unit: 'pcs',
          purchasePrice: '1',
          sellingPrice: '2',
          units: [{ unitId: ctn.id, conversion: '12', sellingPrice: '20', barcode: 'TAKEN' }],
        })
        .expect(409);
      expect(response.body.error.details.fieldErrors['units.0.barcode']).toBeDefined();
    });

    it('replaces the selling units as a set on edit and finds a product by a unit barcode', async () => {
      const product = await createProductRecord(categoryId, { unit: 'pcs', name: 'Biscuits' });
      await createProductUnitRecord(product.id, 'box', { conversion: '6', barcode: 'BOX-1' });
      const ctn = await ensureUnitRecord('ctn');

      const updated = await request(app)
        .patch(`/api/products/${product.id}`)
        .set('Cookie', staffCookies)
        .send({ units: [{ unitId: ctn.id, conversion: '48', sellingPrice: '900', barcode: 'CTN-9' }] })
        .expect(200);
      expect(updated.body.data.units.map((unit: { unitName: string }) => unit.unitName)).toEqual(['ctn']);

      const search = await request(app).get('/api/products?search=CTN-9').set('Cookie', staffCookies).expect(200);
      expect(search.body.data.map((row: { id: string }) => row.id)).toEqual([product.id]);
    });
  });

  describe('receiving stock in a pack unit', () => {
    const postMovement = (body: Record<string, unknown>) =>
      request(app).post('/api/stock/movements').set('Cookie', adminCookies).send(body);

    it('converts an entry in cartons to base units and records both', async () => {
      const product = await createProductRecord(categoryId, { unit: 'pkt' });
      const carton = await createProductUnitRecord(product.id, 'ctn', { conversion: '24', sellingPrice: '450' });

      await postMovement({ productId: product.id, movementType: 'ENTRY', quantity: '50', unitId: carton.unitId }).expect(201);

      // 50 cartons of 24 is 1200 packets on the shelf.
      expect((await getCurrentStock(product.id)).toString()).toBe('1200');

      const movement = await prisma.stockTransaction.findFirstOrThrow({ where: { productId: product.id } });
      expect(movement.quantity.toString()).toBe('1200');
      expect(movement.enteredQuantity.toString()).toBe('50');
      expect(movement.conversion.toString()).toBe('24');
      expect(movement.unitName).toBe('ctn');
      expect(movement.resultingStock.toString()).toBe('1200');
    });

    it('works for any unit the product defines, not just cartons', async () => {
      const product = await createProductRecord(categoryId, { unit: 'pcs' });
      const box = await createProductUnitRecord(product.id, 'box', { conversion: '12', sellingPrice: '200' });
      const dozen = await createProductUnitRecord(product.id, 'dozen', { conversion: '12', sellingPrice: '210' });
      const bag = await createProductUnitRecord(product.id, 'bag', { conversion: '2.5', sellingPrice: '60' });

      await postMovement({ productId: product.id, movementType: 'OPENING', quantity: '10', unitId: box.unitId }).expect(201);
      await postMovement({ productId: product.id, movementType: 'ENTRY', quantity: '2', unitId: dozen.unitId }).expect(201);
      // A fractional conversion is legitimate: a bag holding two and a half.
      await postMovement({ productId: product.id, movementType: 'ENTRY', quantity: '4', unitId: bag.unitId }).expect(201);

      // 120 + 24 + 10 = 154
      expect((await getCurrentStock(product.id)).toString()).toBe('154');

      const units = (
        await prisma.stockTransaction.findMany({ where: { productId: product.id }, orderBy: { createdAt: 'asc' } })
      ).map((m) => m.unitName + ':' + m.enteredQuantity.toString() + '=' + m.quantity.toString());
      expect(units).toEqual(['box:10=120', 'dozen:2=24', 'bag:4=10']);
    });

    it('refuses a unit the product is not handled in, and a retired one', async () => {
      const product = await createProductRecord(categoryId, { unit: 'pkt' });
      const carton = await createProductUnitRecord(product.id, 'ctn', { conversion: '24', sellingPrice: '450' });
      const stranger = await ensureUnitRecord('bundle');

      const unknown = await postMovement({
        productId: product.id, movementType: 'ENTRY', quantity: '5', unitId: stranger.id,
      }).expect(422);
      expect(unknown.body.error.details.fieldErrors.unitId).toBeDefined();

      // Retire the carton, then try to receive in it. The row still exists so
      // old movements read, which is exactly why it must be refused explicitly.
      await request(app).patch('/api/products/' + product.id).set('Cookie', staffCookies).send({ units: [] }).expect(200);
      await postMovement({ productId: product.id, movementType: 'ENTRY', quantity: '5', unitId: carton.unitId }).expect(422);

      expect((await getCurrentStock(product.id)).toString()).toBe('0');
    });

    it('takes the conversion from the product, never from the request', async () => {
      const product = await createProductRecord(categoryId, { unit: 'pkt' });
      const carton = await createProductUnitRecord(product.id, 'ctn', { conversion: '24', sellingPrice: '450' });

      // A caller inventing its own conversion could otherwise move any quantity
      // of stock it liked by claiming a carton holds a thousand.
      await postMovement({
        productId: product.id,
        movementType: 'ENTRY',
        quantity: '1',
        unitId: carton.unitId,
        conversion: '1000',
        baseQuantity: '1000',
      }).expect(201);

      expect((await getCurrentStock(product.id)).toString()).toBe('24');
    });

    it('carries a distributor through a repack without rewriting the past', async () => {
      // The scenario end to end, in one product's life.
      const product = await createProductRecord(categoryId, { unit: 'pkt', sellingPrice: '10' });
      const carton = await createProductUnitRecord(product.id, 'ctn', { conversion: '24', sellingPrice: '240' });

      await postMovement({ productId: product.id, movementType: 'OPENING', quantity: '100' }).expect(201);
      await postMovement({ productId: product.id, movementType: 'ENTRY', quantity: '50', unitId: carton.unitId }).expect(201);
      expect((await getCurrentStock(product.id)).toString()).toBe('1300');

      await createInvoice({
        customerId,
        items: [{ productId: product.id, unitId: carton.unitId, quantity: '10', unitPrice: '240' }],
      }).expect(201);
      expect((await getCurrentStock(product.id)).toString()).toBe('1060');

      await postMovement({ productId: product.id, movementType: 'RETURN', quantity: '2', unitId: carton.unitId }).expect(201);
      expect((await getCurrentStock(product.id)).toString()).toBe('1108');

      await postMovement({ productId: product.id, movementType: 'ADJUSTMENT', direction: 'OUT', quantity: '8' }).expect(201);
      expect((await getCurrentStock(product.id)).toString()).toBe('1100');

      // The supplier repacks: a carton is now 30. Future entries use the new
      // figure; nothing already recorded moves.
      await request(app)
        .patch('/api/products/' + product.id)
        .set('Cookie', staffCookies)
        .send({ units: [{ unitId: carton.unitId, conversion: '30', sellingPrice: '300' }] })
        .expect(200);

      await postMovement({ productId: product.id, movementType: 'ENTRY', quantity: '10', unitId: carton.unitId }).expect(201);
      expect((await getCurrentStock(product.id)).toString()).toBe('1400');

      // The 50-carton receipt still says what it said when it was made.
      const first = await prisma.stockTransaction.findFirstOrThrow({
        where: { productId: product.id, movementType: 'ENTRY' },
        orderBy: { createdAt: 'asc' },
      });
      expect(first.conversion.toString()).toBe('24');
      expect(first.enteredQuantity.toString()).toBe('50');
      expect(first.quantity.toString()).toBe('1200');

      // And the cache still reconciles with the sum of every movement.
      const detail = await request(app).get('/api/stock/' + product.id).set('Cookie', adminCookies).expect(200);
      expect(detail.body.data).toMatchObject({ currentStock: '1400', movementsTotal: '1400', reconciles: true });
    });
    it('still accepts a plain base-unit entry, and records the base unit on it', async () => {
      const product = await createProductRecord(categoryId, { unit: 'pkt' });
      await postMovement({ productId: product.id, movementType: 'ENTRY', quantity: '30' }).expect(201);

      const movement = await prisma.stockTransaction.findFirstOrThrow({ where: { productId: product.id } });
      expect(movement.unitName).toBe('pkt');
      expect(movement.conversion.toString()).toBe('1');
      expect(movement.enteredQuantity.toString()).toBe('30');
      expect(movement.quantity.toString()).toBe('30');
    });
  });
  describe('retiring a selling unit', () => {
    it('retires a removed pack instead of deleting it, and stops it being sold', async () => {
      // Regression: removing a unit deleted the row outright, throwing away the
      // pack's conversion and freeing its barcode while sold invoice lines still
      // referred to it by name.
      const product = await createProductRecord(categoryId, { unit: 'pcs' });
      const carton = await createProductUnitRecord(product.id, 'ctn', { conversion: '24', sellingPrice: '450' });
      await stockUp(product.id, '100');

      await createInvoice({
        customerId,
        items: [{ productId: product.id, unitId: carton.unitId, quantity: '1', unitPrice: '450' }],
      }).expect(201);

      // Saving the product with an empty unit list removes the carton.
      await request(app)
        .patch('/api/products/' + product.id)
        .set('Cookie', staffCookies)
        .send({ units: [] })
        .expect(200);

      // The row survives, carrying its conversion and its barcode.
      const retired = await prisma.productUnit.findFirstOrThrow({
        where: { productId: product.id, unitId: carton.unitId },
      });
      expect(retired.active).toBe(false);
      expect(retired.conversion.toString()).toBe('24');

      // And it can no longer be sold, even by id from a stale form.
      const refused = await createInvoice({
        customerId,
        items: [{ productId: product.id, unitId: carton.unitId, quantity: '1', unitPrice: '450' }],
      }).expect(422);
      expect(refused.body.error.details.fieldErrors['items.0.unitId']).toBeDefined();
    });

    it('leaves the sale that used the retired pack reading exactly as it did', async () => {
      const product = await createProductRecord(categoryId, { unit: 'pcs' });
      const carton = await createProductUnitRecord(product.id, 'ctn', { conversion: '24', sellingPrice: '450' });
      await stockUp(product.id, '100');

      const sale = await createInvoice({
        customerId,
        items: [{ productId: product.id, unitId: carton.unitId, quantity: '2', unitPrice: '450' }],
      }).expect(201);

      await request(app).patch('/api/products/' + product.id).set('Cookie', staffCookies).send({ units: [] }).expect(200);

      const detail = await request(app)
        .get('/api/invoices/' + sale.body.data.invoice.id)
        .set('Cookie', staffCookies)
        .expect(200);
      expect(detail.body.data.items[0]).toMatchObject({ unit: 'ctn', conversion: '24', quantity: '2', baseQuantity: '48' });
      expect((await getCurrentStock(product.id)).toString()).toBe('52');
    });

    it('revives the same row when the pack is added back', async () => {
      const product = await createProductRecord(categoryId, { unit: 'pcs' });
      const carton = await createProductUnitRecord(product.id, 'ctn', { conversion: '24', sellingPrice: '450' });
      const originalId = (await prisma.productUnit.findFirstOrThrow({ where: { productId: product.id } })).id;

      await request(app).patch('/api/products/' + product.id).set('Cookie', staffCookies).send({ units: [] }).expect(200);
      await request(app)
        .patch('/api/products/' + product.id)
        .set('Cookie', staffCookies)
        .send({ units: [{ unitId: carton.unitId, conversion: '30', sellingPrice: '560' }] })
        .expect(200);

      const revived = await prisma.productUnit.findFirstOrThrow({ where: { productId: product.id } });
      expect(revived.id).toBe(originalId);
      expect(revived.active).toBe(true);
      // A pack size may still be redefined — that is a legitimate trade change.
      expect(revived.conversion.toString()).toBe('30');
    });
  });
  describe('changing the base unit', () => {
    const createProduct = async (sku: string) => {
      await ensureUnitRecord('pcs');
      const response = await request(app)
        .post('/api/products')
        .set('Cookie', staffCookies)
        .send({ name: 'Salad Maza', sku, categoryId, unit: 'pcs', purchasePrice: '15', sellingPrice: '20' })
        .expect(201);
      return response.body.data.id as string;
    };

    const rebaseTo = (productId: string, unit: string) =>
      request(app).patch('/api/products/' + productId).set('Cookie', staffCookies).send({ unit });

    it('allows it while the product has never held stock', async () => {
      await ensureUnitRecord('ctn');
      const productId = await createProduct('sm-clean');

      const response = await rebaseTo(productId, 'ctn').expect(200);
      expect(response.body.data.unit).toBe('ctn');
    });

    it('refuses it once a movement exists, because the quantity would change meaning', async () => {
      // Regression: this was unguarded. Stock and every movement are plain
      // numbers whose unit is joined live from the product, so re-basing
      // silently relabels history — 100 pieces on the shelf become 100 cartons.
      await ensureUnitRecord('ctn');
      const productId = await createProduct('sm-stocked');
      await stockUp(productId, '100');

      const refused = await rebaseTo(productId, 'ctn').expect(422);
      expect(refused.body.error.details.fieldErrors.baseUnitId).toBeDefined();
      expect(refused.body.error.message).toMatch(/stock history/i);

      // The product is untouched: same base unit, same quantity, same meaning.
      const stored = await prisma.product.findUniqueOrThrow({
        where: { id: productId },
        select: { currentStock: true, baseUnit: { select: { name: true } } },
      });
      expect(stored.baseUnit.name).toBe('pcs');
      expect(stored.currentStock.toString()).toBe('100');
    });

    it('still allows every other edit on a product that has stock', async () => {
      // The guard is specific to the base unit; it must not freeze the product.
      const productId = await createProduct('sm-editable');
      await stockUp(productId, '10');

      const response = await request(app)
        .patch('/api/products/' + productId)
        .set('Cookie', staffCookies)
        .send({ name: 'Salad Maza 26g', sellingPrice: '25' })
        .expect(200);
      expect(response.body.data).toMatchObject({ name: 'Salad Maza 26g', sellingPrice: '25', unit: 'pcs' });
    });
  });
  describe('selling in another unit', () => {
    it('deducts stock in base units, snapshots the unit, and restores it on cancellation', async () => {
      const product = await createProductRecord(categoryId, { unit: 'pcs', purchasePrice: '15', sellingPrice: '20' });
      const carton = await createProductUnitRecord(product.id, 'ctn', { conversion: '24', sellingPrice: '450' });
      await stockUp(product.id, '100');

      const created = await createInvoice({
        customerId,
        items: [{ productId: product.id, unitId: carton.unitId, quantity: '2', unitPrice: '450' }],
      }).expect(201);

      const invoice = created.body.data.invoice;
      expect(invoice.items[0]).toMatchObject({
        unit: 'ctn',
        conversion: '24',
        quantity: '2',
        baseQuantity: '48',
        unitPrice: '450',
        lineSubtotal: '900',
        lineTotal: '900',
      });
      expect((await getCurrentStock(product.id)).toString()).toBe('52');

      // Cost per sold unit is the piece cost × conversion, for the profit report.
      const item = await prisma.invoiceItem.findFirstOrThrow();
      expect(item.purchasePrice.toString()).toBe('360');

      // Re-packing the product later does not change what this sale says.
      await prisma.productUnit.update({ where: { id: carton.id }, data: { conversion: '30' } });
      const detail = await request(app).get(`/api/invoices/${invoice.id}`).set('Cookie', staffCookies).expect(200);
      expect(detail.body.data.items[0]).toMatchObject({ unit: 'ctn', conversion: '24', baseQuantity: '48' });

      await request(app).post(`/api/invoices/${invoice.id}/cancel`).set('Cookie', adminCookies).send({}).expect(200);
      expect((await getCurrentStock(product.id)).toString()).toBe('100');
    });

    it('allows the same product in two units on one invoice, but not the same unit twice', async () => {
      const product = await createProductRecord(categoryId, { unit: 'pcs' });
      const carton = await createProductUnitRecord(product.id, 'ctn', { conversion: '24', sellingPrice: '450' });
      await stockUp(product.id, '100');

      await createInvoice({
        customerId,
        items: [
          { productId: product.id, quantity: '5', unitPrice: '20' },
          { productId: product.id, unitId: carton.unitId, quantity: '1', unitPrice: '450' },
        ],
      }).expect(201);
      expect((await getCurrentStock(product.id)).toString()).toBe('71');

      const duplicate = await createInvoice({
        customerId,
        items: [
          { productId: product.id, unitId: carton.unitId, quantity: '1', unitPrice: '450' },
          { productId: product.id, unitId: carton.unitId, quantity: '2', unitPrice: '450' },
        ],
      }).expect(422);
      expect(duplicate.body.error.details.fieldErrors.items).toBeDefined();
    });

    it('reports quantity in base units when one product sold in two units', async () => {
      // Regression: the profit report and the dashboard summed item.quantity,
      // which is in whatever unit each line was sold in. A product sold as both
      // a carton and a piece therefore reported cartons + pieces as one number.
      const product = await createProductRecord(categoryId, { unit: 'pcs', purchasePrice: '15', sellingPrice: '20' });
      const carton = await createProductUnitRecord(product.id, 'ctn', { conversion: '24', sellingPrice: '450' });
      await stockUp(product.id, '100');

      await createInvoice({
        customerId,
        items: [
          { productId: product.id, quantity: '5', unitPrice: '20' },
          { productId: product.id, unitId: carton.unitId, quantity: '2', unitPrice: '450' },
        ],
      }).expect(201);

      // 5 pieces + 2 cartons of 24 = 53 pieces. Summing the raw line quantities
      // would have said 7.
      const profit = await request(app).get('/api/reports/profit').set('Cookie', adminCookies).expect(200);
      const row = profit.body.data.rows.find((entry: { sku: string }) => entry.sku === product.sku);
      expect(row.quantity).toBe('53');

      // The money is unaffected: purchasePrice is per sold unit, so cost is
      // 5x15 + 2x(15x24) = 795, and revenue 5x20 + 2x450 = 1000.
      expect(row.revenue).toBe('1000');
      expect(row.cost).toBe('795');
      expect(row.grossProfit).toBe('205');

      const charts = await request(app).get('/api/dashboard/charts').set('Cookie', adminCookies).expect(200);
      const top = charts.body.data.topProducts.find((entry: { sku: string }) => entry.sku === product.sku);
      expect(top.quantity).toBe('53');
    });
    it('refuses a unit the product is not sold in, and a carton that exceeds stock in pieces', async () => {
      const product = await createProductRecord(categoryId, { unit: 'pcs' });
      const carton = await createProductUnitRecord(product.id, 'ctn', { conversion: '24', sellingPrice: '450' });
      const box = await ensureUnitRecord('box');
      await stockUp(product.id, '40');

      const wrongUnit = await createInvoice({
        customerId,
        items: [{ productId: product.id, unitId: box.id, quantity: '1', unitPrice: '100' }],
      }).expect(422);
      expect(wrongUnit.body.error.details.fieldErrors['items.0.unitId']).toBeDefined();

      // Two cartons are 48 pieces against 40 on hand.
      await createInvoice({
        customerId,
        items: [{ productId: product.id, unitId: carton.unitId, quantity: '2', unitPrice: '450' }],
      }).expect(409);
      expect((await getCurrentStock(product.id)).toString()).toBe('40');
    });
  });

  describe('line discounts', () => {
    it('stores line subtotal, discount and total, and sums the discounts on the invoice', async () => {
      const product = await createProductRecord(categoryId, { unit: 'pcs' });
      await stockUp(product.id, '100');

      const response = await createInvoice({
        customerId,
        items: [
          { productId: product.id, quantity: '3', unitPrice: '1200', discountType: 'AMOUNT', discountValue: '100' },
        ],
        discount: '50',
        paidAmount: '1000',
      }).expect(201);

      const invoice = response.body.data.invoice;
      expect(invoice.items[0]).toMatchObject({
        lineSubtotal: '3600',
        discountType: 'AMOUNT',
        discountValue: '100',
        discount: '100',
        lineTotal: '3500',
      });
      expect(invoice).toMatchObject({
        subtotal: '3600',
        itemDiscount: '100',
        discount: '50',
        total: '3450',
        paidAmount: '1000',
        creditAmount: '2450',
      });
    });

    it('works a percentage out on the server and refuses a discount larger than the line', async () => {
      const product = await createProductRecord(categoryId, { unit: 'pcs' });
      await stockUp(product.id, '100');

      const percent = await createInvoice({
        customerId,
        items: [{ productId: product.id, quantity: '1', unitPrice: '2000', discountType: 'PERCENT', discountValue: '10' }],
      }).expect(201);
      expect(percent.body.data.invoice.items[0]).toMatchObject({ discount: '200', lineTotal: '1800' });

      const tooLarge = await createInvoice({
        customerId,
        items: [{ productId: product.id, quantity: '1', unitPrice: '100', discountType: 'AMOUNT', discountValue: '101' }],
      }).expect(422);
      expect(tooLarge.body.error.details.fieldErrors['items.0.discountValue']).toBeDefined();
    });

    it('prints the discounted invoice on one page with the same figures', async () => {
      const product = await createProductRecord(categoryId, { unit: 'pcs' });
      const carton = await createProductUnitRecord(product.id, 'ctn', { conversion: '24', sellingPrice: '450' });
      await stockUp(product.id, '100');

      const created = await createInvoice({
        customerId,
        items: [
          { productId: product.id, unitId: carton.unitId, quantity: '2', unitPrice: '450', discountType: 'PERCENT', discountValue: '5' },
        ],
      }).expect(201);

      const pdf = await request(app)
        .get(`/api/invoices/${created.body.data.invoice.id}/pdf`)
        .set('Cookie', staffCookies)
        .buffer(true)
        .parse((res, callback) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => callback(null, Buffer.concat(chunks)));
        })
        .expect(200);

      expect(pdf.headers['content-type']).toContain('application/pdf');
      expect(countPages(pdf.body as Buffer)).toBe(1);
    });
  });
});
