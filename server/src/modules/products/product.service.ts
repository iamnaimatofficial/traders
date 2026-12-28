import { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { conflict, duplicateField, notFound, unprocessable } from '../../utils/app-error.js';
import { activeFilter, searchFilter, skipFor } from '../../utils/query.js';
import {
  decimalToString,
  normaliseDecimalString,
  optionalDecimalToString,
  toDecimal,
  toOptionalDecimal,
} from '../../utils/numeric.js';
import { IMAGE_TYPES, discardStored, releaseStored, storeFile } from '../storage/storage.service.js';
import type { StoredFile } from '../storage/storage.service.js';
import { offerPicture } from '../storage/r2-usage.js';
import { businessLowStockThreshold } from '../stock/stock.service.js';
import { findUnitByName, preferredBaseUnit } from '../units/unit.service.js';
import type {
  CreateProductInput,
  ListProductsQuery,
  ProductStatsQuery,
  ProductUnitInput,
  SetProductsOnlineInput,
  UpdateProductInput,
} from './product.schema.js';

/**
 * Product catalogue.
 *
 * `currentStock` is returned but never written here. It is a cached projection
 * of `StockTransaction` history, owned by the stock service from Phase 3
 * onwards; a product created in this module always starts at zero and gains
 * stock only through a recorded movement.
 *
 * Units: `baseUnit` is what stock is counted in and what the product's own
 * prices are per. `units` are the additional selling units — a carton of 24, a
 * bundle of 12 — each with a conversion to the base unit, its own prices and
 * an optional barcode of its own. There is one stock figure, in the base unit.
 */

const IMAGE_MAX_BYTES = 3 * 1024 * 1024;

const productUnitSelect = {
  id: true,
  unitId: true,
  conversion: true,
  sellingPrice: true,
  wholesalePrice: true,
  barcode: true,
  unit: { select: { name: true } },
} satisfies Prisma.ProductUnitSelect;

const productSelect = {
  id: true,
  name: true,
  sku: true,
  barcode: true,
  categoryId: true,
  baseUnitId: true,
  purchasePrice: true,
  sellingPrice: true,
  wholesalePrice: true,
  currentStock: true,
  minimumStock: true,
  imagePath: true,
  description: true,
  active: true,
  showOnline: true,
  featured: true,
  createdAt: true,
  updatedAt: true,
  category: { select: { id: true, name: true, active: true } },
  baseUnit: { select: { name: true } },
  // Retired packs are excluded here rather than filtered by each caller:
  // the catalogue's contract is 'the units this product can be sold in'. The
  // rows still exist, so an old invoice line and the pack's barcode are safe.
  units: { where: { active: true }, select: productUnitSelect, orderBy: { conversion: 'asc' } },
} satisfies Prisma.ProductSelect;

type ProductRow = Prisma.ProductGetPayload<{ select: typeof productSelect }>;

export interface ProductUnitView {
  id: string;
  unitId: string;
  unitName: string;
  /** Base units in one of this unit. */
  conversion: string;
  sellingPrice: string;
  wholesalePrice: string | null;
  barcode: string | null;
}

export interface ProductView {
  id: string;
  name: string;
  sku: string;
  barcode: string | null;
  categoryId: string;
  category: { id: string; name: string; active: boolean };
  baseUnitId: string;
  /** The base unit's name — what stock and the product's own prices are per. */
  unit: string;
  /** Additional selling units, smallest conversion first. */
  units: ProductUnitView[];
  purchasePrice: string;
  sellingPrice: string;
  wholesalePrice: string | null;
  /** Read-only here — maintained by the stock service. In the base unit. */
  currentStock: string;
  minimumStock: string;
  imagePath: string | null;
  description: string | null;
  active: boolean;
  /** Shown in the online shop, and among its first products. */
  showOnline: boolean;
  featured: boolean;
  createdAt: Date;
  updatedAt: Date;
}

function toView(row: ProductRow): ProductView {
  const { baseUnit, units, ...rest } = row;
  return {
    ...rest,
    // A picture in R2 is not offered once the month's request allowance is used up.
    imagePath: offerPicture(row.imagePath),
    unit: baseUnit.name,
    units: units.map((unit) => ({
      id: unit.id,
      unitId: unit.unitId,
      unitName: unit.unit.name,
      conversion: decimalToString(unit.conversion),
      sellingPrice: decimalToString(unit.sellingPrice),
      wholesalePrice: optionalDecimalToString(unit.wholesalePrice),
      barcode: unit.barcode,
    })),
    purchasePrice: decimalToString(row.purchasePrice),
    sellingPrice: decimalToString(row.sellingPrice),
    wholesalePrice: optionalDecimalToString(row.wholesalePrice),
    currentStock: decimalToString(row.currentStock),
    minimumStock: decimalToString(row.minimumStock),
  };
}

/**
 * Which unit the product is counted in.
 *
 * By id when the form sent one, by name for older clients and the seed, and
 * the usual default (`preferredBaseUnit`) when neither was given. A product keeps an inactive base unit it
 * already has; it just cannot be newly assigned one.
 */
async function resolveBaseUnit(input: { baseUnitId?: string; unit?: string }, currentId?: string): Promise<string> {
  if (input.baseUnitId) {
    const unit = await prisma.unit.findUnique({ where: { id: input.baseUnitId }, select: { id: true, active: true } });
    if (!unit || (!unit.active && unit.id !== currentId)) {
      throw unprocessable('The selected unit is not available.', {
        fieldErrors: { baseUnitId: ['Choose an active unit.'] },
      });
    }
    return unit.id;
  }

  if (input.unit) {
    const unit = await findUnitByName(input.unit);
    if (!unit || (!unit.active && unit.id !== currentId)) {
      throw unprocessable(`The unit "${input.unit}" is not defined. Add it under Settings → Units first.`, {
        fieldErrors: { unit: ['Choose a unit that exists in Settings.'] },
      });
    }
    return unit.id;
  }

  if (currentId) return currentId;

  const fallback = preferredBaseUnit(
    await prisma.unit.findMany({ where: { active: true }, select: { id: true, name: true, active: true } }),
  );
  if (!fallback) {
    throw unprocessable('No units are defined. Add one under Settings → Units first.', {
      fieldErrors: { baseUnitId: ['Choose a unit.'] },
    });
  }
  return fallback.id;
}

/** Every selling unit must be a real, active unit and must not be the base unit. */
async function assertSellingUnits(units: readonly ProductUnitInput[], baseUnitId: string): Promise<void> {
  if (units.length === 0) return;

  const found = await prisma.unit.findMany({
    where: { id: { in: units.map((unit) => unit.unitId) } },
    select: { id: true, active: true },
  });
  const byId = new Map(found.map((unit) => [unit.id, unit]));

  for (const [index, unit] of units.entries()) {
    if (unit.unitId === baseUnitId) {
      throw unprocessable('The base unit cannot also be listed as a selling unit.', {
        fieldErrors: { [`units.${index}.unitId`]: ['This is already the base unit.'] },
      });
    }
    const record = byId.get(unit.unitId);
    if (!record || !record.active) {
      throw unprocessable('One of the selling units is not available.', {
        fieldErrors: { [`units.${index}.unitId`]: ['Choose an active unit.'] },
      });
    }
  }
}

/**
 * Refuses to re-base a product that already has history.
 *
 * The base unit is not a label on the quantity — it *is* the quantity's meaning.
 * `Product.currentStock` and every `StockTransaction.quantity` are plain numbers
 * counted in it, and the unit they are displayed with is joined live from
 * `Product.baseUnitId` at read time. Switching a product from pieces to cartons
 * therefore rewrites the past: 1200 pieces on the shelf silently become 1200
 * cartons, and every historical movement is relabelled with it. The product's
 * own prices are per base unit too, and its selling-unit conversions are all
 * expressed against the old base, so both are left describing something that no
 * longer exists.
 *
 * Nothing can be rebased safely after the fact, because the entered quantities
 * were never recorded with the unit they were entered in. So the change is
 * refused outright once any movement or sale exists. A product that has never
 * held stock has nothing to corrupt and may still be corrected freely.
 */
async function assertBaseUnitChangeable(productId: string): Promise<void> {
  const [movements, soldLines] = await Promise.all([
    prisma.stockTransaction.count({ where: { productId } }),
    // Checked as well as movements, not instead of them: today every invoice
    // line posts a movement in the same transaction, but a line is the record
    // that carries a snapshotted conversion, and it must never be orphaned from
    // the base it was calculated against.
    prisma.invoiceItem.count({ where: { productId } }),
  ]);

  if (movements === 0 && soldLines === 0) return;

  throw unprocessable(
    'This product already has stock history, so its base unit can no longer be changed. Create a new product instead.',
    { fieldErrors: { baseUnitId: ['Cannot be changed once the product has stock movements or sales.'] } },
  );
}

/**
 * SKU and barcodes are the catalogue's identifying codes, so a collision is
 * reported against the specific field rather than as a generic conflict — the
 * form can then highlight the input the user has to change.
 *
 * Barcodes are unique across the whole catalogue, product-level and
 * unit-level alike: a scanner must resolve a code to exactly one thing.
 */
async function assertCodesAvailable(
  input: { sku?: string; barcodes: { path: string; value: string }[] },
  excludeId?: string,
): Promise<void> {
  const notSelf = excludeId ? { id: { not: excludeId } } : {};

  if (input.sku) {
    const clash = await prisma.product.findFirst({ where: { sku: input.sku, ...notSelf }, select: { id: true } });
    if (clash) throw duplicateField('sku', 'A product with this SKU already exists.');
  }

  const seen = new Map<string, string>();
  for (const barcode of input.barcodes) {
    const previous = seen.get(barcode.value);
    if (previous !== undefined) {
      throw duplicateField(barcode.path, 'The same barcode is used twice on this product.');
    }
    seen.set(barcode.value, barcode.path);
  }
  if (seen.size === 0) return;

  const values = [...seen.keys()];
  const [onProducts, onUnits] = await Promise.all([
    prisma.product.findFirst({ where: { barcode: { in: values }, ...notSelf }, select: { barcode: true } }),
    prisma.productUnit.findFirst({
      where: { barcode: { in: values }, ...(excludeId ? { productId: { not: excludeId } } : {}) },
      select: { barcode: true },
    }),
  ]);
  const taken = onProducts?.barcode ?? onUnits?.barcode;
  if (taken) {
    throw duplicateField(seen.get(taken) ?? 'barcode', 'A product with this barcode already exists.');
  }
}

/** An inactive category may remain on an existing product but cannot be newly assigned. */
async function assertAssignableCategory(categoryId: string): Promise<void> {
  const category = await prisma.category.findUnique({ where: { id: categoryId }, select: { id: true, active: true } });
  if (!category || !category.active) {
    throw unprocessable('The selected category is not available.', {
      fieldErrors: { categoryId: ['Choose an active category.'] },
    });
  }
}

function unitBarcodes(units: readonly ProductUnitInput[]): { path: string; value: string }[] {
  return units.flatMap((unit, index) => (unit.barcode ? [{ path: `units.${index}.barcode`, value: unit.barcode }] : []));
}

function toUnitData(unit: ProductUnitInput) {
  return {
    unitId: unit.unitId,
    conversion: toDecimal(unit.conversion),
    sellingPrice: toDecimal(unit.sellingPrice),
    wholesalePrice: toOptionalDecimal(unit.wholesalePrice),
    barcode: unit.barcode ?? null,
  };
}

export async function listProducts(query: ListProductsQuery): Promise<{ rows: ProductView[]; total: number }> {
  const search = searchFilter(query.search, ['name', 'sku', 'barcode']);
  const where: Prisma.ProductWhereInput = {
    ...(search.OR
      ? // A unit-level barcode must find the product too: a scanner does not
        // know which table the code lives in.
        { OR: [...search.OR, { units: { some: { active: true, barcode: { contains: query.search, mode: 'insensitive' } } } }] }
      : {}),
    ...activeFilter(query.status),
    ...(query.categoryId === 'all' ? {} : { categoryId: query.categoryId }),
    ...(query.inStock === 'true' ? { currentStock: { gt: 0 } } : {}),
    ...(query.online === undefined ? {} : { showOnline: query.online === 'true' }),
  };

  const [rows, total] = await prisma.$transaction([
    prisma.product.findMany({
      where,
      select: productSelect,
      orderBy: [{ active: 'desc' }, { name: 'asc' }],
      skip: skipFor(query),
      take: query.pageSize,
    }),
    prisma.product.count({ where }),
  ]);

  return { rows: rows.map(toView), total };
}

export interface ProductStats {
  products: number;
  active: number;
  inactive: number;
  /** Active products at or below their reorder level but not yet at zero. */
  lowStock: number;
  /** Active products with nothing left on the shelf. */
  outOfStock: number;
  /** What the stock on hand cost, across the products in scope. */
  stockValue: string;
  /** What the same stock would fetch at the selling price. */
  retailValue: string;
}

/**
 * The totals over the product list.
 *
 * Raw SQL, because two of the figures compare or multiply columns of the same
 * row — a product is low when its stock is at or below its own reorder level, and
 * its value is stock times price — and the database should do that over the whole
 * catalogue rather than ship every product to Node to add up.
 *
 * The filter mirrors `listProducts` condition for condition, including the
 * unit-level barcode a scanner would find, and a test holds the two to the same
 * rows. Low and out-of-stock use the stock screen's own definition of "low" — the
 * product's reorder level, or the shop's default when it has none — so a number
 * here cannot differ from the same number there.
 */
export async function getProductStats(query: ProductStatsQuery): Promise<ProductStats> {
  const conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];

  if (query.search) {
    const term = `%${query.search}%`;
    conditions.push(
      Prisma.sql`(p.name ILIKE ${term}
        OR p.sku ILIKE ${term}
        OR COALESCE(p.barcode, '') ILIKE ${term}
        OR EXISTS (
          SELECT 1 FROM "ProductUnit" u
          WHERE u."productId" = p.id AND u.active AND COALESCE(u.barcode, '') ILIKE ${term}
        ))`,
    );
  }
  if (query.status !== 'all') conditions.push(Prisma.sql`p.active = ${query.status === 'active'}`);
  if (query.categoryId !== 'all') conditions.push(Prisma.sql`p."categoryId" = ${query.categoryId}::uuid`);
  if (query.inStock === 'true') conditions.push(Prisma.sql`p."currentStock" > 0`);

  const threshold = await businessLowStockThreshold();
  const effectiveThreshold = Prisma.sql`CASE WHEN p."minimumStock" > 0 THEN p."minimumStock" ELSE ${threshold}::numeric END`;

  const [row] = await prisma.$queryRaw<
    [
      {
        products: number;
        active: number;
        lowStock: number;
        outOfStock: number;
        stockValue: string;
        retailValue: string;
      },
    ]
  >`
    SELECT
      COUNT(*)::int                                                                         AS "products",
      COUNT(*) FILTER (WHERE p.active)::int                                                 AS "active",
      COUNT(*) FILTER (WHERE p.active AND p."currentStock" > 0
                        AND p."currentStock" <= ${effectiveThreshold})::int                  AS "lowStock",
      COUNT(*) FILTER (WHERE p.active AND p."currentStock" <= 0)::int                       AS "outOfStock",
      COALESCE(SUM(p."currentStock" * p."purchasePrice") FILTER (WHERE p."currentStock" > 0), 0)::text AS "stockValue",
      COALESCE(SUM(p."currentStock" * p."sellingPrice") FILTER (WHERE p."currentStock" > 0), 0)::text  AS "retailValue"
    FROM "Product" p
    WHERE ${Prisma.join(conditions, ' AND ')}
  `;

  return {
    products: row.products,
    active: row.active,
    inactive: row.products - row.active,
    lowStock: row.lowStock,
    outOfStock: row.outOfStock,
    // Raw SQL carries the column scale (100.000); normalised so figures read the
    // same shape here as everywhere else in the API.
    stockValue: normaliseDecimalString(row.stockValue),
    retailValue: normaliseDecimalString(row.retailValue),
  };
}

