import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { conflict } from '../../utils/app-error.js';
import { quantityField, toDecimal, toOptionalDecimal } from '../../utils/numeric.js';
import { postOpeningStockBatch } from '../stock/stock.service.js';
import { createProductSchema, importedProductUpdateSchema } from './product.schema.js';
import { HEADING_OF, SAMPLE_SKU_PREFIX } from './product-import.columns.js';
import type { ImportColumnKey } from './product-import.columns.js';
import { readImportFile } from './product-import.read.js';
import type { ImportRow } from './product-import.read.js';

/**
 * Product import.
 *
 * Two passes over the same code. The first reads the file, checks every row the
 * way the product form would and reports what *would* happen; nothing is written.
 * The second does that again from scratch and, only if every row passed, writes
 * the lot in one transaction. Checking twice rather than remembering the first
 * result is deliberate: the catalogue can change between the two (someone adds a
 * product with the same code), and the answer that matters is the one given
 * against the catalogue as it is at the moment of writing.
 *
 * All or nothing. A file with one bad row imports nothing, and every bad row is
 * reported at once, so the person fixes the sheet and sends it again — rather than
 * discovering that half of it went in and having to work out which half.
 *
 * Rows are checked by the *same schema* the product form is checked by
 * (`createProductSchema`), so the importer cannot accept a price, a code or a name
 * the form would refuse.
 */

export type ImportMode = 'skip' | 'update';

export interface ImportOptions {
  /** What to do with a row whose SKU already exists: leave it, or update it. */
  mode: ImportMode;
  /** Create categories and units named in the file that do not exist yet. */
  createMissing: boolean;
  /** Report what would happen and write nothing. */
  dryRun: boolean;
}

export interface ImportActor {
  id: string;
  /** Whether this person may record stock; opening stock is stock. */
  canRecordStock: boolean;
}

export interface ImportIssue {
  row: number;
  /** The column heading the problem is in, or null when it is about the row as a whole. */
  column: string | null;
  message: string;
}

export interface ImportPreviewRow {
  row: number;
  action: 'create' | 'update' | 'skip' | 'error';
  sku: string;
  name: string;
  category: string;
  unit: string;
  purchasePrice: string;
  sellingPrice: string;
  openingStock: string;
}

export interface ImportReport {
  dryRun: boolean;
  /** True only when the products were actually written. */
  imported: boolean;
  summary: {
    rows: number;
    create: number;
    update: number;
    skip: number;
    withErrors: number;
    openingStockProducts: number;
    newCategories: string[];
    newUnits: string[];
  };
  issues: ImportIssue[];
  /** The total, which may be more than the issues listed. */
  issueCount: number;
  warnings: string[];
  /** Headings in the file that are not columns the importer uses. */
  ignoredColumns: string[];
  preview: ImportPreviewRow[];
}

const ISSUE_LIST_CAP = 200;
const WARNING_LIST_CAP = 30;
const PREVIEW_ROWS = 12;
/** Stands in for a category or unit that will be created at write time. */
const PLACEHOLDER_ID = '00000000-0000-4000-8000-000000000000';
const UPDATE_CHUNK = 200;

type Ref = { id: string; name: string } | { id: null; name: string };

interface CreatePlan {
  kind: 'create';
  row: number;
  id: string;
  data: {
    name: string;
    sku: string;
    barcode: string | null;
    purchasePrice: string;
    sellingPrice: string;
    wholesalePrice: string | null;
    minimumStock: string;
    description: string | null;
    active: boolean;
  };
  category: Ref;
  unit: Ref;
  pack: { unit: Ref; conversion: string; sellingPrice: string; barcode: string | null } | null;
  openingStock: string | null;
}

interface UpdatePlan {
  kind: 'update';
  row: number;
  id: string;
  fields: {
    name?: string;
    barcode?: string;
    purchasePrice?: string;
    sellingPrice?: string;
    wholesalePrice?: string;
    minimumStock?: string;
    description?: string;
    active?: boolean;
  };
  category: Ref | null;
}

