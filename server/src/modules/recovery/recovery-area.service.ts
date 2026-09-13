import type { Prisma, RouteDay } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { duplicateField, notFound } from '../../utils/app-error.js';
import { activeFilter, searchFilter, skipFor } from '../../utils/query.js';
import { routeScopeFor } from '../roles/route-scope.js';
import type {
  CreateRecoveryAreaInput,
  ListRecoveryAreasQuery,
  UpdateRecoveryAreaInput,
} from './recovery-area.schema.js';

/**
 * Recovery area administration.
 *
 * Areas are referenced by customers, so they are deactivated rather than
 * deleted — the same rule every reference record in this system follows.
 * Deactivating stops new assignments and hides the area from the challan
 * picker while leaving the customers already on it exactly as they were.
 */

const areaSelect = {
  id: true,
  name: true,
  routeDay: true,
  notes: true,
  active: true,
  createdAt: true,
  updatedAt: true,
  bookers: { select: { user: { select: { id: true, name: true, active: true } } } },
  _count: { select: { customers: true } },
} satisfies Prisma.RecoveryAreaSelect;

type AreaRow = Prisma.RecoveryAreaGetPayload<{ select: typeof areaSelect }>;

export interface RecoveryAreaView {
  id: string;
  name: string;
  routeDay: RouteDay;
  notes: string | null;
  active: boolean;
  /** Customers assigned to this area — shown so an admin can judge impact. */
  customerCount: number;
  /**
   * Who works this round, active users only, by name. Empty when unassigned.
   *
   * Carried on the area so a screen can offer "this booker's rounds" without
   * reading the users list, which needs a permission most people who print a
   * challan do not hold.
   */
  bookers: { id: string; name: string }[];
  createdAt: Date;
  updatedAt: Date;
}

function toView(row: AreaRow): RecoveryAreaView {
  const { _count, bookers, ...rest } = row;
  return {
    ...rest,
    customerCount: _count.customers,
    bookers: bookers
      .filter((entry) => entry.user.active)
      .map((entry) => ({ id: entry.user.id, name: entry.user.name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/**
 * Rejects a name that already exists, ignoring case. The database's unique
 * constraint is case-sensitive, so "Iqbal Town" and "iqbal town" would both
 * pass it and leave a collector with two rounds for one place.
 */
async function assertNameAvailable(name: string, excludeId?: string): Promise<void> {
  const clash = await prisma.recoveryArea.findFirst({
    where: { name: { equals: name, mode: 'insensitive' }, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { id: true },
  });
  if (clash) throw duplicateField('name', 'An area with this name already exists.');
}

/** See `route-scope.ts`: a booker who works rounds is confined to their own. */
export type Actor = { id: string; permissions: string[] };

export async function listRecoveryAreas(
  query: ListRecoveryAreasQuery,
  actor: Actor,
): Promise<{ rows: RecoveryAreaView[]; total: number }> {
  // Scoped so a booker's pickers — the challan's area chooser, the area field on
  // a customer — only offer rounds they can actually act on. Offering the rest
  // would be offering choices the API then refuses.
  const scope = await routeScopeFor(actor);

  const where: Prisma.RecoveryAreaWhereInput = {
    ...searchFilter(query.search, ['name']),
    ...activeFilter(query.status),
    ...(query.routeDay === 'all' ? {} : { routeDay: query.routeDay }),
    ...(scope ? { id: { in: scope } } : {}),
  };

  const [rows, total] = await prisma.$transaction([
    prisma.recoveryArea.findMany({
      where,
      select: areaSelect,
      orderBy: [{ active: 'desc' }, { name: 'asc' }],
      skip: skipFor(query),
      take: query.pageSize,
    }),
    prisma.recoveryArea.count({ where }),
  ]);

  return { rows: rows.map(toView), total };
}

export async function getRecoveryArea(id: string, actor: Actor): Promise<RecoveryAreaView> {
  const scope = await routeScopeFor(actor);
  if (scope && !scope.includes(id)) throw notFound('That area was not found.');

  const row = await prisma.recoveryArea.findUnique({ where: { id }, select: areaSelect });
  if (!row) throw notFound('That area was not found.');
  return toView(row);
}

export async function createRecoveryArea(input: CreateRecoveryAreaInput): Promise<RecoveryAreaView> {
  await assertNameAvailable(input.name);

  const row = await prisma.recoveryArea.create({
    data: {
      name: input.name,
      routeDay: input.routeDay,
      notes: input.notes ?? null,
      active: input.active,
    },
    select: areaSelect,
  });

  logger.info({ areaId: row.id, routeDay: row.routeDay }, 'Recovery area created');
  return toView(row);
}

export async function updateRecoveryArea(id: string, input: UpdateRecoveryAreaInput): Promise<RecoveryAreaView> {
  const existing = await prisma.recoveryArea.findUnique({ where: { id }, select: { id: true } });
  if (!existing) throw notFound('That area was not found.');

  if (input.name) await assertNameAvailable(input.name, id);

  const row = await prisma.recoveryArea.update({
    where: { id },
    data: {
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(input.routeDay === undefined ? {} : { routeDay: input.routeDay }),
      ...(input.notes === undefined ? {} : { notes: input.notes }),
      ...(input.active === undefined ? {} : { active: input.active }),
    },
    select: areaSelect,
  });

  logger.info({ areaId: row.id }, 'Recovery area updated');
  return toView(row);
}
