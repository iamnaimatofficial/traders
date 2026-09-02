import type { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { duplicateField, notFound, unprocessable } from '../../utils/app-error.js';
import { activeFilter, searchFilter, skipFor } from '../../utils/query.js';
import { decimalToString, optionalDecimalToString, toDecimal, toOptionalDecimal } from '../../utils/numeric.js';
import { IMAGE_TYPES, deleteFile, keyFromUrl, storeFile } from '../storage/storage.service.js';
import type { CreateProductInput, ListProductsQuery, UpdateProductInput } from './product.schema.js';

/**
 * Product catalogue.
 *
 * `currentStock` is returned but never written here. It is a cached projection
 * of `StockTransaction` history, owned by the stock service from Phase 3
 * onwards; a product created in this module always starts at zero and gains
 * stock only through a recorded movement.
 */

const IMAGE_MAX_BYTES = 3 * 1024 * 1024;

const productSelect = {
  id: true,
  name: true,
  sku: true,
  barcode: true,
  categoryId: true,
  unit: true,
  purchasePrice: true,
  sellingPrice: true,
  wholesalePrice: true,
  currentStock: true,
  minimumStock: true,
  imagePath: true,
  description: true,
  active: true,
  createdAt: true,
  updatedAt: true,
  category: { select: { id: true, name: true, active: true } },
} satisfies Prisma.ProductSelect;

type ProductRow = Prisma.ProductGetPayload<{ select: typeof productSelect }>;

export interface ProductView {
  id: string;
  name: string;
  sku: string;
  barcode: string | null;
  categoryId: string;
  category: { id: string; name: string; active: boolean };
  unit: string;
  purchasePrice: string;
  sellingPrice: string;
  wholesalePrice: string | null;
  /** Read-only here — maintained by the stock service. */
  currentStock: string;
  minimumStock: string;
  imagePath: string | null;
  description: string | null;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

function toView(row: ProductRow): ProductView {
  return {
    ...row,
    purchasePrice: decimalToString(row.purchasePrice),
    sellingPrice: decimalToString(row.sellingPrice),
    wholesalePrice: optionalDecimalToString(row.wholesalePrice),
    currentStock: decimalToString(row.currentStock),
    minimumStock: decimalToString(row.minimumStock),
  };
}

/**
 * SKU and barcode are the catalogue's identifying codes, so a collision is
 * reported against the specific field rather than as a generic conflict — the
 * form can then highlight the input the user has to change.
 */
async function assertCodesAvailable(
  input: { sku?: string; barcode?: string | null },
  excludeId?: string,
): Promise<void> {
  const notSelf = excludeId ? { id: { not: excludeId } } : {};

  if (input.sku) {
    const clash = await prisma.product.findFirst({ where: { sku: input.sku, ...notSelf }, select: { id: true } });
    if (clash) {
      throw duplicateField('sku', 'A product with this SKU already exists.');
    }
  }

  if (input.barcode) {
    const clash = await prisma.product.findFirst({ where: { barcode: input.barcode, ...notSelf }, select: { id: true } });
    if (clash) {
      throw duplicateField('barcode', 'A product with this barcode already exists.');
    }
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

export async function listProducts(query: ListProductsQuery): Promise<{ rows: ProductView[]; total: number }> {
  const where: Prisma.ProductWhereInput = {
    ...searchFilter(query.search, ['name', 'sku', 'barcode']),
    ...activeFilter(query.status),
    ...(query.categoryId === 'all' ? {} : { categoryId: query.categoryId }),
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

export async function getProduct(id: string): Promise<ProductView> {
  const row = await prisma.product.findUnique({ where: { id }, select: productSelect });
  if (!row) throw notFound('That product was not found.');
  return toView(row);
}

export async function createProduct(input: CreateProductInput): Promise<ProductView> {
  await assertAssignableCategory(input.categoryId);
  await assertCodesAvailable({ sku: input.sku, barcode: input.barcode ?? null });

  const row = await prisma.product.create({
    data: {
      name: input.name,
      sku: input.sku,
      barcode: input.barcode ?? null,
      categoryId: input.categoryId,
      unit: input.unit,
      purchasePrice: toDecimal(input.purchasePrice),
      sellingPrice: toDecimal(input.sellingPrice),
      wholesalePrice: toOptionalDecimal(input.wholesalePrice),
      minimumStock: toDecimal(input.minimumStock),
      description: input.description ?? null,
      active: input.active,
      // currentStock is deliberately omitted: it defaults to 0 and only the
      // stock service may change it.
    },
    select: productSelect,
  });

  logger.info({ productId: row.id, sku: row.sku }, 'Product created');
  return toView(row);
}

export async function updateProduct(id: string, input: UpdateProductInput): Promise<ProductView> {
  const existing = await prisma.product.findUnique({
    where: { id },
    select: { id: true, categoryId: true, sku: true, barcode: true },
  });
  if (!existing) throw notFound('That product was not found.');

  if (input.categoryId && input.categoryId !== existing.categoryId) {
    await assertAssignableCategory(input.categoryId);
  }

  await assertCodesAvailable(
    {
      ...(input.sku && input.sku !== existing.sku ? { sku: input.sku } : {}),
      ...(input.barcode !== undefined && input.barcode !== existing.barcode ? { barcode: input.barcode } : {}),
    },
    id,
  );

  const row = await prisma.product.update({
    where: { id },
    data: {
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(input.sku === undefined ? {} : { sku: input.sku }),
      ...(input.barcode === undefined ? {} : { barcode: input.barcode }),
      ...(input.categoryId === undefined ? {} : { categoryId: input.categoryId }),
      ...(input.unit === undefined ? {} : { unit: input.unit }),
      ...(input.purchasePrice === undefined ? {} : { purchasePrice: toDecimal(input.purchasePrice) }),
      ...(input.sellingPrice === undefined ? {} : { sellingPrice: toDecimal(input.sellingPrice) }),
      ...(input.wholesalePrice === undefined ? {} : { wholesalePrice: toOptionalDecimal(input.wholesalePrice) }),
      ...(input.minimumStock === undefined ? {} : { minimumStock: toDecimal(input.minimumStock) }),
      ...(input.description === undefined ? {} : { description: input.description }),
      ...(input.active === undefined ? {} : { active: input.active }),
    },
    select: productSelect,
  });

  logger.info({ productId: row.id }, 'Product updated');
  return toView(row);
}

/**
 * Replaces the product image. The previous file is removed only after the new
 * path is committed, mirroring the business-logo flow, so a failed write can
 * never leave the record pointing at a file that is gone.
 */
export async function updateProductImage(id: string, file: { buffer: Buffer; mimetype: string }): Promise<ProductView> {
  const existing = await prisma.product.findUnique({ where: { id }, select: { id: true, imagePath: true } });
  if (!existing) throw notFound('That product was not found.');

  const stored = await storeFile({
    bucket: 'products',
    buffer: file.buffer,
    mimeType: file.mimetype,
    maxBytes: IMAGE_MAX_BYTES,
    allowedTypes: IMAGE_TYPES,
  });

  try {
    const row = await prisma.product.update({
      where: { id },
      data: { imagePath: stored.url },
      select: productSelect,
    });

    const previousKey = keyFromUrl('products', existing.imagePath);
    if (previousKey && previousKey !== stored.key) await deleteFile('products', previousKey);

    logger.info({ productId: id, bytes: stored.bytes }, 'Product image updated');
    return toView(row);
  } catch (error) {
    await deleteFile('products', stored.key);
    throw error;
  }
}

export async function removeProductImage(id: string): Promise<ProductView> {
  const existing = await prisma.product.findUnique({ where: { id }, select: { id: true, imagePath: true } });
  if (!existing) throw notFound('That product was not found.');

  const row = await prisma.product.update({ where: { id }, data: { imagePath: null }, select: productSelect });

  const key = keyFromUrl('products', existing.imagePath);
  if (key) await deleteFile('products', key);

  return toView(row);
}