type RowPlan = CreatePlan | UpdatePlan;

interface NamedRow {
  id: string;
  name: string;
  active: boolean;
}

interface Catalog {
  categories: Map<string, NamedRow>;
  units: Map<string, NamedRow>;
  defaultUnit: NamedRow | null;
  newCategories: Map<string, string>;
  newUnits: Map<string, string>;
}

const key = (name: string) => name.trim().toLowerCase();

/** "1,200" and "1,200.50" are how people write money; "1.200,50" is not guessed at. */
function cleanNumber(text: string): string {
  return /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(text) ? text.replace(/,/g, '') : text;
}

const YES = new Set(['yes', 'y', 'true', '1', 'active']);
const NO = new Set(['no', 'n', 'false', '0', 'inactive']);

function parseActive(text: string | undefined): boolean | 'invalid' | undefined {
  if (text === undefined) return undefined;
  const word = text.trim().toLowerCase();
  if (YES.has(word)) return true;
  if (NO.has(word)) return false;
  return 'invalid';
}

/** Which import column a field of the product schema came from. */
function columnOfPath(path: readonly PropertyKey[]): ImportColumnKey | null {
  const [field, , inner] = path;
  if (field === 'units') {
    if (inner === 'sellingPrice') return 'packPrice';
    if (inner === 'barcode') return 'packBarcode';
    if (inner === 'unitId') return 'packUnit';
    return 'packQuantity';
  }
  const columns: Record<string, ImportColumnKey> = {
    name: 'name',
    sku: 'sku',
    barcode: 'barcode',
    categoryId: 'category',
    baseUnitId: 'unit',
    unit: 'unit',
    purchasePrice: 'purchasePrice',
    sellingPrice: 'sellingPrice',
    wholesalePrice: 'wholesalePrice',
    minimumStock: 'minimumStock',
    description: 'description',
    active: 'active',
  };
  return typeof field === 'string' ? (columns[field] ?? null) : null;
}

async function loadCatalog(): Promise<Catalog> {
  const [categories, units] = await Promise.all([
    prisma.category.findMany({ select: { id: true, name: true, active: true } }),
    prisma.unit.findMany({ select: { id: true, name: true, active: true } }),
  ]);
  const unitMap = new Map(units.map((unit) => [key(unit.name), unit]));
  const defaultUnit =
    (unitMap.get('pcs')?.active ? unitMap.get('pcs') : undefined) ??
    units.filter((unit) => unit.active).sort((a, b) => a.name.localeCompare(b.name))[0] ??
    null;
  return {
    categories: new Map(categories.map((category) => [key(category.name), category])),
    units: unitMap,
    defaultUnit,
    newCategories: new Map(),
    newUnits: new Map(),
  };
}

interface Reporter {
  issue: (column: ImportColumnKey | null, message: string) => void;
}

function resolveCategory(text: string | undefined, catalog: Catalog, options: ImportOptions, report: Reporter): Ref | null {
  if (!text) {
    report.issue('category', 'Category is required.');
    return null;
  }
  const found = catalog.categories.get(key(text));
  if (found) {
    if (!found.active) {
      report.issue('category', `The category "${found.name}" is switched off in Settings, so products cannot be added to it.`);
      return null;
    }
    return { id: found.id, name: found.name };
  }
  if (!options.createMissing) {
    report.issue('category', `There is no category called "${text}". Add it under Settings → Categories, or tick "Add categories and units that do not exist yet".`);
    return null;
  }
  if (text.length < 2 || text.length > 80) {
    report.issue('category', 'A new category name must be 2 to 80 characters.');
    return null;
  }
  const existingNew = catalog.newCategories.get(key(text));
  if (!existingNew) catalog.newCategories.set(key(text), text);
  return { id: null, name: existingNew ?? text };
}

