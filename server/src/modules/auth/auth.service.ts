import bcrypt from 'bcryptjs';
import { UserRole } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { ensureDefaultUnits } from '../units/unit.service.js';
import { ensureDefaultExpenseCategories } from '../expenses/expense-category.service.js';
import { logger } from '../../config/logger.js';
import { conflict, invalidSession, unauthenticated, unprocessable } from '../../utils/app-error.js';
import { issueSessionToken } from './session.js';
import type { ChangePasswordInput, LoginInput, SetupInput } from './auth.schema.js';

/**
 * Authentication business logic.
 *
 * Controllers own cookies and status codes; everything below decides who the
 * user is and whether they may hold a session.
 */

/** Cost factor for bcrypt. 12 is a deliberate CPU/latency trade-off. */
const BCRYPT_ROUNDS = 12;

/**
 * A pre-computed hash of an unusable password. Comparing against it when the
 * email is unknown keeps the response time of "no such user" and "wrong
 * password" the same, so the endpoint cannot be used to enumerate accounts.
 */
const DUMMY_HASH = bcrypt.hashSync('naimat-traders-invalid-password-placeholder', BCRYPT_ROUNDS);

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

export interface LoginResult {
  user: AuthenticatedUser;
  token: string;
}

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

/** True while no user exists — the only state in which `setup` is permitted. */
export async function isSetupRequired(): Promise<boolean> {
  return (await prisma.user.count()) === 0;
}

/**
 * Creates the first administrator and the business record in one transaction.
 * Guarded by a re-check inside the transaction so two simultaneous requests
 * cannot both succeed.
 */
export async function setupFirstAdministrator(input: SetupInput): Promise<AuthenticatedUser> {
  const passwordHash = await hashPassword(input.password);

  return prisma.$transaction(async (tx) => {
    if ((await tx.user.count()) > 0) {
      throw conflict('The system has already been set up. Please sign in instead.', 'SETUP_ALREADY_COMPLETE');
    }

    const user = await tx.user.create({
      data: { name: input.name, email: input.email, passwordHash, role: UserRole.ADMIN },
      select: { id: true, name: true, email: true, role: true },
    });

    // The business record is the singleton that later phases read for invoice
    // prefix, currency and document branding. It is created empty apart from
    // the name — no sample or placeholder operational data.
    await tx.business.create({ data: { name: input.businessName } });

    // Starting customer types. These are ordinary configurable rows, not an
    // enum: they can be renamed, deactivated or added to, and no business logic
    // anywhere branches on their names. They exist because a customer cannot be
    // created without a type, so an empty system would otherwise be a dead end.
    await tx.customerType.createMany({
      data: [{ name: 'Regular' }, { name: 'Wholesale' }],
      skipDuplicates: true,
    });

    // Starting units of measure, on the same footing: a product cannot be
    // created without a base unit, and the set is editable in Settings.
    await ensureDefaultUnits(tx);

    // Starting expense headings, so the expenses screen is usable immediately.
    await ensureDefaultExpenseCategories(tx);

    logger.info({ userId: user.id }, 'Initial administrator created');
    return user;
  });
}

export async function login(input: LoginInput): Promise<LoginResult> {
  const user = await prisma.user.findUnique({
    where: { email: input.email },
    select: { id: true, name: true, email: true, role: true, active: true, passwordHash: true, tokenVersion: true },
  });

  const passwordMatches = await verifyPassword(input.password, user?.passwordHash ?? DUMMY_HASH);

  // One message for every failure mode. Distinguishing "unknown email" from
  // "wrong password" would tell an attacker which accounts exist.
  if (!user || !passwordMatches || !user.active) {
    logger.warn({ email: input.email, reason: !user ? 'unknown' : !passwordMatches ? 'password' : 'inactive' }, 'Failed sign-in attempt');
    throw unauthenticated('Email or password is incorrect.');
  }

  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });

  return {
    user: { id: user.id, name: user.name, email: user.email, role: user.role },
    token: issueSessionToken({ sub: user.id, role: user.role, tokenVersion: user.tokenVersion }),
  };
}

export async function getAuthenticatedUser(id: string): Promise<AuthenticatedUser> {
  const user = await prisma.user.findUnique({
    where: { id },
    select: { id: true, name: true, email: true, role: true, active: true },
  });

  if (!user || !user.active) throw invalidSession('Your account is no longer active.');

  return { id: user.id, name: user.name, email: user.email, role: user.role };
}

/**
 * Changes the signed-in user's own password and invalidates every existing
 * session for that account, including the one making the request. The caller is
 * re-issued a session so they are not signed out of the current tab.
 */
export async function changeOwnPassword(userId: string, input: ChangePasswordInput): Promise<string> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, passwordHash: true },
  });
  if (!user) throw invalidSession();

  if (!(await verifyPassword(input.currentPassword, user.passwordHash))) {
    throw unprocessable('Your current password is incorrect.', {
      fieldErrors: { currentPassword: ['Your current password is incorrect.'] },
    });
  }

  const updated = await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(input.newPassword), tokenVersion: { increment: 1 } },
    select: { id: true, role: true, tokenVersion: true },
  });

  logger.info({ userId: user.id }, 'Password changed; existing sessions invalidated');
  return issueSessionToken({ sub: updated.id, role: updated.role, tokenVersion: updated.tokenVersion });
}
