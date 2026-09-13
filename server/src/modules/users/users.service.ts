import { SalaryType } from '@prisma/client';
import type { Prisma, RouteDay } from '@prisma/client';
import { decimalToString, isPositive } from '../../utils/numeric.js';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { duplicateField, notFound, unprocessable } from '../../utils/app-error.js';
import { hashPassword } from '../auth/auth.service.js';
import { PERMISSIONS } from '../roles/permissions.js';
import type { CreateUserInput, ListUsersQuery, UpdateUserInput } from './users.schema.js';

/**
 * User administration.
 *
 * Users are never deleted — they are deactivated. Historical invoices, stock
 * movements and ledger entries reference the user who created them, and that
 * audit trail has to stay intact.
 *
 * A user holds exactly one role, and the role decides what they may do. Route
 * assignment sits here too: it is a property of the person, not of the round,
 * and only means something for a role that can book orders.
 */

type Client = Prisma.TransactionClient | typeof prisma;

/** Columns exposed to the API. `passwordHash` and `tokenVersion` never leave the server. */
const userSelect = {
  id: true,
  name: true,
  phone: true,
  secondaryPhone: true,
  email: true,
  address: true,
  cnic: true,
  joiningDate: true,
  salaryType: true,
  salary: true,
  commissionRate: true,
  roleId: true,
  active: true,
  lastLoginAt: true,
  createdAt: true,
  updatedAt: true,
  role: {
    select: {
      id: true,
      slug: true,
      name: true,
      active: true,
      permissions: { select: { permission: true } },
    },
  },
  routes: {
    select: { area: { select: { id: true, name: true, routeDay: true, active: true } } },
    orderBy: { area: { name: 'asc' } },
  },
} satisfies Prisma.UserSelect;

type UserRow = Prisma.UserGetPayload<{ select: typeof userSelect }>;

