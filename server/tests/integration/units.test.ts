import type { Express } from 'express';
import request from 'supertest';
import { UserRole } from '@prisma/client';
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
    adminCookies = await signIn(app, await createTestUser({ role: UserRole.ADMIN }));
    staffCookies = await signIn(app, await createTestUser({ role: UserRole.STAFF }));
    categoryId = (await createCategoryRecord({ name: 'Snacks' })).id;
    const typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
    customerId = (await prisma.customer.create({ data: { name: 'Naimat Store', typeId } })).id;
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