function resolveUnit(
  text: string | undefined,
  column: 'unit' | 'packUnit',
  catalog: Catalog,
  options: ImportOptions,
  report: Reporter,
): Ref | null {
  if (!text) {
    if (column === 'packUnit') {
      report.issue('packUnit', 'Pack Unit is needed when any Pack column is filled in.');
      return null;
    }
    if (!catalog.defaultUnit) {
      report.issue('unit', 'Unit is blank and there is no "pcs" unit to use instead. Add units under Settings → Units.');
      return null;
    }
    return { id: catalog.defaultUnit.id, name: catalog.defaultUnit.name };
  }
  const found = catalog.units.get(key(text));
  if (found) {
    if (!found.active) {
      report.issue(column, `The unit "${found.name}" is switched off in Settings, so it cannot be used.`);
      return null;
    }
    return { id: found.id, name: found.name };
  }
  if (!options.createMissing) {
    report.issue(column, `There is no unit called "${text}". Add it under Settings → Units, or tick "Add categories and units that do not exist yet".`);
    return null;
  }
  if (text.length > 20) {
    report.issue(column, 'A new unit name must be 20 characters or fewer.');
    return null;
  }
  const existingNew = catalog.newUnits.get(key(text));
  if (!existingNew) catalog.newUnits.set(key(text), text);
  return { id: null, name: existingNew ?? text };
}

const openingSchema = z.object({ value: quantityField('Opening Stock') });

interface Lookups {
  /** Existing products by upper-case SKU. */
  existing: Map<string, { id: string; sku: string }>;
  /** Barcodes already in the catalogue, and the product that holds each. */
  barcodeOwner: Map<string, { productId: string; sku: string }>;
}

async function loadLookups(rows: readonly ImportRow[]): Promise<Lookups> {
  const skus = [...new Set(rows.flatMap((row) => (row.cells.sku ? [row.cells.sku.trim().toUpperCase()] : [])))];
  const barcodes = [
    ...new Set(rows.flatMap((row) => [row.cells.barcode, row.cells.packBarcode].filter((value): value is string => Boolean(value)))),
  ];

  const [existing, onProducts, onUnits] = await Promise.all([
    skus.length > 0 ? prisma.product.findMany({ where: { sku: { in: skus } }, select: { id: true, sku: true } }) : [],
    barcodes.length > 0
      ? prisma.product.findMany({ where: { barcode: { in: barcodes } }, select: { id: true, sku: true, barcode: true } })
      : [],
    barcodes.length > 0
      ? prisma.productUnit.findMany({
          where: { barcode: { in: barcodes } },
          select: { barcode: true, productId: true, product: { select: { sku: true } } },
        })
      : [],
  ]);

  const barcodeOwner = new Map<string, { productId: string; sku: string }>();
  for (const product of onProducts) if (product.barcode) barcodeOwner.set(product.barcode, { productId: product.id, sku: product.sku });
  for (const unit of onUnits) if (unit.barcode) barcodeOwner.set(unit.barcode, { productId: unit.productId, sku: unit.product.sku });

  return { existing: new Map(existing.map((product) => [product.sku, product])), barcodeOwner };
}

interface Planned {
  plans: RowPlan[];
  issues: ImportIssue[];
  issueCount: number;
  warnings: string[];
  preview: ImportPreviewRow[];
  skipped: number;
  rowsWithErrors: number;
}

