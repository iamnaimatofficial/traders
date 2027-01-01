import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { migrateUnit } from '../../src/modules/units/migrate-unit.js';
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
  ensureUnitRecord,
} from '../helpers/master-data.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/**
 * The business counted some things in "pcs" and some in "pkt" and means one unit
 * by both. These are the promises of the one-off merge: it moves what a product
 * is counted in and every saved line, changes no quantity or price, does nothing
 * it was not asked to on a dry run, and leaves alone any product where the two
 * names stand for different amounts.
 */
suite('merging one unit into another', () => {
  let app: Express;
  let cookies: string[];
  let categoryId: string;
  let customerId: string;
  let sugarId: string;
  let pcsId: string;
  let pktId: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });

  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    cookies = await signIn(app, await createTestUser({ name: 'Owner', role: 'administrator' }));
    categoryId = (await createCategoryRecord({ name: 'Grocery' })).id;
    const typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
    customerId = (await prisma.customer.create({ data: { code: customerCodeFixture(), name: 'Ali Traders', typeId } })).id;
    pcsId = (await ensureUnitRecord('pcs')).id;
    pktId = (await ensureUnitRecord('pkt')).id;
    sugarId = (await product('Sugar', 'pcs')).id;
  });

  // ---- arrangement -------------------------------------------------------

  const product = (name: string, unit: string) =>
    createProductRecord(categoryId, { name, sku: name.toUpperCase(), unit, currentStock: '500', sellingPrice: '150' });

  const post = async (path: string, body: Record<string, unknown>, status = 201) =>
    (await request(app).post(path).set('Cookie', cookies).send(body).expect(status)).body.data;

  const receive = (productId: string, unitId?: string) =>
    post('/api/stock/movements', { productId, movementType: 'ENTRY', quantity: '5', ...(unitId ? { unitId } : {}) });

  const sell = (productId: string, unitId?: string) =>
    post('/api/invoices', { customerId, items: [{ productId, quantity: '2', unitPrice: '150', ...(unitId ? { unitId } : {}) }] });

  const book = (productId: string, unitId?: string) =>
    post('/api/bookings', {
      clientRequestId: randomUUID(),
      customerId,
      items: [{ productId, quantity: '3', unitPrice: '150', ...(unitId ? { unitId } : {}) }],
      discount: '0',
      cashReceived: '0',
      notes: null,
    });

  /** One of each kind of saved line. */
  const history = async (productId: string) => {
    await receive(productId);
    await sell(productId);
    return book(productId);
  };

  // ---- reading back ------------------------------------------------------

  const baseUnitOf = async (productId: string) =>
    (await prisma.product.findUniqueOrThrow({ where: { id: productId }, select: { baseUnit: { select: { name: true } } } }))
      .baseUnit.name;

  /** Every unit name written on a saved line of this product, without repeats. */
  const namesOn = async (productId: string) => {
    const rows = await Promise.all([
      prisma.invoiceItem.findMany({ where: { productId }, select: { unitName: true } }),
      prisma.stockTransaction.findMany({ where: { productId }, select: { unitName: true } }),
      prisma.orderBookingItem.findMany({ where: { productId }, select: { unitName: true } }),
    ]);
    return [...new Set(rows.flat().map((row) => row.unitName))].sort();
  };

  const quantitiesOn = async (productId: string) =>
    (await prisma.stockTransaction.findMany({ where: { productId }, orderBy: { createdAt: 'asc' } })).map((row) =>
      row.quantity.toString(),
    );

  const packs = async (productId: string) =>
    (
      await prisma.productUnit.findMany({
        where: { productId },
        include: { unit: { select: { name: true } } },
        orderBy: { unit: { name: 'asc' } },
      })
    ).map((row) => ({
      unit: row.unit.name,
      active: row.active,
      conversion: row.conversion.toString(),
      price: row.sellingPrice.toString(),
      barcode: row.barcode,
    }));

  const isOn = async (unitId: string) => (await prisma.unit.findUniqueOrThrow({ where: { id: unitId } })).active;

  const run = (options: Partial<Parameters<typeof migrateUnit>[1]> = {}) =>
    migrateUnit(prisma, { from: 'pcs', to: 'pkt', apply: true, ...options });

  // ---- the dry run -------------------------------------------------------

  it('lists the products and counts the saved lines on a dry run, changing nothing', async () => {
    await history(sugarId);

    const report = await run({ apply: false });

    expect(report.mode).toBe('dry-run');
    expect(report.products).toEqual([{ id: sugarId, name: 'Sugar', sku: 'SUGAR', change: 'base unit' }]);
    // The receipt and the sale each moved stock.
    expect(report.history).toEqual({ invoiceLines: 1, returnLines: 0, stockMovements: 2, orderLines: 1 });
    expect(report.oldUnitSwitchedOff).toBe(true);
    expect(await baseUnitOf(sugarId)).toBe('pcs');
    expect(await namesOn(sugarId)).toEqual(['pcs']);
    expect(await isOn(pcsId)).toBe(true);
  });

  // ---- doing it ----------------------------------------------------------

  it('moves the product and every saved line, and switches the old unit off', async () => {
    await history(sugarId);
    const before = await quantitiesOn(sugarId);

    const report = await run();

    expect(report.mode).toBe('apply');
    expect(report.blocked).toBe(false);
    expect(await baseUnitOf(sugarId)).toBe('pkt');
    expect(await namesOn(sugarId)).toEqual(['pkt']);
    expect((await prisma.orderBookingItem.findFirstOrThrow()).unitId).toBe(pktId);
    // A new name for the same thing: nothing is converted.
    expect(await quantitiesOn(sugarId)).toEqual(before);
    expect(await isOn(pcsId)).toBe(false);
    // What was changed is named row by row, so it can be traced afterwards.
    expect(report.changed.invoiceItemIds).toHaveLength(1);
    expect(report.changed.stockTransactionIds).toHaveLength(2);
    expect(report.changed.orderItemIds).toHaveLength(1);
  });

  it('does nothing the second time', async () => {
    await history(sugarId);
    await run();

    const again = await run();

    expect(again.products).toEqual([]);
    expect(again.history).toEqual({ invoiceLines: 0, returnLines: 0, stockMovements: 0, orderLines: 0 });
    expect(again.oldUnitSwitchedOff).toBe(false);
  });

  it('leaves a waiting order able to be confirmed', async () => {
    const order = await book(sugarId);
    await run();

    await post(`/api/bookings/${order.id}/approve`, { mode: 'confirm' }, 200);

    const sold = await prisma.invoiceItem.findFirstOrThrow();
    expect(sold.unitName).toBe('pkt');
    expect(sold.baseQuantity.toString()).toBe('3');
  });

  it('counts new products in the new unit once the old one is off', async () => {
    await run();

    const created = await post('/api/products', {
      name: 'Salt',
      sku: 'SALT',
      categoryId,
      purchasePrice: '10',
      sellingPrice: '12',
    });

    expect(created.unit).toBe('pkt');
  });

  // ---- selling units -----------------------------------------------------

  it('renames a selling unit, keeping its size, price and barcode', async () => {
    const riceId = (await product('Rice', 'kg')).id;
    await createProductUnitRecord(riceId, 'pcs', { conversion: '5', sellingPrice: '700', barcode: 'PACK-1' });

    const report = await run();

    expect(report.products).toContainEqual({ id: riceId, name: 'Rice', sku: 'RICE', change: 'selling unit' });
    expect(await packs(riceId)).toEqual([{ unit: 'pkt', active: true, conversion: '5', price: '700', barcode: 'PACK-1' }]);
  });

  it('folds two selling units of the same size into one', async () => {
    const riceId = (await product('Rice', 'kg')).id;
    await createProductUnitRecord(riceId, 'pcs', { conversion: '6', sellingPrice: '800', barcode: 'PACK-1' });
    await createProductUnitRecord(riceId, 'pkt', { conversion: '6', sellingPrice: '850' });

    await run();

    expect(await packs(riceId)).toEqual([
      { unit: 'pcs', active: false, conversion: '6', price: '800', barcode: null },
      { unit: 'pkt', active: true, conversion: '6', price: '850', barcode: 'PACK-1' },
    ]);
  });

  it('brings back a retired new unit with what the old one holds', async () => {
    const riceId = (await product('Rice', 'kg')).id;
    await createProductUnitRecord(riceId, 'pcs', { conversion: '6', sellingPrice: '900' });
    const retired = await createProductUnitRecord(riceId, 'pkt', { conversion: '10', sellingPrice: '1500' });
    await prisma.productUnit.update({ where: { id: retired.id }, data: { active: false } });

    await run();

    expect((await packs(riceId)).find((row) => row.unit === 'pkt')).toMatchObject({
      active: true,
      conversion: '6',
      price: '900',
    });
  });

  it('drops a selling unit that would only repeat the base unit, keeping its barcode on the product', async () => {
    await createProductUnitRecord(sugarId, 'pkt', { conversion: '1', barcode: 'PKT-SUGAR' });

    await run();

    expect(await baseUnitOf(sugarId)).toBe('pkt');
    expect(await packs(sugarId)).toEqual([expect.objectContaining({ unit: 'pkt', active: false, barcode: null })]);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: sugarId } })).barcode).toBe('PKT-SUGAR');
  });

  // ---- when the two names mean different amounts ---------------------------

  it('changes nothing when a product uses both units for different amounts', async () => {
    await createProductUnitRecord(sugarId, 'pkt', { conversion: '12' });
    const saltId = (await product('Salt', 'pcs')).id;

    const report = await run();

    expect(report.blocked).toBe(true);
    expect(report.conflicts).toEqual([
      { id: sugarId, name: 'Sugar', sku: 'SUGAR', reason: '1 pkt is 12 pcs on this product' },
    ]);
    expect(await baseUnitOf(sugarId)).toBe('pcs');
    expect(await baseUnitOf(saltId)).toBe('pcs');
    expect(await isOn(pcsId)).toBe(true);
  });

  it('can leave such a product exactly as it is and move the rest', async () => {
    await createProductUnitRecord(sugarId, 'pkt', { conversion: '12' });
    await history(sugarId);
    const saltId = (await product('Salt', 'pcs')).id;
    await history(saltId);

    const report = await run({ skipConflicts: true });

    expect(report.blocked).toBe(false);
    expect(report.oldUnitSwitchedOff).toBe(false);
    expect(await baseUnitOf(saltId)).toBe('pkt');
    expect(await namesOn(saltId)).toEqual(['pkt']);
    expect(await baseUnitOf(sugarId)).toBe('pcs');
    expect(await namesOn(sugarId)).toEqual(['pcs']);
    expect(await isOn(pcsId)).toBe(true);
  });

  it('stops for a waiting order taken in a retired pack of the new unit', async () => {
    const pack = await createProductUnitRecord(sugarId, 'pkt', { conversion: '12' });
    await book(sugarId, pktId);
    await prisma.productUnit.update({ where: { id: pack.id }, data: { active: false } });

    const report = await run();

    expect(report.blocked).toBe(true);
    expect(report.conflicts).toEqual([
      expect.objectContaining({ name: 'Sugar', reason: expect.stringMatching(/waiting order/i) }),
    ]);
    expect(await baseUnitOf(sugarId)).toBe('pcs');
  });

  // ---- only the products that were chosen ----------------------------------

  it('changes only the chosen products and their saved lines, and leaves the old unit on', async () => {
    const saltId = (await product('Salt', 'pcs')).id;
    await history(sugarId);
    await history(saltId);

    const dry = await run({ skus: ['SUGAR'], apply: false });
    const report = await run({ skus: ['SUGAR'] });

    expect(dry.products).toEqual([{ id: sugarId, name: 'Sugar', sku: 'SUGAR', change: 'base unit' }]);
    expect(dry.oldUnitSwitchedOff).toBe(false);
    expect(report.products).toEqual(dry.products);
    expect(report.history).toEqual({ invoiceLines: 1, returnLines: 0, stockMovements: 2, orderLines: 1 });
    expect(report.oldUnitSwitchedOff).toBe(false);
    expect(await baseUnitOf(sugarId)).toBe('pkt');
    expect(await namesOn(sugarId)).toEqual(['pkt']);
    expect(await baseUnitOf(saltId)).toBe('pcs');
    expect(await namesOn(saltId)).toEqual(['pcs']);
    expect(await isOn(pcsId)).toBe(true);
  });

  it('is not stopped by a conflict on a product that was not chosen', async () => {
    const saltId = (await product('Salt', 'pcs')).id;
    await createProductUnitRecord(saltId, 'pkt', { conversion: '12' });

    const report = await run({ skus: ['SUGAR'] });

    expect(report.blocked).toBe(false);
    expect(report.conflicts).toEqual([]);
    expect(await baseUnitOf(sugarId)).toBe('pkt');
    expect(await baseUnitOf(saltId)).toBe('pcs');
  });

  it('is stopped by a conflict on a chosen product', async () => {
    const saltId = (await product('Salt', 'pcs')).id;
    await createProductUnitRecord(saltId, 'pkt', { conversion: '12' });

    const report = await run({ skus: ['SUGAR', 'SALT'] });

    expect(report.blocked).toBe(true);
    expect(await baseUnitOf(sugarId)).toBe('pcs');
  });

  it('changes nothing when a SKU does not exist, and names it', async () => {
    await expect(run({ skus: ['SUGAR', 'SUGGAR', 'NOPE'] })).rejects.toThrow(/SUGGAR, NOPE/);
    expect(await baseUnitOf(sugarId)).toBe('pcs');
  });

  it('finds a SKU whatever its letter case, unless that fits two products', async () => {
    const saltId = (await product('Salt', 'pcs')).id;
    await run({ skus: ['salt'] });
    expect(await baseUnitOf(saltId)).toBe('pkt');

    const lower = await createProductRecord(categoryId, { name: 'Other sugar', sku: 'sugar', unit: 'pcs' });
    await expect(run({ skus: ['Sugar'] })).rejects.toThrow(/more than one product/i);
    await run({ skus: ['sugar'] });
    expect(await baseUnitOf(lower.id)).toBe('pkt');
    expect(await baseUnitOf(sugarId)).toBe('pcs');
  });

  it('says which chosen products had nothing to change', async () => {
    const riceId = (await product('Rice', 'kg')).id;

    const report = await run({ skus: ['SUGAR', 'RICE'], apply: false });

    expect(report.nothingToChange).toEqual([{ id: riceId, name: 'Rice', sku: 'RICE' }]);
  });

  // ---- any two units -----------------------------------------------------

  it('works for any two units, whatever the letter case', async () => {
    await ensureUnitRecord('Carton');
    const oilId = (await product('Oil', 'ctn')).id;
    await receive(oilId);

    await run({ from: 'CTN', to: 'carton' });

    expect(await baseUnitOf(oilId)).toBe('Carton');
    expect(await namesOn(oilId)).toEqual(['Carton']);
    expect(await baseUnitOf(sugarId)).toBe('pcs');
  });

  it('refuses a unit that does not exist, the same unit twice, and a new unit that is switched off', async () => {
    await expect(run({ to: 'pct' })).rejects.toThrow(/no unit called "pct".*pcs, pkt/i);
    await expect(run({ from: 'pkt', to: 'PKT' })).rejects.toThrow(/same unit/i);
    await prisma.unit.update({ where: { id: pktId }, data: { active: false } });
    await expect(run()).rejects.toThrow(/pkt.*switched off/i);
    expect(await baseUnitOf(sugarId)).toBe('pcs');
  });
});
