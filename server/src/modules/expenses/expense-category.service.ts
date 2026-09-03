import type { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { duplicateField, notFound } from '../../utils/app-error.js';
import { activeFilter, searchFilter, skipFor } from '../../utils/query.js';
import type { ListQuery } from '../../utils/query.js';
import type { CreateExpenseCategoryInput, UpdateExpenseCategoryInput } from './expense.schema.js';

/**
 * Expense category administration.
 *
 * Reference data, managed exactly like product categories, customer types and
 * units: unique names checked case-insensitively, deactivation instead of
 * deletion, and a usage count so an administrator can see the impact before
 * retiring a heading. Recorded expenses keep pointing at a deactivated
 * category, so the monthly summary of an earlier period does not change.
 */

type Client = Prisma.TransactionClient | typeof prisma;

/** The starting headings, matching what the migration seeds. */
export const DEFAULT_EXPENSE_CATEGORIES = [
  'Shop rent',
  'Electricity',
  'Salaries',
  'Transport',
  'Repairs & maintenance',
  'Packing & stationery',
  'Phone & internet',
  'Refreshments',
  'Other',
] as const;

const categorySelect = {
  id: true,
  name: true,
  active: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { expenses: true } },
} satisfies Prisma.ExpenseCategorySelect;

type CategoryRow = Prisma.ExpenseCategoryGetPayload<{ select: typeof categorySelect }>;

export interface ExpenseCategoryView {
  id: string;
  name: string;
  active: boolean;
  /** How many expenses use this heading — shown so an admin can judge impact. */
  expenseCount: number;
  createdAt: Date;
  updatedAt: Date;
}

function toView(row: CategoryRow): ExpenseCategoryView {
  const { _count, ...rest } = row;
  return { ...rest, expenseCount: _count.expenses };
}

/** Creates any of the standard headings that do not yet exist. Idempotent. */
export async function ensureDefaultExpenseCategories(client: Client = prisma): Promise<number> {
  const { count } = await client.expenseCategory.createMany({
    data: DEFAULT_EXPENSE_CATEGORIES.map((name) => ({ name })),
    skipDuplicates: true,
  });
  return count;
}

async function assertNameAvailable(name: string, excludeId?: string): Promise<void> {
  const clash = await prisma.expenseCategory.findFirst({
    where: { name: { equals: name, mode: 'insensitive' }, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { id: true },
  });
  if (clash) throw duplicateField('name', 'An expense category with this name already exists.');
}

export async function listExpenseCategories(query: ListQuery): Promise<{ rows: ExpenseCategoryView[]; total: number }> {
  const where: Prisma.ExpenseCategoryWhereInput = {
    ...searchFilter(query.search, ['name']),
    ...activeFilter(query.status),
  };

  const [rows, total] = await prisma.$transaction([
    prisma.expenseCategory.findMany({
      where,
      select: categorySelect,
      orderBy: [{ active: 'desc' }, { name: 'asc' }],
      skip: skipFor(query),
      take: query.pageSize,
    }),
    prisma.expenseCategory.count({ where }),
  ]);

  return { rows: rows.map(toView), total };
}

export async function getExpenseCategory(id: string): Promise<ExpenseCategoryView> {
  const row = await prisma.expenseCategory.findUnique({ where: { id }, select: categorySelect });
  if (!row) throw notFound('That expense category was not found.');
  return toView(row);
}

export async function createExpenseCategory(input: CreateExpenseCategoryInput): Promise<ExpenseCategoryView> {
  await assertNameAvailable(input.name);

  const row = await prisma.expenseCategory.create({
    data: { name: input.name, active: input.active },
    select: categorySelect,
  });

  logger.info({ expenseCategoryId: row.id }, 'Expense category created');
  return toView(row);
}

export async function updateExpenseCategory(
  id: string,
  input: UpdateExpenseCategoryInput,
): Promise<ExpenseCategoryView> {
  const existing = await prisma.expenseCategory.findUnique({ where: { id }, select: { id: true } });
  if (!existing) throw notFound('That expense category was not found.');

  if (input.name) await assertNameAvailable(input.name, id);

  const row = await prisma.expenseCategory.update({
    where: { id },
    data: {
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(input.active === undefined ? {} : { active: input.active }),
    },
    select: categorySelect,
  });

  logger.info({ expenseCategoryId: row.id }, 'Expense category updated');
  return toView(row);
}
