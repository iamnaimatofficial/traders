import { prisma } from '../../src/config/prisma.js';

/**
 * Arrangement helpers for master-data integration tests.
 *
 * These write directly through Prisma rather than the API, so a test can set up
 * the preconditions it needs without depending on the endpoint it is about to
 * exercise.
 */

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

export async function createProductRecord(
  categoryId: string,
  overrides: Partial<{
    name: string;
    sku: string;
    active: boolean;
    currentStock: string;
    purchasePrice: string;
    sellingPrice: string;
    minimumStock: string;
  }> = {},
): Promise<{ id: string; sku: string }> {
  return prisma.product.create({
    data: {
      name: overrides.name ?? `Product ${Math.random().toString(36).slice(2, 8)}`,
      sku: overrides.sku ?? `SKU-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
      categoryId,
      purchasePrice: overrides.purchasePrice ?? '100',
      sellingPrice: overrides.sellingPrice ?? '150',
      active: overrides.active ?? true,
      ...(overrides.currentStock ? { currentStock: overrides.currentStock } : {}),
      ...(overrides.minimumStock ? { minimumStock: overrides.minimumStock } : {}),
    },
    select: { id: true, sku: true },
  });
}