export async function getProduct(id: string): Promise<ProductView> {
  const row = await prisma.product.findUnique({ where: { id }, select: productSelect });
  if (!row) throw notFound('That product was not found.');
  return toView(row);
}

export async function createProduct(input: CreateProductInput): Promise<ProductView> {
  await assertAssignableCategory(input.categoryId);
  const baseUnitId = await resolveBaseUnit(input);
  await assertSellingUnits(input.units, baseUnitId);
  await assertCodesAvailable({
    sku: input.sku,
    barcodes: [...(input.barcode ? [{ path: 'barcode', value: input.barcode }] : []), ...unitBarcodes(input.units)],
  });

  const row = await prisma.product.create({
    data: {
      name: input.name,
      sku: input.sku,
      barcode: input.barcode ?? null,
      categoryId: input.categoryId,
      baseUnitId,
      purchasePrice: toDecimal(input.purchasePrice),
      sellingPrice: toDecimal(input.sellingPrice),
      wholesalePrice: toOptionalDecimal(input.wholesalePrice),
      minimumStock: toDecimal(input.minimumStock),
      description: input.description ?? null,
      active: input.active,
      showOnline: input.showOnline,
      featured: input.featured,
      units: { create: input.units.map(toUnitData) },
      // currentStock is deliberately omitted: it defaults to 0 and only the
      // stock service may change it.
    },
    select: productSelect,
  });

  logger.info({ productId: row.id, sku: row.sku, units: row.units.length }, 'Product created');
  return toView(row);
}

