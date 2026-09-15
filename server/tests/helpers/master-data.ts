import { prisma } from '../../src/config/prisma.js';

/**
 * Arrangement helpers for master-data integration tests.
 *
 * These write directly through Prisma rather than the API, so a test can set up
 * the preconditions it needs without depending on the endpoint it is about to
 * exercise.
 */

/**
 * A unique customer code for a fixture.
 *
 * `Customer.code` is unique and has no database default: the application
 * issues it from a counter on Business inside the create transaction, so a
 * fixture writing straight through Prisma has to bring its own. Random rather
 * than sequential because fixtures in one file are not created in a
 * predictable order and a collision would fail the test for the wrong reason.
 */
export function customerCodeFixture(): string {
  return `C-${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
}
export async function createCustomerTypeRecord(
  overrides: Partial<{ name: string; active: boolean }> = {},
): Promise<{ id: string; name: string }> {
  return prisma.customerType.create({
    data: {
      name: overrides.name ?? `Type ${Math.random().toString(36).slice(2, 8)}`,
      active: overrides.active ?? true,
    },
    select: { id: true, name: true },
  });
}

export async function createCategoryRecord(
  overrides: Partial<{ name: string; active: boolean }> = {},
): Promise<{ id: string; name: string }> {
  return prisma.category.create({
    data: {
      name: overrides.name ?? `Category ${Math.random().toString(36).slice(2, 8)}`,
      active: overrides.active ?? true,
    },
    select: { id: true, name: true },
  });
}

/** A unit by name, created on first use so fixtures can refer to `'bag'` freely. */
export async function ensureUnitRecord(name: string, active = true): Promise<{ id: string; name: string }> {
  return prisma.unit.upsert({
    where: { name },
    create: { name, active },
    update: {},
    select: { id: true, name: true },
  });
}

export async function createUnitRecord(
  overrides: Partial<{ name: string; active: boolean }> = {},
): Promise<{ id: string; name: string }> {
  return prisma.unit.create({
    data: {
      name: overrides.name ?? `unit-${Math.random().toString(36).slice(2, 6)}`,
      active: overrides.active ?? true,
    },
    select: { id: true, name: true },
  });
}

export async function createProductRecord(
  categoryId: string,
  overrides: Partial<{
    name: string;
    sku: string;
    barcode: string;
    /** Base unit by name; created if it does not exist. Defaults to `pcs`. */
    unit: string;
    active: boolean;
    currentStock: string;
    purchasePrice: string;
    sellingPrice: string;
    minimumStock: string;
  }> = {},
): Promise<{ id: string; sku: string; baseUnitId: string }> {
  const baseUnit = await ensureUnitRecord(overrides.unit ?? 'pcs');

  return prisma.product.create({
    data: {
      name: overrides.name ?? `Product ${Math.random().toString(36).slice(2, 8)}`,
      sku: overrides.sku ?? `SKU-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
      ...(overrides.barcode ? { barcode: overrides.barcode } : {}),
      categoryId,
      baseUnitId: baseUnit.id,
      purchasePrice: overrides.purchasePrice ?? '100',
      sellingPrice: overrides.sellingPrice ?? '150',
      active: overrides.active ?? true,
      ...(overrides.currentStock ? { currentStock: overrides.currentStock } : {}),
      ...(overrides.minimumStock ? { minimumStock: overrides.minimumStock } : {}),
    },
    select: { id: true, sku: true, baseUnitId: true },
  });
}

/** An additional selling unit — a carton of 24, a bundle of 12 — on an existing product. */
export async function createProductUnitRecord(
  productId: string,
  unitName: string,
  overrides: Partial<{ conversion: string; sellingPrice: string; wholesalePrice: string; barcode: string }> = {},
): Promise<{ id: string; unitId: string }> {
  const unit = await ensureUnitRecord(unitName);
  return prisma.productUnit.create({
    data: {
      productId,
      unitId: unit.id,
      conversion: overrides.conversion ?? '12',
      sellingPrice: overrides.sellingPrice ?? '1500',
      ...(overrides.wholesalePrice ? { wholesalePrice: overrides.wholesalePrice } : {}),
      ...(overrides.barcode ? { barcode: overrides.barcode } : {}),
    },
    select: { id: true, unitId: true },
  });
}
