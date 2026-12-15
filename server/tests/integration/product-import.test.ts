import type { Express } from 'express';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { IMPORT_COLUMNS } from '../../src/modules/products/product-import.columns.js';
import { parseCsv } from '../../src/modules/products/product-import.read.js';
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
import { createCategoryRecord, createProductRecord, ensureUnitRecord } from '../helpers/master-data.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

const HEAD = ['Name', 'SKU', 'Category', 'Unit', 'Purchase Price', 'Selling Price'];

/** A CSV with the given rows, the first being the headings. */
const csv = (rows: string[][], separator = ',') =>
  Buffer.from(rows.map((row) => row.map((cell) => (/[",;\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell)).join(separator)).join('\r\n'), 'utf8');

async function workbook(rows: (string | number)[][]): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Products');
  for (const row of rows) sheet.addRow(row);
  return Buffer.from(await book.xlsx.writeBuffer());
}

suite('product import', () => {
  let app: Express;
  let staff: string[];
  let admin: string[];
  let booker: string[];

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });
  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    staff = await signIn(app, await createTestUser({ role: 'staff' }));
    admin = await signIn(app, await createTestUser({ role: 'administrator' }));
    booker = await signIn(app, await createTestUser({ role: 'order-booker' }));
    await createCategoryRecord({ name: 'Grains' });
    await ensureUnitRecord('pcs');
    await ensureUnitRecord('bag');
    await ensureUnitRecord('ctn');
  });

  const send = (
    file: Buffer,
    options: Record<string, string> = {},
    cookies: string[] = staff,
    filename = 'products.csv',
  ) => {
    const call = request(app).post('/api/products/import').set('Cookie', cookies);
    for (const [name, value] of Object.entries(options)) call.field(name, value);
    return call.attach('file', file, { filename });
  };

  const data = async (response: ReturnType<typeof send>) => (await response).body.data;

  describe('the instructions', () => {
    it('lists every column the importer reads, with which are required, and the shop’s own categories and units', async () => {
      const response = await request(app).get('/api/products/import/spec').set('Cookie', staff).expect(200);

      const spec = response.body.data;
      expect(spec.columns.map((column: { heading: string }) => column.heading)).toEqual(IMPORT_COLUMNS.map((column) => column.heading));
      const required = spec.columns.filter((column: { required: boolean }) => column.required).map((column: { heading: string }) => column.heading);
      expect(required).toEqual(['Name', 'SKU', 'Category', 'Purchase Price', 'Selling Price']);
      expect(spec).toMatchObject({ fileTypes: ['.xlsx', '.csv'], maxRows: 2000, categories: ['Grains'], units: ['bag', 'ctn', 'pcs'] });
    });

    it('is for people who manage products, and nobody else', async () => {
      await request(app).get('/api/products/import/spec').set('Cookie', booker).expect(403);
      await request(app).get('/api/products/import/template').set('Cookie', booker).expect(403);
      await send(csv([HEAD, ['Rice', 'R1', 'Grains', 'bag', '1', '2']]), {}, booker).expect(403);
    });

    it('gives a template whose headings are the importer’s columns, with example rows that cannot be imported by mistake', async () => {
      const response = await request(app)
        .get('/api/products/import/template?format=xlsx&encoding=base64')
        .set('Cookie', staff)
        .expect(200);
      const file = Buffer.from(response.body.data.data, 'base64');
      const book = new ExcelJS.Workbook();
      await book.xlsx.load(file as unknown as Parameters<typeof book.xlsx.load>[0]);

      const sheet = book.getWorksheet('Products');
      expect((sheet?.getRow(1).values as string[]).slice(1)).toEqual(IMPORT_COLUMNS.map((column) => column.heading));
      expect(book.worksheets.map((entry) => entry.name)).toEqual(['Products', 'How to fill in', 'Your categories and units']);

      // Filling the sample rows in as they are is refused, not imported.
      const attempt = await send(file, {}, admin, 'products-import-template.xlsx').expect(200);
      expect(attempt.body.data.imported).toBe(false);
      expect(attempt.body.data.issues).toContainEqual(
        expect.objectContaining({ row: 2, column: 'SKU', message: expect.stringMatching(/example rows from the template/i) }),
      );
      expect(await prisma.product.count()).toBe(0);
    });

    it('gives the template as CSV too, readable by the importer’s own reader', async () => {
      const response = await request(app).get('/api/products/import/template?format=csv').set('Cookie', staff).expect(200);

      expect(response.headers['content-type']).toMatch(/text\/csv/);
      const text = response.text;
      expect(text.charCodeAt(0)).toBe(0xfeff);
      expect(parseCsv(text)[0]).toEqual(IMPORT_COLUMNS.map((column) => column.heading));
    });
  });

  describe('importing', () => {
    it('checks a file without writing anything when asked to', async () => {
      const file = csv([HEAD, ['Basmati Rice 5kg', 'rice-5kg', 'Grains', 'bag', '900', '1100']]);

      const report = await data(send(file, { dryRun: 'true' }).expect(200));

      expect(report).toMatchObject({ dryRun: true, imported: false, summary: { rows: 1, create: 1, update: 0, skip: 0, withErrors: 0 } });
      expect(report.preview).toEqual([expect.objectContaining({ row: 2, action: 'create', sku: 'RICE-5KG' })]);
      expect(await prisma.product.count()).toBe(0);
    });

    it('creates the products, upper-casing SKUs and reading the units and categories by name, whatever their case', async () => {
      const file = csv([
        [...HEAD, 'Wholesale Price', 'Barcode', 'Minimum Stock', 'Description', 'Active'],
        ['Basmati Rice 5kg', 'rice-5kg', 'grains', 'BAG', '900', '1100', '1050', '6291041500213', '10', 'Long grain', 'Yes'],
        ['Cooking Oil 1L', 'OIL-1L', 'Grains', '', '520.50', '590', '', '', '', '', 'no'],
      ]);

      const report = await data(send(file).expect(200));

      expect(report).toMatchObject({ imported: true, summary: { create: 2, withErrors: 0 } });
      const rice = await prisma.product.findUniqueOrThrow({ where: { sku: 'RICE-5KG' }, include: { baseUnit: true, category: true } });
      expect(rice).toMatchObject({ name: 'Basmati Rice 5kg', barcode: '6291041500213', description: 'Long grain', active: true });
      expect(rice.baseUnit.name).toBe('bag');
      expect(rice.category.name).toBe('Grains');
      expect(rice.purchasePrice.toString()).toBe('900');
      expect(rice.wholesalePrice?.toString()).toBe('1050');
      expect(rice.minimumStock.toString()).toBe('10');

      // A blank unit is pieces, a blank active is yes, and "no" is no.
      const oil = await prisma.product.findUniqueOrThrow({ where: { sku: 'OIL-1L' }, include: { baseUnit: true } });
      expect(oil.baseUnit.name).toBe('pcs');
      expect(oil.active).toBe(false);
      expect(oil.purchasePrice.toString()).toBe('520.5');
    });

    it('reads an Excel workbook, with prices and codes as numbers', async () => {
      const file = await workbook([HEAD, ['Basmati Rice 5kg', 'RICE-5KG', 'Grains', 'bag', 900, 1100.5]]);

      const report = await data(send(file, {}, staff, 'products.xlsx').expect(200));

      expect(report.imported).toBe(true);
      const rice = await prisma.product.findUniqueOrThrow({ where: { sku: 'RICE-5KG' } });
      expect(rice.sellingPrice.toString()).toBe('1100.5');
    });

    it('reads a CSV saved with semicolons, quoted names with commas, and prices written with thousands commas', async () => {
      const file = csv([HEAD, ['Rice, Basmati "Premium"', 'RICE-P', 'Grains', 'bag', '1,200', '1,500.50']], ';');

      await send(file).expect(200);

      const rice = await prisma.product.findUniqueOrThrow({ where: { sku: 'RICE-P' } });
      expect(rice.name).toBe('Rice, Basmati "Premium"');
      expect(rice.purchasePrice.toString()).toBe('1200');
      expect(rice.sellingPrice.toString()).toBe('1500.5');
    });

    it('accepts other names for a column, in any case, and ignores columns it does not use', async () => {
      const file = csv([
        ['product name', 'Code', 'CATEGORY *', 'Cost Price', 'Price', 'Colour'],
        ['Basmati Rice 5kg', 'RICE-5KG', 'Grains', '900', '1100', 'white'],
      ]);

      const report = await data(send(file).expect(200));

      expect(report.imported).toBe(true);
      expect(report.ignoredColumns).toEqual(['Colour']);
      expect(report.warnings.join(' ')).toMatch(/Colour/);
    });

    it('adds a second selling unit from the Pack columns', async () => {
      const file = csv([
        [...HEAD, 'Pack Unit', 'Pack Quantity', 'Pack Price', 'Pack Barcode'],
        ['Basmati Rice 5kg', 'RICE-5KG', 'Grains', 'bag', '900', '1100', 'ctn', '10', '10800', '6291041500220'],
      ]);

      await send(file).expect(200);

      const rice = await prisma.product.findUniqueOrThrow({ where: { sku: 'RICE-5KG' }, include: { units: { include: { unit: true } } } });
      expect(rice.units).toHaveLength(1);
      expect(rice.units[0]).toMatchObject({ barcode: '6291041500220' });
      expect(rice.units[0]?.unit.name).toBe('ctn');
      expect(rice.units[0]?.conversion.toString()).toBe('10');
      expect(rice.units[0]?.sellingPrice.toString()).toBe('10800');
    });

    it('records opening stock as one OPENING movement that agrees with the quantity on the shelf', async () => {
      const file = csv([[...HEAD, 'Opening Stock'], ['Basmati Rice 5kg', 'RICE-5KG', 'Grains', 'bag', '900', '1100', '120.5']]);

      const report = await data(send(file, {}, admin).expect(200));

      expect(report.summary.openingStockProducts).toBe(1);
      const rice = await prisma.product.findUniqueOrThrow({ where: { sku: 'RICE-5KG' } });
      expect(rice.currentStock.toString()).toBe('120.5');
      const movements = await prisma.stockTransaction.findMany({ where: { productId: rice.id } });
      expect(movements).toHaveLength(1);
      expect(movements[0]).toMatchObject({ movementType: 'OPENING', direction: 'IN', unitName: 'bag', referenceType: 'IMPORT' });
      expect(movements[0]?.quantity.toString()).toBe('120.5');
      expect(movements[0]?.resultingStock.toString()).toBe('120.5');
    });

    it('refuses opening stock from someone who may not record stock, and imports nothing', async () => {
      const file = csv([[...HEAD, 'Opening Stock'], ['Basmati Rice 5kg', 'RICE-5KG', 'Grains', 'bag', '900', '1100', '50']]);

      const report = await data(send(file, {}, staff).expect(200));

      expect(report.imported).toBe(false);
      expect(report.issues[0]).toMatchObject({ column: 'Opening Stock', message: expect.stringMatching(/cannot record stock/i) });
      expect(await prisma.product.count()).toBe(0);
    });

    it('lets a file with no opening stock through for the same person', async () => {
      await send(csv([HEAD, ['Basmati Rice 5kg', 'RICE-5KG', 'Grains', 'bag', '900', '1100']]), {}, staff).expect(200);
      expect(await prisma.product.count()).toBe(1);
    });
  });

  describe('a file with mistakes', () => {
    it('imports nothing, and reports every problem with its row and column', async () => {
      const file = csv([
        HEAD,
        ['Good Product', 'GOOD-1', 'Grains', 'bag', '10', '20'],
        ['X', 'BAD-NAME', 'Grains', 'bag', '10', '20'],
        ['Bad Price', 'BAD-PRICE', 'Grains', 'bag', 'ten', '20.555'],
        ['No Category', 'NO-CAT', 'Spices', 'bag', '10', '20'],
        ['Bad Unit', 'BAD-UNIT', 'Grains', 'furlong', '10', '20'],
      ]);

      const report = await data(send(file).expect(200));

      expect(report.imported).toBe(false);
      expect(report.summary).toMatchObject({ create: 1, withErrors: 4 });
      const where = report.issues.map((issue: { row: number; column: string }) => `${issue.row}:${issue.column}`);
      expect(where).toEqual(expect.arrayContaining(['3:Name', '4:Purchase Price', '4:Selling Price', '5:Category', '6:Unit']));
      expect(report.issues.find((issue: { row: number; column: string }) => issue.row === 5).message).toMatch(/no category called "Spices"/i);
      // The good row was not imported either: all or nothing.
      expect(await prisma.product.count()).toBe(0);
    });

    it('catches the same SKU or barcode used twice in the file, and codes already in the catalogue', async () => {
      const grains = (await prisma.category.findFirstOrThrow()).id;
      await createProductRecord(grains, { sku: 'TAKEN', barcode: '111' });
      const file = csv([
        [...HEAD, 'Barcode'],
        ['First', 'DUP-1', 'Grains', 'bag', '1', '2', '222'],
        ['Second', 'dup-1', 'Grains', 'bag', '1', '2', '333'],
        ['Third', 'DUP-3', 'Grains', 'bag', '1', '2', '222'],
        ['Fourth', 'DUP-4', 'Grains', 'bag', '1', '2', '111'],
      ]);

      const report = await data(send(file, { dryRun: 'true' }).expect(200));

      const messages = report.issues.map((issue: { row: number; column: string; message: string }) => `${issue.row} ${issue.column}: ${issue.message}`);
      expect(messages).toEqual(
        expect.arrayContaining([
          '3 SKU: The same SKU is already used on row 2.',
          '4 Barcode: The barcode 222 is already used on row 2.',
          '5 Barcode: The barcode 111 already belongs to the product TAKEN.',
        ]),
      );
    });

    it('needs all the Pack columns or none, and a pack that differs from the unit', async () => {
      const file = csv([
        [...HEAD, 'Pack Unit', 'Pack Quantity', 'Pack Price'],
        ['Half a pack', 'P-1', 'Grains', 'bag', '1', '2', 'ctn', '', ''],
        ['Same unit', 'P-2', 'Grains', 'bag', '1', '2', 'bag', '10', '20'],
        ['Zero', 'P-3', 'Grains', 'bag', '1', '2', 'ctn', '0', '20'],
      ]);

      const report = await data(send(file, { dryRun: 'true' }).expect(200));

      const where = report.issues.map((issue: { row: number; column: string }) => `${issue.row}:${issue.column}`);
      expect(where).toEqual(expect.arrayContaining(['2:Pack Quantity', '2:Pack Price', '3:Pack Unit', '4:Pack Quantity']));
    });

    it('rejects an Active cell that is not yes or no', async () => {
      const report = await data(send(csv([[...HEAD, 'Active'], ['Rice', 'R-1', 'Grains', 'bag', '1', '2', 'maybe']]), { dryRun: 'true' }).expect(200));
      expect(report.issues).toEqual([expect.objectContaining({ row: 2, column: 'Active' })]);
    });
  });

  describe('categories and units that do not exist yet', () => {
    const file = () => csv([[...HEAD, 'Pack Unit', 'Pack Quantity', 'Pack Price'], ['Black Tea 250g', 'TEA-250', 'Beverages', 'packet', '300', '350', 'box', '12', '4000']]);

    it('are refused by default, with the way out spelled out', async () => {
      const report = await data(send(file(), { dryRun: 'true' }).expect(200));
      expect(report.issues[0].message).toMatch(/Add it under Settings → Categories, or tick/);
    });

    it('are created when asked, and reported before the file is committed', async () => {
      const checked = await data(send(file(), { createMissing: 'true', dryRun: 'true' }).expect(200));
      expect(checked.summary).toMatchObject({ newCategories: ['Beverages'], newUnits: ['packet', 'box'] });
      expect(await prisma.category.count({ where: { name: 'Beverages' } })).toBe(0);

      const done = await data(send(file(), { createMissing: 'true' }).expect(200));

      expect(done.imported).toBe(true);
      const tea = await prisma.product.findUniqueOrThrow({
        where: { sku: 'TEA-250' },
        include: { category: true, baseUnit: true, units: { include: { unit: true } } },
      });
      expect(tea.category.name).toBe('Beverages');
      expect(tea.baseUnit.name).toBe('packet');
      expect(tea.units[0]?.unit.name).toBe('box');
    });

    it('never un-hides a category or unit that was switched off in Settings', async () => {
      await createCategoryRecord({ name: 'Retired', active: false });
      const report = await data(send(csv([HEAD, ['Rice', 'R-1', 'Retired', 'bag', '1', '2']]), { createMissing: 'true', dryRun: 'true' }).expect(200));
      expect(report.issues[0].message).toMatch(/switched off in Settings/);
    });
  });

  describe('products that already exist', () => {
    beforeEach(async () => {
      const grains = (await prisma.category.findFirstOrThrow()).id;
      await createProductRecord(grains, { sku: 'RICE-5KG', name: 'Old Rice', unit: 'bag', purchasePrice: '800', sellingPrice: '1000', currentStock: '40' });
    });

    const update = () =>
      csv([
        ['SKU', 'Name', 'Category', 'Selling Price', 'Unit', 'Opening Stock', 'Purchase Price', 'Category'].slice(0, 7),
        ['rice-5kg', 'New Rice', 'Grains', '1250', 'ctn', '999', ''],
      ]);

    it('are left alone by default, and counted as skipped', async () => {
      const report = await data(send(update()).expect(200));

      expect(report).toMatchObject({ imported: true, summary: { create: 0, update: 0, skip: 1 } });
      expect((await prisma.product.findUniqueOrThrow({ where: { sku: 'RICE-5KG' } })).name).toBe('Old Rice');
    });

    it('are updated on request: the cells given change, blank cells and everything else stay as they were', async () => {
      const report = await data(send(update(), { mode: 'update' }).expect(200));

      expect(report).toMatchObject({ imported: true, summary: { create: 0, update: 1, skip: 0 } });
      const rice = await prisma.product.findUniqueOrThrow({ where: { sku: 'RICE-5KG' }, include: { baseUnit: true } });
      expect(rice.name).toBe('New Rice');
      expect(rice.sellingPrice.toString()).toBe('1250');
      // Blank purchase price: unchanged. Unit and Opening Stock: ignored for an existing product.
      expect(rice.purchasePrice.toString()).toBe('800');
      expect(rice.baseUnit.name).toBe('bag');
      expect(rice.currentStock.toString()).toBe('40');
      expect(await prisma.stockTransaction.count({ where: { productId: rice.id } })).toBe(0);
      expect(report.warnings.join(' ')).toMatch(/Unit, Pack and Opening Stock columns are ignored/);
    });

    it('keep their minimum stock, and stay hidden, when the file has no column for either', async () => {
      await prisma.product.update({ where: { sku: 'RICE-5KG' }, data: { minimumStock: '7', active: false } });

      await send(csv([['SKU', 'Selling Price'], ['RICE-5KG', '1300']]), { mode: 'update' }).expect(200);

      const rice = await prisma.product.findUniqueOrThrow({ where: { sku: 'RICE-5KG' } });
      expect(rice.sellingPrice.toString()).toBe('1300');
      expect(rice.minimumStock.toString()).toBe('7');
      expect(rice.active).toBe(false);
    });

    it('can be moved to another category, and have a new one created for it', async () => {
      await send(csv([['SKU', 'Category'], ['RICE-5KG', 'Staples']]), { mode: 'update', createMissing: 'true' }).expect(200);

      const rice = await prisma.product.findUniqueOrThrow({ where: { sku: 'RICE-5KG' }, include: { category: true } });
      expect(rice.category.name).toBe('Staples');
    });

    it('are checked as strictly as a new product: a bad price in an update is a problem', async () => {
      const report = await data(send(csv([['SKU', 'Selling Price'], ['RICE-5KG', 'free']]), { mode: 'update' }).expect(200));

      expect(report.imported).toBe(false);
      expect(report.issues[0]).toMatchObject({ row: 2, column: 'Selling Price' });
    });

    it('and new ones can be in the same file', async () => {
      const file = csv([HEAD, ['New Rice', 'RICE-5KG', 'Grains', 'bag', '900', '1100'], ['Oil', 'OIL-1L', 'Grains', 'bag', '5', '6']]);

      const report = await data(send(file, { mode: 'update' }).expect(200));

      expect(report.summary).toMatchObject({ create: 1, update: 1 });
      expect(await prisma.product.count()).toBe(2);
    });
  });

  describe('a file that cannot be read', () => {
    it('is refused with what to do, when there is no file', async () => {
      const response = await request(app).post('/api/products/import').set('Cookie', staff).expect(422);
      expect(response.body.error.message).toMatch(/choose a file/i);
    });

    it('is refused when a required column is missing, naming the columns', async () => {
      const response = await send(csv([['Name', 'SKU'], ['Rice', 'R-1']])).expect(422);
      expect(response.body.error.message).toMatch(/missing the columns: Category, Purchase Price, Selling Price/);
    });

    it('needs only the SKU column to update, since a price list does not carry names', async () => {
      const response = await send(csv([['Selling Price'], ['100']]), { mode: 'update' }).expect(422);
      expect(response.body.error.message).toMatch(/missing the column: SKU/);
    });

    it('says what is missing from a new product that turns up in an update file', async () => {
      const report = await data(send(csv([['SKU', 'Selling Price'], ['BRAND-NEW', '100']]), { mode: 'update', dryRun: 'true' }).expect(200));
      const columns = report.issues.map((issue: { column: string }) => issue.column);
      expect(columns).toEqual(expect.arrayContaining(['Name', 'Category', 'Purchase Price']));
    });

    it('is refused when there are headings and no products', async () => {
      const response = await send(csv([HEAD])).expect(422);
      expect(response.body.error.message).toMatch(/no products/i);
    });

    it('is refused when it is empty', async () => {
      const response = await send(Buffer.from('')).expect(422);
      expect(response.body.error.message).toMatch(/empty/i);
    });

    it('is refused when it is an old .xls file, with how to convert it', async () => {
      const old = Buffer.concat([Buffer.from('d0cf11e0a1b11ae1', 'hex'), Buffer.alloc(64)]);
      const response = await send(old, {}, staff, 'old.xls').expect(422);
      expect(response.body.error.message).toMatch(/Save As → Excel Workbook \(\.xlsx\)/);
    });

    it('is refused when it says .xlsx but is not', async () => {
      const response = await send(Buffer.from('just text'), {}, staff, 'fake.xlsx').expect(422);
      expect(response.body.error.message).toMatch(/not an Excel workbook/i);
    });

    it('is refused when a column appears twice', async () => {
      const response = await send(csv([['Name', 'SKU', 'Category', 'Purchase Price', 'Selling Price', 'Price'], ['Rice', 'R', 'Grains', '1', '2', '3']])).expect(422);
      expect(response.body.error.message).toMatch(/appears more than once/);
    });

    it('is refused when it is too large to import at once', async () => {
      const rows = Array.from({ length: 2001 }, (_, index) => [`Product ${index}`, `SKU-${index}`, 'Grains', 'bag', '1', '2']);
      const response = await send(csv([HEAD, ...rows])).expect(422);
      expect(response.body.error.message).toMatch(/at once is 2000/);
    });
  });

  it('imports a large file in a few statements, not a few per product', async () => {
    const rows = Array.from({ length: 600 }, (_, index) => [`Product ${index}`, `BULK-${index}`, 'Grains', 'bag', '10', '12', String(index + 1)]);
    const file = csv([[...HEAD, 'Opening Stock'], ...rows]);

    const started = Date.now();
    const report = await data(send(file, {}, admin).expect(200));

    expect(report.summary).toMatchObject({ create: 600, openingStockProducts: 600 });
    expect(await prisma.product.count()).toBe(600);
    expect(await prisma.stockTransaction.count({ where: { movementType: 'OPENING' } })).toBe(600);
    // Generous: this guards against a per-row loop, not against a slow machine.
    expect(Date.now() - started).toBeLessThan(20_000);
  });
});