export async function updateProduct(id: string, input: UpdateProductInput): Promise<ProductView> {
  const existing = await prisma.product.findUnique({
    where: { id },
    select: {
      id: true,
      categoryId: true,
      sku: true,
      barcode: true,
      baseUnitId: true,
      units: { select: { unitId: true, barcode: true } },
    },
  });
  if (!existing) throw notFound('That product was not found.');

  if (input.categoryId && input.categoryId !== existing.categoryId) {
    await assertAssignableCategory(input.categoryId);
  }

  const baseUnitId =
    input.baseUnitId || input.unit ? await resolveBaseUnit(input, existing.baseUnitId) : existing.baseUnitId;

  if (baseUnitId !== existing.baseUnitId) {
    await assertBaseUnitChangeable(id);
  }

  if (input.units) {
    await assertSellingUnits(input.units, baseUnitId);
  } else if (baseUnitId !== existing.baseUnitId && existing.units.some((unit) => unit.unitId === baseUnitId)) {
    throw unprocessable('That unit is already one of the product’s selling units. Remove it there first.', {
      fieldErrors: { baseUnitId: ['Already a selling unit of this product.'] },
    });
  }

  // Every barcode the product will carry after the update, so a code moved
  // from one unit to another on the same product is not reported as a clash.
  const productBarcode = input.barcode === undefined ? existing.barcode : input.barcode;
  const barcodes = [
    ...(productBarcode ? [{ path: 'barcode', value: productBarcode }] : []),
    ...(input.units
      ? unitBarcodes(input.units)
      : existing.units.flatMap((unit, index) =>
          unit.barcode ? [{ path: `units.${index}.barcode`, value: unit.barcode }] : [],
        )),
  ];
  await assertCodesAvailable({ ...(input.sku && input.sku !== existing.sku ? { sku: input.sku } : {}), barcodes }, id);

  const row = await prisma.$transaction(async (tx) => {
    if (input.units) {
      // The submitted list is the whole set: units left out are retired, the
      // rest are updated in place. Historical invoice lines are unaffected —
      // they carry their own copy of the unit name and conversion.
      //
      // Retired rather than deleted, and deliberately without first asking
      // whether the pack was ever sold. That question cannot be answered
      // reliably: an invoice line records `unitName` as text and a unit can be
      // renamed, so a "has this been sold?" check matching the current name
      // would miss the very history it is meant to protect and delete the row
      // anyway. Keeping the row costs nothing — `@@unique([productId, unitId])`
      // means re-adding the unit revives this same record — and it keeps the
      // pack's conversion and its barcode from being handed to something else.
      await tx.productUnit.updateMany({
        where: { productId: id, unitId: { notIn: input.units.map((unit) => unit.unitId) }, active: true },
        data: { active: false },
      });
      for (const unit of input.units) {
        const data = toUnitData(unit);
        await tx.productUnit.upsert({
          where: { productId_unitId: { productId: id, unitId: unit.unitId } },
          create: { productId: id, ...data },
          // `active: true` revives a pack size that was retired earlier.
          update: { ...data, active: true },
        });
      }
    }

    return tx.product.update({
      where: { id },
      data: {
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.sku === undefined ? {} : { sku: input.sku }),
        ...(input.barcode === undefined ? {} : { barcode: input.barcode }),
        ...(input.categoryId === undefined ? {} : { categoryId: input.categoryId }),
        ...(baseUnitId === existing.baseUnitId ? {} : { baseUnitId }),
        ...(input.purchasePrice === undefined ? {} : { purchasePrice: toDecimal(input.purchasePrice) }),
        ...(input.sellingPrice === undefined ? {} : { sellingPrice: toDecimal(input.sellingPrice) }),
        ...(input.wholesalePrice === undefined ? {} : { wholesalePrice: toOptionalDecimal(input.wholesalePrice) }),
        ...(input.minimumStock === undefined ? {} : { minimumStock: toDecimal(input.minimumStock) }),
        ...(input.description === undefined ? {} : { description: input.description }),
        ...(input.active === undefined ? {} : { active: input.active }),
        showOnline: input.showOnline,
        featured: input.featured,
      },
      select: productSelect,
    });
  });

  logger.info({ productId: row.id }, 'Product updated');
  return toView(row);
}

