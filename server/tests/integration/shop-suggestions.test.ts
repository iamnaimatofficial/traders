import type { Express } from 'express';
import type { InvoiceStatus } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { SKIP_REASON, createBusinessRecord, createTestUser, databaseAvailable, migrateTestDatabase, resetDatabase, testApp } from '../helpers/database.js';
import { createCategoryRecord, createCustomerTypeRecord, createProductRecord, customerCodeFixture } from '../helpers/master-data.js';
import { SHOP_KEY, setShopKey, shopGet } from '../helpers/shop.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

/** What the shop may suggest, counted from the shop's own sales. */
suite('what the online shop suggests', () => {
  let app: Express;
  let customerId: string;
  let userId: string;
  let product: Record<string, string>;
  let numbers = 0;

  beforeAll(() => {
    migrateTestDatabase();
    setShopKey(SHOP_KEY);
    app = testApp();
  });
  afterAll(async () => {
    setShopKey(undefined);
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    userId = (await createTestUser({ role: 'administrator' })).id;
    const typeId = (await createCustomerTypeRecord()).id;
    customerId = (await prisma.customer.create({ data: { code: customerCodeFixture(), name: 'Madina', typeId } })).id;
    const categoryId = (await createCategoryRecord({ name: 'Snacks' })).id;
    product = {};
    for (const name of ['nimko', 'slanty', 'ketchup', 'jam']) {
      const { id } = await createProductRecord(categoryId, { name, currentStock: '100', sellingPrice: '10' });
      // Old enough not to be new.
      await prisma.product.update({ where: { id }, data: { showOnline: true, createdAt: daysAgo(90) } });
      product[name] = id;
    }
  });

  const sell = async (names: string[], { times = 1, days = 1, status = 'POSTED' as InvoiceStatus } = {}) => {
    for (let time = 0; time < times; time += 1) {
      numbers += 1;
      await prisma.invoice.create({
        data: {
          invoiceNumber: `T-${numbers}`,
          customerId,
          createdById: userId,
          date: daysAgo(days),
          status,
          subtotal: '10',
          total: '10',
          items: {
            create: names.map((name) => ({
              productId: product[name]!, productName: name, sku: name, unitName: 'pcs', quantity: '1', baseQuantity: '1', unitPrice: '10',
              purchasePrice: '1', lineSubtotal: '10', lineTotal: '10',
            })),
          },
        },
      });
    }
  };
  type Shown = { id: string; rising: number | null; isNew: boolean; goesWith: string[] };
  const shown = async (name: string): Promise<Shown> =>
    (await shopGet(app, '/catalogue').expect(200)).body.data.products.find((row: Shown) => row.id === product[name]);

  describe('goes with', () => {
    it('names what is bought in the same sale, both ways', async () => {
      await sell(['nimko', 'ketchup'], { times: 3 });
      await sell(['slanty'], { times: 3 });
      expect((await shown('nimko')).goesWith).toEqual([product.ketchup]);
      expect((await shown('ketchup')).goesWith).toEqual([product.nimko]);
      expect((await shown('slanty')).goesWith).toEqual([]);
    });

    it('needs three sales, not two', async () => {
      await sell(['nimko', 'ketchup'], { times: 2 });
      await sell(['slanty'], { times: 3 });
      expect((await shown('nimko')).goesWith).toEqual([]);
    });

    it('counts a sale once, however many lines name the product', async () => {
      await sell(['nimko', 'nimko', 'nimko', 'ketchup']);
      await sell(['slanty']);
      expect((await shown('nimko')).goesWith).toEqual([]);
    });

    it('leaves out what is in every sale anyway, and puts the closest first', async () => {
      await sell(['nimko', 'jam', 'ketchup'], { times: 3 });
      await sell(['nimko', 'jam', 'slanty'], { times: 1 });
      await sell(['jam', 'slanty'], { times: 4 });
      // Jam is in every sale, so having it says nothing about nimko.
      expect((await shown('nimko')).goesWith).toEqual([product.ketchup]);
    });

    it.each([
      ['a draft', { status: 'DRAFT' as InvoiceStatus }],
      ['a cancelled sale', { status: 'CANCELLED' as InvoiceStatus }],
      ['a sale of half a year ago', { days: 181 }],
    ])('does not count %s', async (_, how) => {
      await sell(['nimko', 'ketchup'], { times: 3, ...how });
      await sell(['slanty'], { times: 3 });
      expect((await shown('nimko')).goesWith).toEqual([]);
    });

    it('never names a product that is not in the shop', async () => {
      await sell(['nimko', 'ketchup'], { times: 3 });
      await sell(['slanty'], { times: 3 });
      await prisma.product.update({ where: { id: product.ketchup }, data: { showOnline: false } });
      expect((await shown('nimko')).goesWith).toEqual([]);
    });
  });

  describe('selling faster', () => {
    it('is in more sales than the month before, the fastest first', async () => {
      await sell(['nimko'], { times: 4, days: 5 });
      await sell(['nimko'], { times: 2, days: 40 });
      await sell(['slanty'], { times: 6, days: 5 });
      await sell(['slanty'], { times: 1, days: 40 });
      await sell(['ketchup'], { times: 3, days: 5 });
      await sell(['ketchup'], { times: 3, days: 40 });
      expect((await shown('slanty')).rising).toBe(1);
      expect((await shown('nimko')).rising).toBe(2);
      expect((await shown('ketchup')).rising).toBeNull();
    });

    it('needs three sales this month', async () => {
      await sell(['jam'], { times: 2, days: 5 });
      expect((await shown('jam')).rising).toBeNull();
      await sell(['jam'], { times: 1, days: 6 });
      expect((await shown('jam')).rising).toBe(1);
    });
  });

  it('sells on without suggestions when they cannot be counted', async () => {
    await sell(['nimko', 'ketchup'], { times: 3 });
    const ask = prisma.$queryRaw.bind(prisma) as (...query: unknown[]) => unknown;
    const spy = vi.spyOn(prisma, '$queryRaw').mockImplementation(((...query: unknown[]) =>
      /JOIN "Invoice"[^]*"showOnline"/.test((query[0] as string[]).join('')) ? Promise.reject(new Error('canceling statement due to statement timeout')) : ask(...query)) as never);
    try {
      expect(await shown('nimko')).toMatchObject({ rising: null, goesWith: [], units: [{ price: '10' }], stock: { state: 'in' } });
    } finally {
      spy.mockRestore();
    }
  });

  it('is new for thirty days', async () => {
    expect((await shown('jam')).isNew).toBe(false);
    await prisma.product.update({ where: { id: product.jam }, data: { createdAt: daysAgo(29) } });
    expect((await shown('jam')).isNew).toBe(true);
  });
});
