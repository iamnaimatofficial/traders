import type { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { duplicateField, notFound, unprocessable } from '../../utils/app-error.js';
import { activeFilter, searchFilter, skipFor } from '../../utils/query.js';
import type { ListQuery } from '../../utils/query.js';
import type { CreateCustomerTypeInput, UpdateCustomerTypeInput } from './customer-type.schema.js';

/**
 * Customer type administration.
 *
 * Types are referenced by customers and by the business default, so they are
 * deactivated rather than deleted. Deactivating keeps existing customers intact
 * while preventing new assignments.
 */

const customerTypeSelect = {
  id: true,
  name: true,
  active: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { customers: true } },
} satisfies Prisma.CustomerTypeSelect;

type CustomerTypeRow = Prisma.CustomerTypeGetPayload<{ select: typeof customerTypeSelect }>;

export interface CustomerTypeView {
  id: string;
  name: string;
  active: boolean;
  /** How many customers use this type — shown so an admin can judge impact. */
  customerCount: number;
  createdAt: Date;
  updatedAt: Date;
}

function toView(row: CustomerTypeRow): CustomerTypeView {
  const { _count, ...rest } = row;
  return { ...rest, customerCount: _count.customers };
}

/**
 * Rejects a name that already exists, ignoring case.
 *
 * The database's unique constraint is case-sensitive, so "Retail" and "retail"
 * would both be accepted by it. This check is what actually prevents confusing
 * near-duplicate master data; the constraint remains as the backstop.
 */
async function assertNameAvailable(name: string, excludeId?: string): Promise<void> {
  const clash = await prisma.customerType.findFirst({
    where: { name: { equals: name, mode: 'insensitive' }, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { id: true },
  });
  if (clash) {
    throw duplicateField('name', 'A customer type with this name already exists.');
  }
}

export async function listCustomerTypes(query: ListQuery): Promise<{ rows: CustomerTypeView[]; total: number }> {
  const where: Prisma.CustomerTypeWhereInput = {
    ...searchFilter(query.search, ['name']),
    ...activeFilter(query.status),
  };

  const [rows, total] = await prisma.$transaction([
    prisma.customerType.findMany({
      where,
      select: customerTypeSelect,
      orderBy: [{ active: 'desc' }, { name: 'asc' }],
      skip: skipFor(query),
      take: query.pageSize,
    }),
    prisma.customerType.count({ where }),
  ]);

  return { rows: rows.map(toView), total };
}

export async function getCustomerType(id: string): Promise<CustomerTypeView> {
  const row = await prisma.customerType.findUnique({ where: { id }, select: customerTypeSelect });
  if (!row) throw notFound('That customer type was not found.');
  return toView(row);
}

export async function createCustomerType(input: CreateCustomerTypeInput): Promise<CustomerTypeView> {
  await assertNameAvailable(input.name);

  const row = await prisma.customerType.create({
    data: { name: input.name, active: input.active },
    select: customerTypeSelect,
  });

  logger.info({ customerTypeId: row.id }, 'Customer type created');
  return toView(row);
}

export async function updateCustomerType(id: string, input: UpdateCustomerTypeInput): Promise<CustomerTypeView> {
  const existing = await prisma.customerType.findUnique({ where: { id }, select: { id: true, active: true } });
  if (!existing) throw notFound('That customer type was not found.');

  if (input.name) await assertNameAvailable(input.name, id);

  if (input.active === false) {
    // Leaving the business default pointing at a deactivated type would break
    // customer creation later, so the default has to be moved first. Clearing it
    // automatically would silently change configuration an admin did not ask to
    // change.
    const business = await prisma.business.findFirst({ select: { defaultCustomerTypeId: true } });
    if (business?.defaultCustomerTypeId === id) {
      throw unprocessable(
        'This customer type is the business default. Choose a different default in Business settings before deactivating it.',
      );
    }
  }

  const row = await prisma.customerType.update({
    where: { id },
    data: {
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(input.active === undefined ? {} : { active: input.active }),
    },
    select: customerTypeSelect,
  });

  logger.info({ customerTypeId: row.id }, 'Customer type updated');
  return toView(row);
}