/** Puts products in the online shop or takes them out, and marks the featured ones. */
export async function setProductsOnline({ productIds, showOnline, featured }: SetProductsOnlineInput): Promise<{ changed: number }> {
  const { count } = await prisma.product.updateMany({
    where: productIds === 'all' ? { active: true } : { id: { in: productIds } },
    data: { showOnline, featured },
  });
  logger.info({ products: productIds === 'all' ? 'all' : count, showOnline, featured }, 'Online products changed');
  return { changed: count };
}

/**
 * Replaces the product image. The previous one is removed only after the new
 * address is committed, mirroring the business-logo flow, so a failed write can
 * never leave the record pointing at a picture that is gone.
 */
export async function updateProductImage(id: string, file: { buffer: Buffer; mimetype: string }): Promise<ProductView> {
  const existing = await prisma.product.findUnique({
    where: { id },
    select: { id: true, imagePath: true, imageKey: true },
  });
  if (!existing) throw notFound('That product was not found.');

  const stored = await storeFile({
    bucket: 'products',
    ownerId: id,
    buffer: file.buffer,
    mimeType: file.mimetype,
    maxBytes: IMAGE_MAX_BYTES,
    allowedTypes: IMAGE_TYPES,
  });

  try {
    // In R2 an object's name is its content, so two requests can meet at the same
    // object. The row is therefore changed only if it still says what it said when it
    // was read; otherwise someone else changed the picture meanwhile, and what they
    // saved must be neither undone nor deleted from under them. (Local files have
    // random names and have always been last-write-wins; that is left as it was.)
    const swapped = await prisma.product.updateMany({
      where: stored.objectKey ? { id, imagePath: existing.imagePath, imageKey: existing.imageKey } : { id },
      data: { imagePath: stored.url, imageKey: stored.objectKey },
    });

    if (swapped.count === 0) {
      const current = await prisma.product.findUnique({ where: { id }, select: { imageKey: true } });
      // The same picture, saved by a request that got there first: nothing to undo.
      if (stored.objectKey && current?.imageKey === stored.objectKey) {
        return toView(await prisma.product.findUniqueOrThrow({ where: { id }, select: productSelect }));
      }
      throw conflict("This product's picture was changed by someone else a moment ago. Reload and try again.");
    }

    const row = await prisma.product.findUniqueOrThrow({ where: { id }, select: productSelect });

    await releaseStored('products', id, { url: existing.imagePath, key: existing.imageKey }, stored.key);

    logger.info({ productId: id, bytes: stored.bytes }, 'Product image updated');
    return toView(row);
  } catch (error) {
    await discardUnlessInUse(id, stored);
    throw error;
  }
}

/**
 * Takes back the object this request stored — unless some product's row now names it.
 * Another request may have saved the very same picture and committed first; deleting
 * the object then would leave that row pointing at nothing. If it cannot be told
 * (the database is the thing that failed), the object is left: an orphan costs a few
 * kilobytes, a deleted picture costs a product its photo.
 */
async function discardUnlessInUse(id: string, stored: StoredFile): Promise<void> {
  if (stored.objectKey) {
    try {
      if ((await prisma.product.count({ where: { imageKey: stored.objectKey } })) > 0) return;
    } catch {
      return;
    }
  }
  await discardStored('products', id, stored);
}

export async function removeProductImage(id: string): Promise<ProductView> {
  const existing = await prisma.product.findUnique({
    where: { id },
    select: { id: true, imagePath: true, imageKey: true },
  });
  if (!existing) throw notFound('That product was not found.');

  const row = await prisma.product.update({
    where: { id },
    data: { imagePath: null, imageKey: null },
    select: productSelect,
  });

  await releaseStored('products', id, { url: existing.imagePath, key: existing.imageKey });

  return toView(row);
}