export interface UserView {
  id: string;
  name: string;
  /** Normalised. One of the two identifiers this person can sign in with. */
  phone: string | null;
  /** Contact only — never an identifier, so it is deliberately not unique. */
  secondaryPhone: string | null;
  email: string | null;
  address: string | null;
  /** Canonical `#####-#######-#`. */
  cnic: string | null;
  /** A calendar date, not an instant: nobody joins at 14:32 UTC. */
  joiningDate: Date;
  salaryType: SalaryType;
  /** Decimal strings, like every other money figure the API returns. */
  salary: string;
  /** Percentage of sales, 0–100. */
  commissionRate: string;
  roleId: string;
  role: { id: string; slug: string; name: string; active: boolean };
  /**
   * True when this user's role can book orders. The user editor shows the route
   * section on this rather than on a role name, so a business that renames
   * "Order Booker" — or invents a second field role — still works.
   */
  canBookOrders: boolean;
  /** Area routes this user works. Empty unless they can book orders. */
  routes: { id: string; name: string; routeDay: RouteDay; active: boolean }[];
  active: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

function toView(row: UserRow): UserView {
  const permissions = row.role.permissions.map((entry) => entry.permission);
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    secondaryPhone: row.secondaryPhone,
    email: row.email,
    address: row.address,
    cnic: row.cnic,
    joiningDate: row.joiningDate,
    salaryType: row.salaryType,
    salary: decimalToString(row.salary),
    commissionRate: decimalToString(row.commissionRate),
    roleId: row.roleId,
    role: { id: row.role.id, slug: row.role.slug, name: row.role.name, active: row.role.active },
    canBookOrders: permissions.includes(PERMISSIONS.ORDERS_BOOK),
    routes: row.routes.map((entry) => entry.area),
    active: row.active,
    lastLoginAt: row.lastLoginAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export interface ListUsersResult {
  users: UserView[];
  total: number;
}

/** The role must exist and be active before anyone can be put into it. */
async function assertAssignableRole(client: Client, roleId: string): Promise<{ canBookOrders: boolean }> {
  const role = await client.role.findUnique({
    where: { id: roleId },
    select: { id: true, active: true, permissions: { select: { permission: true } } },
  });
  if (!role || !role.active) {
    throw unprocessable('The selected role is not available.', {
      fieldErrors: { roleId: ['Choose an active role.'] },
    });
  }
  return { canBookOrders: role.permissions.some((entry) => entry.permission === PERMISSIONS.ORDERS_BOOK) };
}

/**
 * Replaces a user's routes with exactly the set given.
 *
 * Two rules, both enforced here so they hold whichever entry point calls in:
 * only an order booker may hold routes, and a route must exist and be active to
 * be newly taken.
 *
 * There is deliberately no third rule about a round already having a booker.
 * Rounds are shared: a street divided between two bookers, each calling on
 * their own shops along it, is one area with both of them assigned. Refusing
 * the second assignment — which is what this did while the model claimed an
 * area had one owner — made a normal arrangement impossible to record.
 */
async function setRoutes(
  client: Client,
  userId: string,
  routeIds: string[],
  canBookOrders: boolean,
): Promise<void> {
  if (routeIds.length > 0 && !canBookOrders) {
    throw unprocessable('Only a user whose role can book orders may be given area routes.', {
      fieldErrors: { routeIds: ['This role cannot be assigned routes.'] },
    });
  }

  const existing = await client.userRoute.findMany({ where: { userId }, select: { areaId: true } });
  const held = new Set(existing.map((entry) => entry.areaId));
  const wanted = new Set(routeIds);

  const added = routeIds.filter((areaId) => !held.has(areaId));

  if (added.length > 0) {
    const areas = await client.recoveryArea.findMany({
      where: { id: { in: added } },
      select: { id: true, active: true },
    });
    const byId = new Map(areas.map((area) => [area.id, area]));

    for (const areaId of added) {
      const area = byId.get(areaId);
      if (!area || !area.active) {
        throw unprocessable('One of the selected areas is not available.', {
          fieldErrors: { routeIds: ['Choose active areas.'] },
        });
      }
    }
  }

  const removed = existing.filter((entry) => !wanted.has(entry.areaId)).map((entry) => entry.areaId);
  if (removed.length > 0) {
    await client.userRoute.deleteMany({ where: { userId, areaId: { in: removed } } });
  }
  if (added.length > 0) {
    await client.userRoute.createMany({
      data: added.map((areaId) => ({ userId, areaId })),
      skipDuplicates: true,
    });
  }
}

/**
 * Refuses an identifier that already belongs to somebody else.
 *
 * Checked before the write so the operator gets the error on the field they
 * typed it into, rather than a bare 409 from a unique index. The index is still
 * the real guarantee — two administrators adding the same number at the same
 * moment both pass this check and one of them loses at the constraint — but a
 * race is rare and a typo is not, and only one of the two is worth a good
 * message.
 *
 * `exclude` is the user being edited: their own number is not a collision.
 */
async function assertIdentifiersFree(
  client: Client,
  values: { phone?: string | null; email?: string | null; cnic?: string | null },
  exclude?: string,
): Promise<void> {
  const checks: { field: 'phone' | 'email' | 'cnic'; value: string; message: string }[] = [];
  if (values.phone) checks.push({ field: 'phone', value: values.phone, message: 'A user with this phone number already exists.' });
  if (values.email) checks.push({ field: 'email', value: values.email, message: 'A user with this email address already exists.' });
  if (values.cnic) checks.push({ field: 'cnic', value: values.cnic, message: 'A user with this CNIC already exists.' });

  for (const check of checks) {
    const clash = await client.user.findFirst({
      where: { [check.field]: check.value, ...(exclude ? { id: { not: exclude } } : {}) },
      select: { id: true },
    });
    if (clash) throw duplicateField(check.field, check.message);
  }
}

/**
 * The pay columns to write, with the irrelevant one forced to zero.
 *
 * Both are always stored, so a user switched from commission to a fixed salary
 * would otherwise keep their old percentage sitting in the row: invisible on a
 * form that no longer shows it, and waiting to be picked up by anything that
 * later calculates commission. Zeroing on write means the row can only ever
 * describe one pay arrangement — the one that was chosen.
 */
function payColumns(salaryType: SalaryType, salary: string, commissionRate: string) {
  return salaryType === SalaryType.FIXED
    ? { salaryType, salary, commissionRate: '0' }
    : { salaryType, salary: '0', commissionRate };
}

export async function listUsers(query: ListUsersQuery): Promise<ListUsersResult> {
  const where: Prisma.UserWhereInput = {
    ...(query.search
      ? {
          OR: [
            { name: { contains: query.search, mode: 'insensitive' } },
            { email: { contains: query.search, mode: 'insensitive' } },
          ],
        }
      : {}),
    ...(query.status === 'all' ? {} : { active: query.status === 'active' }),
    ...(query.roleId === 'all' ? {} : { roleId: query.roleId }),
  };

  const [users, total] = await prisma.$transaction([
    prisma.user.findMany({
      where,
      select: userSelect,
      orderBy: [{ active: 'desc' }, { name: 'asc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.user.count({ where }),
  ]);

  return { users: users.map(toView), total };
}

export async function getUser(id: string): Promise<UserView> {
  const user = await prisma.user.findUnique({ where: { id }, select: userSelect });
  if (!user) throw notFound('That user was not found.');
  return toView(user);
}

export async function createUser(input: CreateUserInput): Promise<UserView> {
  await assertIdentifiersFree(prisma, input);

  const passwordHash = await hashPassword(input.password);

  const user = await prisma.$transaction(async (tx) => {
    const { canBookOrders } = await assertAssignableRole(tx, input.roleId);

    const created = await tx.user.create({
      data: {
        name: input.name,
        phone: input.phone,
        secondaryPhone: input.secondaryPhone,
        email: input.email,
        address: input.address,
        cnic: input.cnic,
        joiningDate: input.joiningDate ?? new Date(),
        ...payColumns(input.salaryType, input.salary, input.commissionRate),
        roleId: input.roleId,
        active: input.active,
        passwordHash,
      },
      select: { id: true },
    });

    if (input.routeIds.length > 0) {
      await setRoutes(tx, created.id, input.routeIds, canBookOrders);
    }

    return tx.user.findUniqueOrThrow({ where: { id: created.id }, select: userSelect });
  });

  logger.info({ userId: user.id, roleId: user.roleId, routes: user.routes.length }, 'User created');
  return toView(user);
}

/**
 * Applies an update on behalf of `actingUserId`.
 *
 * The invariants live here rather than in the controller because they must hold
 * no matter which entry point calls this:
 *  - a user cannot lock themselves out (self-deactivate, or move themselves to
 *    a role that cannot manage users);
 *  - the last person able to manage users cannot lose that ability, or nobody
 *    could ever grant it back.
 */
export async function updateUser(id: string, input: UpdateUserInput, actingUserId: string): Promise<UserView> {
  const target = await prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      roleId: true,
      active: true,
      phone: true,
      email: true,
      salaryType: true,
      salary: true,
      commissionRate: true,
      role: { select: { permissions: { select: { permission: true } } } },
    },
  });
  if (!target) throw notFound('That user was not found.');

  const targetManagesUsers = target.role.permissions.some(
    (entry) => entry.permission === PERMISSIONS.USERS_MANAGE,
  );
  const isSelf = target.id === actingUserId;

  if (isSelf && input.active === false) {
    throw unprocessable('You cannot deactivate your own account.');
  }

  // Whether the new role still manages users decides both guards below, so it
  // is resolved once, before anything is written.
  let nextRoleManagesUsers = targetManagesUsers;
  let nextRoleBooksOrders: boolean | undefined;
  if (input.roleId !== undefined && input.roleId !== target.roleId) {
    const role = await prisma.role.findUnique({
      where: { id: input.roleId },
      select: { active: true, permissions: { select: { permission: true } } },
    });
    if (!role || !role.active) {
      throw unprocessable('The selected role is not available.', {
        fieldErrors: { roleId: ['Choose an active role.'] },
      });
    }
    const permissions = role.permissions.map((entry) => entry.permission);
    nextRoleManagesUsers = permissions.includes(PERMISSIONS.USERS_MANAGE);
    nextRoleBooksOrders = permissions.includes(PERMISSIONS.ORDERS_BOOK);

    if (isSelf && !nextRoleManagesUsers) {
      throw unprocessable('You cannot move yourself to a role that cannot manage users.', {
        fieldErrors: { roleId: ['This would remove your own access to user administration.'] },
      });
    }
  }

  const losesUserManagement =
    targetManagesUsers && (!nextRoleManagesUsers || input.active === false);

  if (losesUserManagement) {
    const otherManagers = await prisma.user.count({
      where: {
        active: true,
        id: { not: target.id },
        role: { active: true, permissions: { some: { permission: PERMISSIONS.USERS_MANAGE } } },
      },
    });
    if (otherManagers === 0) {
      throw unprocessable('At least one active user must be able to manage users.');
    }
  }

  await assertIdentifiersFree(prisma, input, id);

  // A user must keep a way in. `email: null` on somebody with no phone would
  // otherwise be accepted here and rejected by the CHECK constraint as an
  // opaque database error, when what the operator needs is the reason.
  const nextPhone = input.phone === undefined ? target.phone : input.phone;
  const nextEmail = input.email === undefined ? target.email : input.email;
  if (!nextPhone && !nextEmail) {
    throw unprocessable('A user needs a phone number or an email address to sign in with.', {
      fieldErrors: { phone: ['Enter a phone number, or keep the email address.'] },
    });
  }

  /**
   * Pay is only resolved when the request actually touches it.
   *
   * The pair still has to agree afterwards — a request naming only the type, or
   * only the figure, is completed from what is stored — but a request that
   * mentions neither must leave the columns alone and skip the check entirely.
   *
   * Without that guard the rule applies retroactively: every user created
   * before this feature carries the column default of FIXED with a salary of 0,
   * which is a legitimate record and not something the operator is being asked
   * to fix right now. Deactivating one would fail with a complaint about their
   * salary. The rule binds at the point of change, which is where the person
   * making it can see the fields.
   */
  const touchesPay =
    input.salaryType !== undefined || input.salary !== undefined || input.commissionRate !== undefined;

  let nextPay: ReturnType<typeof payColumns> | undefined;
  if (touchesPay) {
    const nextSalaryType = input.salaryType ?? target.salaryType;
    nextPay = payColumns(
      nextSalaryType,
      input.salary ?? decimalToString(target.salary),
      input.commissionRate ?? decimalToString(target.commissionRate),
    );
    if (nextSalaryType === SalaryType.FIXED && !isPositive(nextPay.salary)) {
      throw unprocessable('Enter a salary for a fixed-salary user.', {
        fieldErrors: { salary: ['Enter a salary greater than zero.'] },
      });
    }
    if (nextSalaryType === SalaryType.COMMISSION && !isPositive(nextPay.commissionRate)) {
      throw unprocessable('Enter a commission rate for a commission-paid user.', {
        fieldErrors: { commissionRate: ['Enter a commission rate greater than zero.'] },
      });
    }
  }

  const passwordHash = input.password === undefined ? undefined : await hashPassword(input.password);

  // Changing a credential or revoking access must end every session that user
  // already holds, which `tokenVersion` does without a server-side session store.
  //
  // Both identifiers count as credentials: they are what the user signs in
  // with, so leaving old sessions alive after one changes means an account can
  // still be used under an identity that no longer exists. The name is not — it
  // is a label, and renaming someone should not sign them out mid-sale.
  const invalidatesSessions =
    input.password !== undefined ||
    input.phone !== undefined ||
    input.email !== undefined ||
    input.active === false ||
    input.roleId !== undefined;

  const user = await prisma.$transaction(async (tx) => {
    const updated = await tx.user.update({
      where: { id },
      data: {
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.phone === undefined ? {} : { phone: input.phone }),
        ...(input.secondaryPhone === undefined ? {} : { secondaryPhone: input.secondaryPhone }),
        ...(input.email === undefined ? {} : { email: input.email }),
        ...(input.address === undefined ? {} : { address: input.address }),
        ...(input.cnic === undefined ? {} : { cnic: input.cnic }),
        ...(input.joiningDate === undefined ? {} : { joiningDate: input.joiningDate }),
        ...(nextPay ?? {}),
        ...(input.roleId === undefined ? {} : { roleId: input.roleId }),
        ...(input.active === undefined ? {} : { active: input.active }),
        ...(passwordHash === undefined ? {} : { passwordHash }),
        ...(invalidatesSessions ? { tokenVersion: { increment: 1 } } : {}),
      },
      select: { id: true, roleId: true },
    });

    // A role that cannot book orders cannot hold routes, so moving someone off
    // an order-booking role releases their rounds for somebody else. The
    // invoices they already booked keep their reference — that is a snapshot on
    // the invoice, not a lookup through this table.
    const booksOrders =
      nextRoleBooksOrders ??
      (await tx.role
        .findUniqueOrThrow({ where: { id: updated.roleId }, select: { permissions: { select: { permission: true } } } })
        .then((role) => role.permissions.some((entry) => entry.permission === PERMISSIONS.ORDERS_BOOK)));

    if (!booksOrders) {
      await tx.userRoute.deleteMany({ where: { userId: id } });
    } else if (input.routeIds !== undefined) {
      await setRoutes(tx, id, input.routeIds, true);
    }

    return tx.user.findUniqueOrThrow({ where: { id }, select: userSelect });
  });

  logger.info({ userId: user.id, by: actingUserId, invalidatesSessions }, 'User updated');
  return toView(user);
}
