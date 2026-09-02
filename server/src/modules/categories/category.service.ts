import type { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { duplicateField, notFound } from '../../utils/app-error.js';
import { activeFilter, searchFilter, skipFor } from '../../utils/query.js';
import type { ListQuery } from '../../utils/query.js';
import type { CreateCategoryInput, UpdateCategoryInput } from './category.schema.js';

/**
 * Product categories.
 *
 * Deactivated rather than deleted so historical products keep a meaningful
 * classification.
 */

const categorySelect = {
  id: true,
  name: true,
  description: true,
  active: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { products: true } },
} satisfies Prisma.CategorySelect;

type CategoryRow = Prisma.CategoryGetPayload<{ select: typeof categorySelect }>;

export interface CategoryView {
  id: string;
  name: string;
  description: string | null;
  active: boolean;
  productCount: number;
  createdAt: Date;
  updatedAt: Date;
}

function toView(row: CategoryRow): CategoryView {
  const { _count, ...rest } = row;
  return { ...rest, productCount: _count.products };
}

/** Case-insensitive duplicate check; the unique constraint is the backstop. */
async function assertNameAvailable(name: string, excludeId?: string): Promise<void> {
  const clash = await prisma.category.findFirst({
    where: { name: { equals: name, mode: 'insensitive' }, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { id: true },
  });
  if (clash) throw duplicateField('name', 'A category with this name already exists.');
}

export async function listCategories(query: ListQuery): Promise<{ rows: CategoryView[]; total: number }> {
  const where: Prisma.CategoryWhereInput = {
    ...searchFilter(query.search, ['name', 'description']),
    ...activeFilter(query.status),
  };

  const [rows, total] = await prisma.$transaction([
    prisma.category.findMany({
      where,
      select: categorySelect,
      orderBy: [{ active: 'desc' }, { name: 'asc' }],
      skip: skipFor(query),
      take: query.pageSize,
    }),
    prisma.category.count({ where }),
  ]);

  return { rows: rows.map(toView), total };
}

export async function getCategory(id: string): Promise<CategoryView> {
  const row = await prisma.category.findUnique({ where: { id }, select: categorySelect });
  if (!row) throw notFound('That category was not found.');
  return toView(row);
}

export async function createCategory(input: CreateCategoryInput): Promise<CategoryView> {
  await assertNameAvailable(input.name);

  const row = await prisma.category.create({
    data: { name: input.name, description: input.description ?? null, active: input.active },
    select: categorySelect,
  });

  logger.info({ categoryId: row.id }, 'Category created');
  return toView(row);
}

export async function updateCategory(id: string, input: UpdateCategoryInput): Promise<CategoryView> {
  const existing = await prisma.category.findUnique({ where: { id }, select: { id: true } });
  if (!existing) throw notFound('That category was not found.');

  if (input.name) await assertNameAvailable(input.name, id);

  const row = await prisma.category.update({
    where: { id },
    data: {
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(input.description === undefined ? {} : { description: input.description }),
      ...(input.active === undefined ? {} : { active: input.active }),
    },
    select: categorySelect,
  });

  logger.info({ categoryId: row.id }, 'Category updated');
  return toView(row);
}