function planRows(rows: readonly ImportRow[], catalog: Catalog, lookups: Lookups, options: ImportOptions, actor: ImportActor): Planned {
  const out: Planned = { plans: [], issues: [], issueCount: 0, warnings: [], preview: [], skipped: 0, rowsWithErrors: 0 };
  const seenSku = new Map<string, number>();
  const seenBarcode = new Map<string, number>();
  let ignoredByUpdate = 0;
  let stockWithoutPermission = 0;

  for (const { row, cells } of rows) {
    let failed = false;
    const report: Reporter = {
      issue: (column, message) => {
        failed = true;
        out.issueCount += 1;
        if (out.issues.length < ISSUE_LIST_CAP) out.issues.push({ row, column: column ? HEADING_OF[column] : null, message });
      },
    };

    const sku = (cells.sku ?? '').trim().toUpperCase();
    const previewOf = (action: ImportPreviewRow['action']): ImportPreviewRow => ({
      row,
      action,
      sku,
      name: cells.name ?? '',
      category: cells.category ?? '',
      unit: cells.unit ?? '',
      purchasePrice: cells.purchasePrice ?? '',
      sellingPrice: cells.sellingPrice ?? '',
      openingStock: cells.openingStock ?? '',
    });
    const addPreview = (action: ImportPreviewRow['action']) => {
      if (out.preview.length < PREVIEW_ROWS) out.preview.push(previewOf(action));
    };

    if (sku.startsWith(SAMPLE_SKU_PREFIX)) {
      report.issue('sku', 'This is one of the example rows from the template. Delete it, or give it your own product details.');
    }

    // The same code twice in one file is almost always a paste mistake, and with
    // "update" it would mean the second row silently wins.
    if (sku) {
      const first = seenSku.get(sku);
      if (first !== undefined) report.issue('sku', `The same SKU is already used on row ${first}.`);
      else seenSku.set(sku, row);
    }

    const checkBarcode = (value: string | null | undefined, column: ImportColumnKey, ownProductId?: string) => {
      if (!value) return;
      const first = seenBarcode.get(value);
      if (first !== undefined) {
        report.issue(column, `The barcode ${value} is already used on row ${first}.`);
        return;
      }
      seenBarcode.set(value, row);
      const owner = lookups.barcodeOwner.get(value);
      if (owner && owner.productId !== ownProductId) {
        report.issue(column, `The barcode ${value} already belongs to the product ${owner.sku}.`);
      }
    };

    const existing = sku ? lookups.existing.get(sku) : undefined;

    // ---- a product that is already in the catalogue
    if (existing) {
      if (options.mode === 'skip') {
        out.skipped += 1;
        if (failed) out.rowsWithErrors += 1;
        addPreview(failed ? 'error' : 'skip');
        continue;
      }

      const candidate: Record<string, unknown> = { sku: cells.sku };
      for (const field of ['name', 'purchasePrice', 'sellingPrice', 'wholesalePrice', 'minimumStock', 'barcode', 'description'] as const) {
        const text = cells[field];
        if (text === undefined) continue;
        candidate[field] = ['purchasePrice', 'sellingPrice', 'wholesalePrice', 'minimumStock'].includes(field) ? cleanNumber(text) : text;
      }
      const active = parseActive(cells.active);
      if (active === 'invalid') report.issue('active', 'Active must be Yes or No.');
      else if (active !== undefined) candidate.active = active;

      let category: Ref | null = null;
      if (cells.category !== undefined) {
        category = resolveCategory(cells.category, catalog, options, report);
        if (category) candidate.categoryId = category.id ?? PLACEHOLDER_ID;
      }

      const parsed = importedProductUpdateSchema.safeParse(candidate);
      if (!parsed.success) {
        const reported = new Set<string>();
        for (const issue of parsed.error.issues) {
          const column = columnOfPath(issue.path);
          const text = `${column ?? ''}|${issue.message}`;
          if (reported.has(text)) continue;
          reported.add(text);
          report.issue(column, issue.message);
        }
      }
      checkBarcode(cells.barcode, 'barcode', existing.id);

      if (cells.unit !== undefined || cells.packUnit !== undefined || cells.openingStock !== undefined) ignoredByUpdate += 1;

      if (failed || !parsed.success) {
        out.rowsWithErrors += 1;
        addPreview('error');
        continue;
      }

      const data = parsed.data;
      const fields: UpdatePlan['fields'] = {
        ...(data.name === undefined ? {} : { name: data.name }),
        ...(typeof data.barcode === 'string' ? { barcode: data.barcode } : {}),
        ...(data.purchasePrice === undefined ? {} : { purchasePrice: data.purchasePrice }),
        ...(data.sellingPrice === undefined ? {} : { sellingPrice: data.sellingPrice }),
        ...(typeof data.wholesalePrice === 'string' ? { wholesalePrice: data.wholesalePrice } : {}),
        ...(data.minimumStock === undefined ? {} : { minimumStock: data.minimumStock }),
        ...(typeof data.description === 'string' ? { description: data.description } : {}),
        ...(data.active === undefined ? {} : { active: data.active }),
      };
      if (Object.keys(fields).length === 0 && !category) {
        out.skipped += 1;
        addPreview('skip');
        continue;
      }
      out.plans.push({ kind: 'update', row, id: existing.id, fields, category });
      addPreview('update');
      continue;
    }

    // ---- a new product
    const category = resolveCategory(cells.category, catalog, options, report);
    const unit = resolveUnit(cells.unit, 'unit', catalog, options, report);

    const hasPack = [cells.packUnit, cells.packQuantity, cells.packPrice, cells.packBarcode].some((value) => value !== undefined);
    let packUnit: Ref | null = null;
    if (hasPack) {
      packUnit = resolveUnit(cells.packUnit, 'packUnit', catalog, options, report);
      if (cells.packQuantity === undefined) report.issue('packQuantity', 'Pack Quantity is needed when any Pack column is filled in.');
      if (cells.packPrice === undefined) report.issue('packPrice', 'Pack Price is needed when any Pack column is filled in.');
      if (packUnit && unit && key(packUnit.name) === key(unit.name)) {
        report.issue('packUnit', 'The Pack Unit must be different from the Unit the product is counted in.');
      }
    }

    const active = parseActive(cells.active);
    if (active === 'invalid') report.issue('active', 'Active must be Yes or No.');

    const candidate = {
      name: cells.name,
      sku: cells.sku,
      barcode: cells.barcode,
      categoryId: category ? (category.id ?? PLACEHOLDER_ID) : PLACEHOLDER_ID,
      baseUnitId: unit ? (unit.id ?? PLACEHOLDER_ID) : PLACEHOLDER_ID,
      units:
        hasPack && packUnit
          ? [
              {
                unitId: packUnit.id ?? PLACEHOLDER_ID,
                conversion: cleanNumber(cells.packQuantity ?? ''),
                sellingPrice: cleanNumber(cells.packPrice ?? ''),
                barcode: cells.packBarcode,
              },
            ]
          : [],
      purchasePrice: cleanNumber(cells.purchasePrice ?? ''),
      sellingPrice: cleanNumber(cells.sellingPrice ?? ''),
      wholesalePrice: cells.wholesalePrice === undefined ? undefined : cleanNumber(cells.wholesalePrice),
      minimumStock: cells.minimumStock === undefined ? undefined : cleanNumber(cells.minimumStock),
      description: cells.description,
      active: active === 'invalid' ? undefined : active,
    };

    const parsed = createProductSchema.safeParse(candidate);
    if (!parsed.success) {
      const reported = new Set<string>();
      for (const issue of parsed.error.issues) {
        const column = columnOfPath(issue.path);
        // These two are already reported with a better message above.
        if (column === 'category' || column === 'unit' || column === 'active') continue;
        if (hasPack && !packUnit && column === 'packUnit') continue;
        const text = `${column ?? ''}|${issue.message}`;
        if (reported.has(text)) continue;
        reported.add(text);
        report.issue(column, issue.message);
      }
    }

    checkBarcode(cells.barcode, 'barcode');
    checkBarcode(cells.packBarcode, 'packBarcode');

    let openingStock: string | null = null;
    if (cells.openingStock !== undefined) {
      const stock = openingSchema.safeParse({ value: cleanNumber(cells.openingStock) });
      if (!stock.success) {
        report.issue('openingStock', stock.error.issues[0]?.message ?? 'Opening Stock is not a valid quantity.');
      } else if (Number(stock.data.value) > 0) {
        if (actor.canRecordStock) openingStock = stock.data.value;
        else stockWithoutPermission += 1;
      }
    }

    if (failed || !parsed.success || !category || !unit) {
      out.rowsWithErrors += 1;
      addPreview('error');
      continue;
    }

    const product = parsed.data;
    const pack = product.units[0];
    out.plans.push({
      kind: 'create',
      row,
      id: randomUUID(),
      data: {
        name: product.name,
        sku: product.sku,
        barcode: product.barcode ?? null,
        purchasePrice: product.purchasePrice,
        sellingPrice: product.sellingPrice,
        wholesalePrice: product.wholesalePrice ?? null,
        minimumStock: product.minimumStock,
        description: product.description ?? null,
        active: product.active,
      },
      category,
      unit,
      pack: pack && packUnit ? { unit: packUnit, conversion: pack.conversion, sellingPrice: pack.sellingPrice, barcode: pack.barcode ?? null } : null,
      openingStock,
    });
    addPreview('create');
  }

  if (stockWithoutPermission > 0) {
    out.issueCount += 1;
    out.issues.unshift({
      row: 0,
      column: HEADING_OF.openingStock,
      message: `${stockWithoutPermission} ${stockWithoutPermission === 1 ? 'row has' : 'rows have'} an Opening Stock but your role cannot record stock. Ask an administrator to import this file, or remove the Opening Stock column.`,
    });
  }
  if (ignoredByUpdate > 0) {
    out.warnings.push(
      `${ignoredByUpdate} ${ignoredByUpdate === 1 ? 'product' : 'products'} already exist: their Unit, Pack and Opening Stock columns are ignored. Only the other columns are updated.`,
    );
  }
  return out;
}

