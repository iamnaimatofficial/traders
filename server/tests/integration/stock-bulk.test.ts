import type { Express } from 'express';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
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

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/**
 * Bulk stock entry.
 *
 * What is being protected is that a delivery entered all at once means exactly what
 * the same lines entered one at a time would have meant, and that it can only mean
 * it once. The first is checked by doing both and comparing; the second by sending
 * the same delivery twice, and at the same moment.
 */
suite('POST /api/stock/movements/bulk', () => {
  let app: Express;
  let admin: string[];
  let staff: string[];
  let categoryId: string;
  let supplierId: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });
  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    admin = await signIn(app, await createTestUser({ role: 'administrator' }));
    staff = await signIn(app, await createTestUser({ role: 'staff' }));
    categoryId = (await createCategoryRecord({ name: 'Grains' })).id;
    supplierId = (await prisma.supplier.create({ data: { companyName: 'Punjab Mills' } })).id;
  });

  const bulk = (body: Record<string, unknown>, cookies = admin) =>
    request(app)
      .post('/api/stock/movements/bulk')
      .set('Cookie', cookies)
      .send({ batchId: randomUUID(), ...body });

  const single = (body: Record<string, unknown>) => request(app).post('/api/stock/movements').set('Cookie', admin).send(body);

  const product = async (name: string, options: Partial<{ stock: string; cost: string; unit: string; carton: string }> = {}) => {
    const created = await createProductRecord(categoryId, {
      name,
      unit: options.unit ?? 'bag',
      purchasePrice: options.cost ?? '2000',
      sellingPrice: '2500',
      ...(options.stock ? { currentStock: options.stock } : {}),
    });
    const carton = options.carton ? await createProductUnitRecord(created.id, 'ctn', { conversion: options.carton }) : null;
    return { id: created.id, cartonUnitId: carton?.unitId };
  };

  const row = (productId: string) => prisma.product.findUniqueOrThrow({ where: { id: productId } });
  const owed = async () =>
    (await prisma.supplierTransaction.aggregate({ where: { supplierId }, _sum: { amount: true } }))._sum.amount?.toString() ?? '0';

  it('receives many products at once, converting cartons to the base unit and recording every movement', async () => {
    const rice = await product('Rice', { stock: '100', carton: '10' });
    const flour = await product('Flour', { stock: '5' });

    const response = await bulk({
      notes: 'Invoice 4471',
      lines: [
        { productId: rice.id, quantity: '3', unitId: rice.cartonUnitId },
        { productId: flour.id, quantity: '20.5' },
      ],
    }).expect(201);

    expect(response.body.data).toMatchObject({ replayed: false, supplierName: null, totalCost: '0' });
    expect(response.body.data.lines).toEqual([
      expect.objectContaining({ index: 0, productName: 'Rice', quantity: '3', unitName: 'ctn', baseQuantity: '30', baseUnitName: 'bag', resultingStock: '130' }),
      expect.objectContaining({ index: 1, productName: 'Flour', quantity: '20.5', unitName: 'bag', baseQuantity: '20.5', resultingStock: '25.5' }),
    ]);

    expect((await row(rice.id)).currentStock.toString()).toBe('130');
    expect((await row(flour.id)).currentStock.toString()).toBe('25.5');

    const movements = await prisma.stockTransaction.findMany({ where: { productId: rice.id } });
    expect(movements).toHaveLength(1);
    expect(movements[0]).toMatchObject({
      movementType: 'ENTRY',
      direction: 'IN',
      unitName: 'ctn',
      referenceType: 'BULK_ENTRY',
      notes: 'Invoice 4471',
    });
    expect(movements[0]?.conversion.toString()).toBe('10');
    expect(movements[0]?.enteredQuantity.toString()).toBe('3');
    expect(movements[0]?.quantity.toString()).toBe('30');
    expect(movements[0]?.resultingStock.toString()).toBe('130');
  });

  it('treats a purchase as it would on its own: weighted cost, and the supplier owed the total', async () => {
    const rice = await product('Rice', { stock: '100', cost: '2000' });

    const response = await bulk({ supplierId, lines: [{ productId: rice.id, quantity: '50', unitCost: '2300' }] }).expect(201);

    // (100 × 2,000 + 115,000) / 150 = 2,100
    expect((await row(rice.id)).purchasePrice.toString()).toBe('2100');
    expect(await owed()).toBe('115000');
    expect(response.body.data).toMatchObject({ totalCost: '115000', supplierName: 'Punjab Mills' });
    expect(response.body.data.costChanges).toEqual([expect.objectContaining({ productName: 'Rice', previous: '2000', current: '2100' })]);

    const movement = await prisma.stockTransaction.findFirstOrThrow({ where: { productId: rice.id } });
    expect(movement.totalCost?.toString()).toBe('115000');
    expect(movement.supplierId).toBe(supplierId);
    const entry = await prisma.supplierTransaction.findFirstOrThrow({ where: { supplierId } });
    expect(entry).toMatchObject({ type: 'INVOICE', referenceType: 'PURCHASE', referenceId: movement.id });
    expect(entry.notes).toBe('Purchase · Rice · 50 bag');
  });

  it('leaves the cost alone, and owes nobody, for a line that has no cost', async () => {
    const rice = await product('Rice', { stock: '10', cost: '2000' });

    await bulk({ lines: [{ productId: rice.id, quantity: '5' }] }).expect(201);

    expect((await row(rice.id)).purchasePrice.toString()).toBe('2000');
    expect((await prisma.stockTransaction.findFirstOrThrow({ where: { productId: rice.id } })).totalCost).toBeNull();
    expect(await prisma.supplierTransaction.count()).toBe(0);
  });

  it('gives the same result as entering each line one at a time', async () => {
    // Two identical shops' worth of stock: one product is received in bulk, its
    // twin one entry at a time, with the same lines — including the same product
    // in two units, so the second line has to see what the first left.
    const bulkRice = await product('Rice bulk', { stock: '40', cost: '2000', carton: '10' });
    const soloRice = await product('Rice solo', { stock: '40', cost: '2000', carton: '10' });
    const bulkOil = await product('Oil bulk', { stock: '0', cost: '500' });
    const soloOil = await product('Oil solo', { stock: '0', cost: '500' });

    const lines = (rice: typeof bulkRice, oil: typeof bulkOil) => [
      { productId: rice.id, quantity: '2', unitId: rice.cartonUnitId, unitCost: '23500.55' },
      { productId: oil.id, quantity: '12', unitCost: '520.25' },
      { productId: rice.id, quantity: '7', unitCost: '2310' },
    ];

    await bulk({ supplierId, lines: lines(bulkRice, bulkOil) }).expect(201);
    for (const line of lines(soloRice, soloOil)) {
      await single({ movementType: 'ENTRY', supplierId, ...line }).expect(201);
    }

    for (const [a, b] of [
      [bulkRice, soloRice],
      [bulkOil, soloOil],
    ] as const) {
      const left = await row(a.id);
      const right = await row(b.id);
      expect(left.currentStock.toString()).toBe(right.currentStock.toString());
      expect(left.purchasePrice.toString()).toBe(right.purchasePrice.toString());

      const shape = (rows: { unitName: string; enteredQuantity: unknown; quantity: unknown; resultingStock: unknown; unitCost: unknown; totalCost: unknown }[]) =>
        rows.map((entry) => [entry.unitName, String(entry.enteredQuantity), String(entry.quantity), String(entry.resultingStock), String(entry.unitCost), String(entry.totalCost)]);
      const order = { orderBy: { createdAt: 'asc' as const } };
      expect(shape(await prisma.stockTransaction.findMany({ where: { productId: a.id }, ...order }))).toEqual(
        shape(await prisma.stockTransaction.findMany({ where: { productId: b.id }, ...order })),
      );
    }

    // And what the supplier is owed is the bulk delivery's total plus the solo one's, doubled.
    const entries = await prisma.supplierTransaction.findMany({ where: { supplierId } });
    expect(entries).toHaveLength(6);
    const total = entries.reduce((sum, entry) => sum + Number(entry.amount), 0);
    expect(total).toBeCloseTo(2 * (2 * 23500.55 + 12 * 520.25 + 7 * 2310), 2);
  });

  describe('a delivery with a mistake', () => {
    it('records nothing, and names every line that is wrong', async () => {
      const rice = await product('Rice', { stock: '10' });
      const retired = await createProductRecord(categoryId, { name: 'Retired', active: false });
      const ghost = randomUUID();

      const response = await bulk({
        lines: [
          { productId: rice.id, quantity: '5' },
          { productId: retired.id, quantity: '1' },
          { productId: ghost, quantity: '1' },
          { productId: rice.id, quantity: '1', unitId: randomUUID() },
        ],
      }).expect(422);

      const fields = response.body.error.details.fieldErrors;
      expect(fields['lines.1.productId']).toEqual([expect.stringMatching(/inactive/i)]);
      expect(fields['lines.2.productId']).toEqual([expect.stringMatching(/not found/i)]);
      expect(fields['lines.3.unitId']).toEqual([expect.stringMatching(/not handled in that unit/i)]);
      expect(fields).not.toHaveProperty('lines.0.productId');
      expect(response.body.error.message).toMatch(/3 lines need attention\. Nothing was recorded/);

      // Line 0 was fine, and was not recorded either.
      expect((await row(rice.id)).currentStock.toString()).toBe('10');
      expect(await prisma.stockTransaction.count()).toBe(0);
    });

    it('needs a cost on every line when a supplier is named, saying which lines lack one', async () => {
      const rice = await product('Rice');
      const response = await bulk({
        supplierId,
        lines: [
          { productId: rice.id, quantity: '1', unitCost: '5' },
          { productId: rice.id, quantity: '1' },
        ],
      }).expect(422);

      expect(response.body.error.details.fieldErrors).toEqual({ 'lines.1.unitCost': [expect.stringMatching(/enter what it cost/i)] });
      expect(await prisma.supplierTransaction.count()).toBe(0);
    });

    it('refuses an inactive or unknown supplier', async () => {
      const rice = await product('Rice');
      const inactive = (await prisma.supplier.create({ data: { companyName: 'Closed Co', active: false } })).id;

      const closed = await bulk({ supplierId: inactive, lines: [{ productId: rice.id, quantity: '1', unitCost: '5' }] }).expect(422);
      expect(closed.body.error.details.fieldErrors.supplierId).toEqual([expect.stringMatching(/inactive/i)]);

      const unknown = await bulk({ supplierId: randomUUID(), lines: [{ productId: rice.id, quantity: '1', unitCost: '5' }] }).expect(422);
      expect(unknown.body.error.details.fieldErrors.supplierId).toEqual([expect.stringMatching(/not found/i)]);
    });

    it('checks each line the way a single entry is checked', async () => {
      const rice = await product('Rice');
      const response = await bulk({
        lines: [
          { productId: rice.id, quantity: '0' },
          { productId: rice.id, quantity: 'lots' },
          { productId: rice.id, quantity: '1', unitCost: '0' },
          { productId: rice.id, quantity: '1', unitCost: '12.345' },
        ],
      }).expect(422);

      const fields = response.body.error.details.fieldErrors;
      expect(Object.keys(fields).sort()).toEqual(['lines.0.quantity', 'lines.1.quantity', 'lines.2.unitCost', 'lines.3.unitCost']);
    });

    it('is refused when empty, or larger than one delivery can be', async () => {
      const rice = await product('Rice');
      const empty = await bulk({ lines: [] }).expect(422);
      expect(empty.body.error.details.fieldErrors.lines).toEqual([expect.stringMatching(/at least one product/i)]);

      const many = Array.from({ length: 201 }, () => ({ productId: rice.id, quantity: '1' }));
      const tooMany = await bulk({ lines: many }).expect(422);
      expect(tooMany.body.error.details.fieldErrors.lines).toEqual([expect.stringMatching(/at most 200/i)]);
    });

    it('needs a batch id', async () => {
      const rice = await product('Rice');
      await request(app).post('/api/stock/movements/bulk').set('Cookie', admin).send({ lines: [{ productId: rice.id, quantity: '1' }] }).expect(422);
    });
  });

  describe('sent twice', () => {
    it('receives the goods once: the second send returns what the first did', async () => {
      const rice = await product('Rice', { stock: '10', cost: '2000' });
      const batchId = randomUUID();
      const body = { batchId, supplierId, lines: [{ productId: rice.id, quantity: '5', unitCost: '2200' }] };

      const first = await request(app).post('/api/stock/movements/bulk').set('Cookie', admin).send(body).expect(201);
      const second = await request(app).post('/api/stock/movements/bulk').set('Cookie', admin).send(body).expect(200);

      expect(first.body.data.replayed).toBe(false);
      expect(second.body.data).toMatchObject({ replayed: true, totalCost: '11000', supplierName: 'Punjab Mills' });
      expect(second.body.data.lines).toEqual([expect.objectContaining({ productName: 'Rice', baseQuantity: '5', resultingStock: '15', totalCost: '11000' })]);
      expect((await row(rice.id)).currentStock.toString()).toBe('15');
      expect(await prisma.stockTransaction.count()).toBe(1);
      expect(await prisma.supplierTransaction.count()).toBe(1);
    });

    it('receives the goods once even when both sends arrive at the same moment', async () => {
      const rice = await product('Rice', { stock: '10' });
      const flour = await product('Flour', { stock: '10' });
      const body = {
        batchId: randomUUID(),
        lines: [
          { productId: rice.id, quantity: '5' },
          { productId: flour.id, quantity: '5' },
        ],
      };

      const results = await Promise.all(
        Array.from({ length: 8 }, () => request(app).post('/api/stock/movements/bulk').set('Cookie', admin).send(body)),
      );

      expect(results.map((result) => result.status).sort()).toEqual([200, 200, 200, 200, 200, 200, 200, 201]);
      expect((await row(rice.id)).currentStock.toString()).toBe('15');
      expect((await row(flour.id)).currentStock.toString()).toBe('15');
      expect(await prisma.stockTransaction.count()).toBe(2);
    });

    it('treats two different deliveries as two', async () => {
      const rice = await product('Rice', { stock: '10' });
      await bulk({ lines: [{ productId: rice.id, quantity: '5' }] }).expect(201);
      await bulk({ lines: [{ productId: rice.id, quantity: '5' }] }).expect(201);
      expect((await row(rice.id)).currentStock.toString()).toBe('20');
    });
  });

  it('does not lose a change another transaction is making to the same product at the same moment', async () => {
    const rice = await product('Rice', { stock: '10' });
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    // Something else — a sale, another entry — is part-way through changing the
    // product: it has added 100 and has not committed yet.
    const other = prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`UPDATE "Product" SET "currentStock" = "currentStock" + 100 WHERE id = ${rice.id}::uuid`;
        await sleep(700);
      },
      { timeout: 10_000 },
    );
    await sleep(150);

    // The delivery has to wait for it and then build on the result. Had it read
    // the 10 first, it would write back 15 and the 100 would vanish.
    await bulk({ lines: [{ productId: rice.id, quantity: '5' }] }).expect(201);
    await other;

    expect((await row(rice.id)).currentStock.toString()).toBe('115');
    expect((await prisma.stockTransaction.findFirstOrThrow({ where: { productId: rice.id } })).resultingStock.toString()).toBe('115');
  });

  it('is for people who may record stock, and nobody else', async () => {
    const rice = await product('Rice');
    await bulk({ lines: [{ productId: rice.id, quantity: '1' }] }, staff).expect(403);
    await request(app).post('/api/stock/movements/bulk').send({}).expect(401);
    expect(await prisma.stockTransaction.count()).toBe(0);
  });

  it('takes a large delivery in a few statements, not a few per line', async () => {
    // One after another: they all share the "bag" unit, which the fixture creates on first use.
    const products: Awaited<ReturnType<typeof product>>[] = [];
    for (let index = 0; index < 150; index += 1) products.push(await product(`Bulk ${index}`, { stock: '1' }));

    const started = Date.now();
    const response = await bulk({
      supplierId,
      lines: products.map((entry, index) => ({ productId: entry.id, quantity: String(index + 1), unitCost: '10' })),
    }).expect(201);

    expect(response.body.data.lines).toHaveLength(150);
    expect(await prisma.stockTransaction.count({ where: { referenceType: 'BULK_ENTRY' } })).toBe(150);
    expect(await prisma.supplierTransaction.count()).toBe(150);
    // Generous: this guards against a per-line loop, not against a slow machine.
    expect(Date.now() - started).toBeLessThan(15_000);
  });
});
