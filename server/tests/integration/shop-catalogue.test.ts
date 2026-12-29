import type { Express } from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { SKIP_REASON, createBusinessRecord, createTestUser, databaseAvailable, migrateTestDatabase, resetDatabase, testApp } from '../helpers/database.js';
import { createCategoryRecord, createCustomerTypeRecord, createProductRecord, createProductUnitRecord, customerCodeFixture } from '../helpers/master-data.js';
import { createOnlineOrder } from '../helpers/online-orders.js';
import { SHOP_KEY, setShopKey, shopGet } from '../helpers/shop.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/** What the online shop is told about the products, and what it is not. */
suite('the products of the online shop', () => {
  let app: Express;
  let categoryId: string;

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
    categoryId = (await createCategoryRecord({ name: 'Nimko' })).id;
  });

  const product = async (overrides: Parameters<typeof createProductRecord>[1] = {}, data: object = {}) => {
    const row = await createProductRecord(categoryId, { currentStock: '100', sellingPrice: '10', ...overrides });
    await prisma.product.update({ where: { id: row.id }, data: { showOnline: true, ...data } });
    return row;
  };
  const catalogue = async () => (await shopGet(app, '/catalogue').expect(200)).body.data;
  const stockOf = async (id: string) =>
    (await catalogue()).products.find((row: { id: string }) => row.id === id)?.stock;

  it('shows only what the owner put online and can be sold', async () => {
    const shown = await product({ name: 'Shown' });
    await product({ name: 'Retired', active: false });
    await product({ name: 'Not ticked' }, { showOnline: false });
    await product({ name: 'No price', sellingPrice: '0' });
    const emptyCategory = await createCategoryRecord({ name: 'Nothing here' });

    const data = await catalogue();
    expect(data.products.map((row: { id: string }) => row.id)).toEqual([shown.id]);
    expect(data.categories).toEqual([{ id: categoryId, name: 'Nimko' }]);
    expect(JSON.stringify(data)).not.toContain(emptyCategory.id);
    expect(data.minimumOrder).toBe('1000');
  });

  it('offers every unit in use at its own price, largest first', async () => {
    const { id, baseUnitId } = await product();
    const dozen = await createProductUnitRecord(id, 'dozen', { conversion: '12', sellingPrice: '115' });
    const carton = await createProductUnitRecord(id, 'ctn', { conversion: '60', sellingPrice: '540.50' });
    const old = await createProductUnitRecord(id, 'bora', { conversion: '100', sellingPrice: '900' });
    await prisma.productUnit.update({ where: { id: old.id }, data: { active: false } });
    await createProductUnitRecord(id, 'box', { conversion: '6', sellingPrice: '0' });

    expect((await catalogue()).products[0].units).toEqual([
      { id: carton.unitId, name: 'ctn', size: '60', price: '540.5' },
      { id: dozen.unitId, name: 'dozen', size: '12', price: '115' },
      { id: baseUnitId, name: 'pcs', size: '1', price: '10' },
    ]);
  });

  it('never tells more than it should', async () => {
    const { id } = await product({ purchasePrice: '7.77', currentStock: '4321' }, { wholesalePrice: '8.88', imagePath: '/uploads/a.webp' });
    await createProductUnitRecord(id, 'ctn', { conversion: '60', sellingPrice: '540', wholesalePrice: '533.33' });
    const data = await catalogue();
    const [row] = data.products;
    expect(Object.keys(row).sort()).toEqual(
      ['barcode', 'categoryId', 'description', 'featured', 'goesWith', 'id', 'image', 'isNew', 'name', 'popular', 'rising', 'sku', 'slug', 'stock', 'units'].sort(),
    );
    expect(Object.keys(row.units[0]).sort()).toEqual(['id', 'name', 'price', 'size']);
    expect(row.stock).toEqual({ state: 'in', left: null });
    expect(row.image).toBe('/uploads/a.webp');
    for (const secret of ['7.77', '8.88', '533.33', '4321']) expect(JSON.stringify(data)).not.toContain(secret);
  });

  it('says whose shop it is, with what the invoices already print and nothing else', async () => {
    const { id } = await prisma.business.findFirstOrThrow();
    await prisma.business.update({
      where: { id },
      data: { name: 'Madina Cloth House', address: 'Main Bazaar, Multan', logoPath: '/uploads/business/logo.webp', invoiceNote: 'Private note' },
    });
    await prisma.businessPhone.createMany({
      data: [
        { businessId: id, label: 'Owner at home', number: '0300 7654321', sortOrder: 1 },
        { businessId: id, label: null, number: '061 4512345', sortOrder: 0 },
      ],
    });

    const data = await catalogue();
    expect(data.business).toEqual({ name: 'Madina Cloth House', logo: '/uploads/business/logo.webp', address: 'Main Bazaar, Multan', phones: ['061 4512345', '0300 7654321'] });
    for (const secret of ['Owner at home', 'Private note']) expect(JSON.stringify(data)).not.toContain(secret);
  });

  it('sends no logo or address when there is none', async () => {
    expect((await catalogue()).business).toEqual({ name: 'Naimat Traders', logo: null, address: null, phones: [] });
  });

  it('gives the number left only when it is low', async () => {
    const plenty = await product();
    const few = await product({ currentStock: '4' });
    const ownLevel = await product({ currentStock: '15', minimumStock: '20' });
    const none = await product({ currentStock: '0' });
    const cartonOnly = await product({ currentStock: '59', sellingPrice: '0', minimumStock: '60' });
    await createProductUnitRecord(cartonOnly.id, 'ctn', { conversion: '60', sellingPrice: '540' });

    expect(await stockOf(plenty.id)).toEqual({ state: 'in', left: null });
    expect(await stockOf(few.id)).toEqual({ state: 'low', left: '4' });
    expect(await stockOf(ownLevel.id)).toEqual({ state: 'low', left: '15' });
    expect(await stockOf(none.id)).toEqual({ state: 'out', left: null });
    expect(await stockOf(cartonOnly.id)).toEqual({ state: 'out', left: null });
  });

  it('keeps stock back for the online orders that are waiting for it', async () => {
    const { id, baseUnitId } = await product({ currentStock: '10', minimumStock: '50' });
    const order = await createOnlineOrder({ productId: id, unitId: baseUnitId, quantity: '3', conversion: '2' });
    expect(await stockOf(id)).toEqual({ state: 'low', left: '4' });

    const set = (data: object) => prisma.orderBooking.update({ where: { id: order.id }, data });
    await set({ expiresAt: new Date(Date.now() - 1000) });
    expect((await stockOf(id)).left).toBe('10');
    await set({ expiresAt: new Date(Date.now() + 60_000), status: 'REJECTED' });
    expect((await stockOf(id)).left).toBe('10');
    // A booker's waiting order never held stock, and still does not.
    await set({ status: 'PENDING', source: 'BOOKER' });
    expect((await stockOf(id)).left).toBe('10');
  });

  it('keeps it back while the sale is a draft, and not twice once it is posted', async () => {
    const { id, baseUnitId } = await product({ currentStock: '10', minimumStock: '50' });
    const user = await createTestUser({ role: 'administrator' });
    const typeId = (await createCustomerTypeRecord()).id;
    const customer = await prisma.customer.create({ data: { code: customerCodeFixture(), name: 'Madina', typeId } });
    // The office may have changed the draft, so what it says now is what is held.
    const invoice = await prisma.invoice.create({
      data: {
        invoiceNumber: 'DRAFT-1',
        customerId: customer.id,
        createdById: user.id,
        date: new Date(),
        status: 'DRAFT',
        subtotal: '60',
        total: '60',
        items: {
          create: [
            {
              productId: id, productName: 'x', sku: 'x', unitName: 'pcs', quantity: '6', baseQuantity: '6', unitPrice: '10',
              purchasePrice: '1', lineSubtotal: '60', lineTotal: '60',
            },
          ],
        },
      },
    });
    await createOnlineOrder({ productId: id, unitId: baseUnitId, quantity: '9' }, { status: 'APPROVED', invoiceId: invoice.id });
    expect((await stockOf(id)).left).toBe('4');
    await prisma.invoice.update({ where: { id: invoice.id }, data: { status: 'POSTED' } });
    expect((await stockOf(id)).left).toBe('10');
    expect((await catalogue()).products[0].popular).toBe(1);
  });

  it('gives two products with one name two addresses, and every product a plain one', async () => {
    await product({ name: 'Spicy Nimko (Woow!)', sku: 'SN 001' });
    await product({ name: 'Spicy Nimko (Woow!)', sku: 'SN/001' });
    await product({ name: 'نمکو', sku: 'UR-7' });
    const slugs = (await catalogue()).products.map((row: { slug: string }) => row.slug);
    expect(new Set(slugs).size).toBe(3);
    expect(slugs).toContain('spicy-nimko-woow-sn-001');
    expect(slugs).toContain('ur-7');
    for (const slug of slugs) expect(slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  it('puts the featured ones first', async () => {
    await product({ name: 'A' });
    await product({ name: 'B' }, { featured: true });
    expect((await catalogue()).products.map((row: { name: string }) => row.name)).toEqual(['B', 'A']);
  });
});