function summarise(rowCount: number, planned: Planned, catalog: Catalog, ignored: string[], options: ImportOptions): ImportReport {
  const creates = planned.plans.filter((plan): plan is CreatePlan => plan.kind === 'create');
  const updates = planned.plans.filter((plan) => plan.kind === 'update');
  if (ignored.length > 0) {
    planned.warnings.push(`These columns are not used and were ignored: ${ignored.join(', ')}.`);
  }
  return {
    dryRun: options.dryRun,
    imported: false,
    summary: {
      rows: rowCount,
      create: creates.length,
      update: updates.length,
      skip: planned.skipped,
      withErrors: planned.rowsWithErrors,
      openingStockProducts: creates.filter((plan) => plan.openingStock !== null).length,
      newCategories: [...catalog.newCategories.values()],
      newUnits: [...catalog.newUnits.values()],
    },
    issues: planned.issues,
    issueCount: planned.issueCount,
    warnings: planned.warnings.slice(0, WARNING_LIST_CAP),
    ignoredColumns: ignored,
    preview: planned.preview,
  };
}

async function commit(planned: Planned, catalog: Catalog, actor: ImportActor): Promise<void> {
  const creates = planned.plans.filter((plan): plan is CreatePlan => plan.kind === 'create');
  const updates = planned.plans.filter((plan): plan is UpdatePlan => plan.kind === 'update');

  await prisma.$transaction(
    async (tx) => {
      const categoryIds = new Map<string, string>();
      for (const [lower, name] of catalog.newCategories) {
        const created = await tx.category.create({ data: { name, active: true }, select: { id: true } });
        categoryIds.set(lower, created.id);
      }
      const unitIds = new Map<string, string>();
      for (const [lower, name] of catalog.newUnits) {
        const created = await tx.unit.create({ data: { name, active: true }, select: { id: true } });
        unitIds.set(lower, created.id);
      }
      const categoryId = (ref: Ref) => ref.id ?? (categoryIds.get(key(ref.name)) as string);
      const unitId = (ref: Ref) => ref.id ?? (unitIds.get(key(ref.name)) as string);

      if (creates.length > 0) {
        await tx.product.createMany({
          data: creates.map((plan) => ({
            id: plan.id,
            name: plan.data.name,
            sku: plan.data.sku,
            barcode: plan.data.barcode,
            categoryId: categoryId(plan.category),
            baseUnitId: unitId(plan.unit),
            purchasePrice: toDecimal(plan.data.purchasePrice),
            sellingPrice: toDecimal(plan.data.sellingPrice),
            wholesalePrice: toOptionalDecimal(plan.data.wholesalePrice),
            minimumStock: toDecimal(plan.data.minimumStock),
            description: plan.data.description,
            active: plan.data.active,
          })),
        });

        const packs = creates.flatMap((plan) => (plan.pack ? [{ plan, pack: plan.pack }] : []));
        if (packs.length > 0) {
          await tx.productUnit.createMany({
            data: packs.map(({ plan, pack }) => ({
              productId: plan.id,
              unitId: unitId(pack.unit),
              conversion: toDecimal(pack.conversion),
              sellingPrice: toDecimal(pack.sellingPrice),
              barcode: pack.barcode,
            })),
          });
        }

        await postOpeningStockBatch(
          tx,
          creates.flatMap((plan) => (plan.openingStock ? [{ productId: plan.id, quantity: toDecimal(plan.openingStock), unitName: plan.unit.name }] : [])),
          actor.id,
          'Opening stock from product import',
        );
      }

      // Existing products: one statement per chunk. A blank cell is NULL here and
      // COALESCE keeps what is stored, so "leave it blank to leave it alone" holds.
      for (let start = 0; start < updates.length; start += UPDATE_CHUNK) {
        const chunk = updates.slice(start, start + UPDATE_CHUNK);
        const values = chunk.map(
          (plan) => Prisma.sql`(
            ${plan.id}::uuid,
            ${plan.fields.name ?? null}::text,
            ${plan.category ? categoryId(plan.category) : null}::uuid,
            ${plan.fields.purchasePrice ?? null}::numeric,
            ${plan.fields.sellingPrice ?? null}::numeric,
            ${plan.fields.wholesalePrice ?? null}::numeric,
            ${plan.fields.barcode ?? null}::text,
            ${plan.fields.minimumStock ?? null}::numeric,
            ${plan.fields.description ?? null}::text,
            ${plan.fields.active ?? null}::boolean
          )`,
        );
        await tx.$executeRaw`
          UPDATE "Product" AS p SET
            "name" = COALESCE(v."name", p."name"),
            "categoryId" = COALESCE(v."categoryId", p."categoryId"),
            "purchasePrice" = COALESCE(v."purchasePrice", p."purchasePrice"),
            "sellingPrice" = COALESCE(v."sellingPrice", p."sellingPrice"),
            "wholesalePrice" = COALESCE(v."wholesalePrice", p."wholesalePrice"),
            "barcode" = COALESCE(v."barcode", p."barcode"),
            "minimumStock" = COALESCE(v."minimumStock", p."minimumStock"),
            "description" = COALESCE(v."description", p."description"),
            "active" = COALESCE(v."active", p."active"),
            "updatedAt" = NOW()
          FROM (VALUES ${Prisma.join(values)}) AS v(
            "id", "name", "categoryId", "purchasePrice", "sellingPrice", "wholesalePrice",
            "barcode", "minimumStock", "description", "active"
          )
          WHERE p."id" = v."id"
        `;
      }
    },
    { timeout: 120_000, maxWait: 10_000 },
  );
}

export async function importProducts(
  file: { buffer: Buffer; originalname: string },
  options: ImportOptions,
  actor: ImportActor,
): Promise<ImportReport> {
  const parsed = await readImportFile(file, options.mode);
  const catalog = await loadCatalog();
  const lookups = await loadLookups(parsed.rows);
  const planned = planRows(parsed.rows, catalog, lookups, options, actor);
  const report = summarise(parsed.rows.length, planned, catalog, parsed.ignoredHeadings, options);

  if (options.dryRun || planned.issueCount > 0) return report;

  try {
    await commit(planned, catalog, actor);
  } catch (error) {
    // Someone added a product with one of these codes since the file was checked.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw conflict('Another product was added with one of the same SKUs or barcodes while this file was being imported. Nothing was imported — check the file again.');
    }
    throw error;
  }

  logger.info(
    {
      created: report.summary.create,
      updated: report.summary.update,
      skipped: report.summary.skip,
      categories: report.summary.newCategories.length,
      units: report.summary.newUnits.length,
      openingStock: report.summary.openingStockProducts,
      by: actor.id,
    },
    'Products imported',
  );
  return { ...report, imported: true };
}
