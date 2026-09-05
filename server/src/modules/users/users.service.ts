import { UserRole } from '@prisma/client';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { duplicateField, notFound, unprocessable } from '../../utils/app-error.js';
import { hashPassword } from '../auth/auth.service.js';
import type { CreateUserInput, ListUsersQuery, UpdateUserInput } from './users.schema.js';

/**
 * User administration.
 *
 * Users are never deleted — they are deactivated. Historical invoices, stock
 * movements and ledger entries reference the user who created them, and that
 * audit trail has to stay intact.
 */

/** Columns exposed to the API. `passwordHash` and `tokenVersion` never leave the server. */
const userSelect = {
  id: true,
  name: true,
  email: true,
  role: true,
  active: true,
  lastLoginAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.UserSelect;

export type UserView = Prisma.UserGetPayload<{ select: typeof userSelect }>;

export interface ListUsersResult {
  users: UserView[];
  total: number;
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
    ...(query.role === 'all' ? {} : { role: query.role }),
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

  return { users, total };
}

export async function getUser(id: string): Promise<UserView> {
  const user = await prisma.user.findUnique({ where: { id }, select: userSelect });
  if (!user) throw notFound('That user was not found.');
  return user;
}

export async function createUser(input: CreateUserInput): Promise<UserView> {
  const existing = await prisma.user.findUnique({ where: { email: input.email }, select: { id: true } });
  if (existing) {
    throw duplicateField('email', 'A user with this email address already exists.');
  }

  const user = await prisma.user.create({
    data: {
      name: input.name,
      email: input.email,
      role: input.role,
      active: input.active,
      passwordHash: await hashPassword(input.password),
    },
    select: userSelect,
  });

  logger.info({ userId: user.id, role: user.role }, 'User created');
  return user;
}

/**
 * Applies an update on behalf of `actingUserId`.
 *
 * Two invariants are enforced here rather than in the controller, because they
 * must hold no matter which entry point calls this:
 *  - an administrator cannot lock themselves out (self-deactivate or self-demote);
 *  - the last active administrator cannot be removed or demoted.
 */
export async function updateUser(id: string, input: UpdateUserInput, actingUserId: string): Promise<UserView> {
  const target = await prisma.user.findUnique({
    where: { id },
    select: { id: true, role: true, active: true },
  });
  if (!target) throw notFound('That user was not found.');

  const isSelf = target.id === actingUserId;
  if (isSelf && input.active === false) {
    throw unprocessable('You cannot deactivate your own account.');
  }
  if (isSelf && input.role === UserRole.STAFF && target.role === UserRole.ADMIN) {
    throw unprocessable('You cannot remove your own administrator access.');
  }

  const losesAdmin =
    target.role === UserRole.ADMIN &&
    ((input.role !== undefined && input.role !== UserRole.ADMIN) || input.active === false);

  if (losesAdmin) {
    const otherActiveAdmins = await prisma.user.count({
      where: { role: UserRole.ADMIN, active: true, id: { not: target.id } },
    });
    if (otherActiveAdmins === 0) {
      throw unprocessable('At least one active administrator must remain.');
    }
  }

  if (input.email) {
    const clash = await prisma.user.findFirst({
      where: { email: input.email, id: { not: id } },
      select: { id: true },
    });
    if (clash) throw duplicateField('email', 'A user with this email address already exists.');
  }

  // Changing a credential or revoking access must end every session that user
  // already holds, which `tokenVersion` does without a server-side session store.
  //
  // The email counts as a credential: it is what the user signs in with, so
  // leaving old sessions alive after it changes means an account can still be
  // used under an identity that no longer exists. The name is not — it is a
  // label, and renaming someone should not sign them out mid-sale.
  const invalidatesSessions =
    input.password !== undefined ||
    input.email !== undefined ||
    input.active === false ||
    input.role !== undefined;

  const user = await prisma.user.update({
    where: { id },
    data: {
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(input.email === undefined ? {} : { email: input.email }),
      ...(input.role === undefined ? {} : { role: input.role }),
      ...(input.active === undefined ? {} : { active: input.active }),
      ...(input.password === undefined ? {} : { passwordHash: await hashPassword(input.password) }),
      ...(invalidatesSessions ? { tokenVersion: { increment: 1 } } : {}),
    },
    select: userSelect,
  });

  logger.info({ userId: user.id, by: actingUserId, invalidatesSessions }, 'User updated');
  return user;
}
