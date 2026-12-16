import type { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { duplicateField, notFound } from '../../utils/app-error.js';
import { activeFilter, searchFilter, skipFor } from '../../utils/query.js';
import type { ListQuery } from '../../utils/query.js';
import type { CreateUnitInput, UpdateUnitInput } from './unit.schema.js';

/**
 * Unit administration.
 *
 * Units are referenced by products (as the base unit and as selling units) and
 * are copied by name onto invoice lines, so they are deactivated rather than
 * deleted. Deactivating keeps existing products intact while preventing new
 * assignments.
 */

type Client = Prisma.TransactionClient | typeof prisma;

/**
 * The starting set, created at first-run setup and by the seed. Short forms,
 * because the unit prints in a narrow column on the invoice.
 */
export const DEFAULT_UNIT_NAMES = [
  'pcs',
  'pkt',
  'box',
  'bundle',
  'ctn',
  'dozen',
  'kg',
  'g',
  'ltr',
  'btl',
  'bag',
] as const;

const unitSelect = {
  id: true,
  name: true,
  active: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { baseOfProducts: true, productUnits: true } },
} satisfies Prisma.UnitSelect;

type UnitRow = Prisma.UnitGetPayload<{ select: typeof unitSelect }>;

export interface UnitView {
  id: string;
  name: string;
  active: boolean;
  /** Products that use this unit, as base or selling unit — shown so an admin can judge impact. */
  productCount: number;
  createdAt: Date;
  updatedAt: Date;
}

function toView(row: UnitRow): UnitView {
  const { _count, ...rest } = row;
  return { ...rest, productCount: _count.baseOfProducts + _count.productUnits };
}

/**
 * What a new product is counted in when nobody says: the first of these that is
 * switched on. Two of them, because a business that has merged "pcs" into "pkt"
 * (`npm run units:migrate`) has "pcs" off.
 */
const DEFAULT_BASE_UNIT_NAMES = ['pcs', 'pkt'];

export function preferredBaseUnit<T extends { name: string; active: boolean }>(units: readonly T[]): T | undefined {
  const usable = units.filter((unit) => unit.active).sort((a, b) => a.name.localeCompare(b.name));
  const preferred = DEFAULT_BASE_UNIT_NAMES.flatMap((name) => usable.filter((unit) => unit.name.toLowerCase() === name));
  return preferred[0] ?? usable[0];
}

/** Creates any of the standard units that do not yet exist. Idempotent. */
export async function ensureDefaultUnits(client: Client = prisma): Promise<number> {
  const { count } = await client.unit.createMany({
    data: DEFAULT_UNIT_NAMES.map((name) => ({ name })),
    skipDuplicates: true,
  });
  return count;
}

/** Looks a unit up by name, ignoring case — used to accept `unit: "ctn"` on a product. */
export async function findUnitByName(
  name: string,
  client: Client = prisma,
): Promise<{ id: string; name: string; active: boolean } | null> {
  return client.unit.findFirst({
    where: { name: { equals: name.trim(), mode: 'insensitive' } },
    select: { id: true, name: true, active: true },
  });
}

/**
 * Rejects a name that already exists, ignoring case. The database's unique
 * constraint is case-sensitive, so "Ctn" and "ctn" would both pass it.
 */
async function assertNameAvailable(name: string, excludeId?: string): Promise<void> {
  const clash = await prisma.unit.findFirst({
    where: { name: { equals: name, mode: 'insensitive' }, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { id: true },
  });
  if (clash) throw duplicateField('name', 'A unit with this name already exists.');
}

export async function listUnits(query: ListQuery): Promise<{ rows: UnitView[]; total: number }> {
  const where: Prisma.UnitWhereInput = {
    ...searchFilter(query.search, ['name']),
    ...activeFilter(query.status),
  };

  const [rows, total] = await prisma.$transaction([
    prisma.unit.findMany({
      where,
      select: unitSelect,
      orderBy: [{ active: 'desc' }, { name: 'asc' }],
      skip: skipFor(query),
      take: query.pageSize,
    }),
    prisma.unit.count({ where }),
  ]);

  return { rows: rows.map(toView), total };
}

export async function getUnit(id: string): Promise<UnitView> {
  const row = await prisma.unit.findUnique({ where: { id }, select: unitSelect });
  if (!row) throw notFound('That unit was not found.');
  return toView(row);
}

export async function createUnit(input: CreateUnitInput): Promise<UnitView> {
  await assertNameAvailable(input.name);

  const row = await prisma.unit.create({
    data: { name: input.name, active: input.active },
    select: unitSelect,
  });

  logger.info({ unitId: row.id }, 'Unit created');
  return toView(row);
}

export async function updateUnit(id: string, input: UpdateUnitInput): Promise<UnitView> {
  const existing = await prisma.unit.findUnique({ where: { id }, select: { id: true } });
  if (!existing) throw notFound('That unit was not found.');

  if (input.name) await assertNameAvailable(input.name, id);

  const row = await prisma.unit.update({
    where: { id },
    data: {
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(input.active === undefined ? {} : { active: input.active }),
    },
    select: unitSelect,
  });

  logger.info({ unitId: row.id }, 'Unit updated');
  return toView(row);
}
