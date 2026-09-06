import type { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { duplicateField, notFound, unprocessable } from '../../utils/app-error.js';
import { activeFilter, searchFilter, skipFor } from '../../utils/query.js';
import { ADMINISTRATOR_SLUG, PERMISSION_CATALOGUE, PERMISSIONS, SYSTEM_ROLES } from './permissions.js';
import type { PermissionGroup } from './permissions.js';
import type { CreateRoleInput, ListRolesQuery, UpdateRoleInput } from './role.schema.js';

/**
 * Role administration.
 *
 * Roles are configurable data. Two things are not, and both exist to stop an
 * administrator locking everybody out of their own system:
 *
 *  - a system role cannot be deleted or deactivated;
 *  - the Administrator role always holds every permission, and its grants are
 *    not editable. It is the way back in when a custom role turns out to be
 *    wrong, so it cannot be the thing that goes wrong.
 *
 * Beyond that a business may rename anything, retire its own roles, and decide
 * for itself what Staff or an Order Booker may do.
 */

type Client = Prisma.TransactionClient | typeof prisma;

const roleSelect = {
  id: true,
  slug: true,
  name: true,
  description: true,
  system: true,
  active: true,
  createdAt: true,
  updatedAt: true,
  permissions: { select: { permission: true } },
  _count: { select: { users: true } },
} satisfies Prisma.RoleSelect;

type RoleRow = Prisma.RoleGetPayload<{ select: typeof roleSelect }>;

export interface RoleView {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  /** Seeded at first-run setup; cannot be deleted or deactivated. */
  system: boolean;
  active: boolean;
  permissions: string[];
  /** How many users hold this role — shown so an admin can judge impact. */
  userCount: number;
  /** True for Administrator, whose grants are fixed at everything. */
  permissionsLocked: boolean;
  createdAt: Date;
  updatedAt: Date;
}

function toView(row: RoleRow): RoleView {
  const { _count, permissions, ...rest } = row;
  return {
    ...rest,
    permissions: permissions.map((entry) => entry.permission).sort(),
    userCount: _count.users,
    permissionsLocked: row.slug === ADMINISTRATOR_SLUG,
  };
}

/**
 * Rejects a name that already exists, ignoring case. The database's unique
 * constraint is case-sensitive, so "Cashier" and "cashier" would both pass it.
 */
async function assertNameAvailable(name: string, excludeId?: string): Promise<void> {
  const clash = await prisma.role.findFirst({
    where: { name: { equals: name, mode: 'insensitive' }, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { id: true },
  });
  if (clash) throw duplicateField('name', 'A role with this name already exists.');
}

/** A URL- and log-safe key derived from the name, unique across roles. */
async function uniqueSlug(name: string): Promise<string> {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'role';

  for (let attempt = 0; ; attempt += 1) {
    const slug = attempt === 0 ? base : `${base}-${attempt + 1}`;
    const taken = await prisma.role.findUnique({ where: { slug }, select: { id: true } });
    if (!taken) return slug;
    // A shop will never have a hundred roles called the same thing; the bound
    // is only here so a bug cannot spin forever.
    if (attempt > 100) throw unprocessable('Could not derive a unique key for that role name.');
  }
}

/** Creates any system role that does not yet exist, with its seed grants. Idempotent. */
export async function ensureSystemRoles(client: Client = prisma): Promise<number> {
  let created = 0;

  for (const seed of SYSTEM_ROLES) {
    const existing = await client.role.findUnique({ where: { slug: seed.slug }, select: { id: true } });
    if (existing) continue;

    await client.role.create({
      data: {
        slug: seed.slug,
        name: seed.name,
        description: seed.description,
        system: true,
        permissions: { create: seed.permissions.map((permission) => ({ permission })) },
      },
    });
    created += 1;
  }

  return created;
}

/** The Administrator role, which first-run setup assigns to the first user. */
export async function administratorRoleId(client: Client = prisma): Promise<string> {
  const role = await client.role.findUnique({ where: { slug: ADMINISTRATOR_SLUG }, select: { id: true } });
  if (!role) {
    throw unprocessable('The Administrator role is missing. Re-run setup or the database seed.');
  }
  return role.id;
}

export async function listRoles(query: ListRolesQuery): Promise<{ rows: RoleView[]; total: number }> {
  const where: Prisma.RoleWhereInput = {
    ...searchFilter(query.search, ['name', 'description']),
    ...activeFilter(query.status),
  };

  const [rows, total] = await prisma.$transaction([
    prisma.role.findMany({
      where,
      select: roleSelect,
      orderBy: [{ active: 'desc' }, { name: 'asc' }],
      skip: skipFor(query),
      take: query.pageSize,
    }),
    prisma.role.count({ where }),
  ]);

  return { rows: rows.map(toView), total };
}

export async function getRole(id: string): Promise<RoleView> {
  const row = await prisma.role.findUnique({ where: { id }, select: roleSelect });
  if (!row) throw notFound('That role was not found.');
  return toView(row);
}

export async function createRole(input: CreateRoleInput): Promise<RoleView> {
  await assertNameAvailable(input.name);
  const slug = await uniqueSlug(input.name);

  const row = await prisma.role.create({
    data: {
      slug,
      name: input.name,
      description: input.description ?? null,
      system: false,
      active: input.active,
      permissions: { create: input.permissions.map((permission) => ({ permission })) },
    },
    select: roleSelect,
  });

  logger.info({ roleId: row.id, slug, permissions: input.permissions.length }, 'Role created');
  return toView(row);
}

export async function updateRole(id: string, input: UpdateRoleInput): Promise<RoleView> {
  const existing = await prisma.role.findUnique({
    where: { id },
    select: { id: true, slug: true, system: true, name: true },
  });
  if (!existing) throw notFound('That role was not found.');

  const isAdministrator = existing.slug === ADMINISTRATOR_SLUG;

  if (isAdministrator && input.permissions !== undefined) {
    throw unprocessable(
      'The Administrator role always holds every permission. Create a role of your own to grant a narrower set.',
      { fieldErrors: { permissions: ['This role’s permissions cannot be changed.'] } },
    );
  }
  if (existing.system && input.active === false) {
    throw unprocessable('A built-in role cannot be deactivated.', {
      fieldErrors: { active: ['This role is built in.'] },
    });
  }

  if (input.name) await assertNameAvailable(input.name, id);

  // Taking the last user-managing role out of service would leave nobody able
  // to put it back. Checked against users, not roles: a role nobody holds is
  // harmless however it is configured.
  if (input.active === false || input.permissions !== undefined) {
    await assertSomeoneCanStillManageUsers(id, input);
  }

  const row = await prisma.$transaction(async (tx) => {
    if (input.permissions !== undefined) {
      // The submitted list is the whole set: what is left out is revoked.
      await tx.rolePermission.deleteMany({ where: { roleId: id, permission: { notIn: input.permissions } } });
      await tx.rolePermission.createMany({
        data: input.permissions.map((permission) => ({ roleId: id, permission })),
        skipDuplicates: true,
      });
    }

    const updated = await tx.role.update({
      where: { id },
      data: {
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.description === undefined ? {} : { description: input.description }),
        ...(input.active === undefined ? {} : { active: input.active }),
      },
      select: roleSelect,
    });

    // Access changed under everyone holding this role, so their sessions are
    // rebuilt on the next request. `authenticate` re-reads permissions every
    // time, so nothing stale can be acted on — this only makes the change
    // explicit in the audit trail rather than silent.
    if (input.permissions !== undefined || input.active === false) {
      await tx.user.updateMany({ where: { roleId: id }, data: { tokenVersion: { increment: 1 } } });
    }

    return updated;
  });

  logger.info({ roleId: row.id, permissions: input.permissions?.length }, 'Role updated');
  return toView(row);
}

/**
 * Guards the one invariant that cannot be recovered from: at least one active
 * user must be able to manage users, or nobody can ever grant the permission
 * back.
 */
async function assertSomeoneCanStillManageUsers(roleId: string, input: UpdateRoleInput): Promise<void> {
  const wouldKeepUserManagement =
    input.active !== false && (input.permissions?.includes(PERMISSIONS.USERS_MANAGE) ?? true);
  if (wouldKeepUserManagement) return;

  const otherManagers = await prisma.user.count({
    where: {
      active: true,
      roleId: { not: roleId },
      role: { active: true, permissions: { some: { permission: PERMISSIONS.USERS_MANAGE } } },
    },
  });

  if (otherManagers === 0) {
    throw unprocessable(
      'At least one active user must be able to manage users. Grant this permission to another role first.',
      { fieldErrors: { permissions: ['Someone must keep the ability to manage users.'] } },
    );
  }
}

/**
 * The catalogue, for the role editor.
 *
 * Served from the API rather than duplicated in the client so the two can never
 * disagree about what a permission is called or what it does.
 */
export function listPermissionCatalogue(): PermissionGroup[] {
  return PERMISSION_CATALOGUE;
}
