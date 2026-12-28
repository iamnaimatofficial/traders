import bcrypt from "bcryptjs";
import { looksLikeEmail, normalisePhone } from '../../utils/identity.js';
import { prisma } from '../../config/prisma.js';
import { ensureDefaultUnits } from '../units/unit.service.js';
import { ensureDefaultExpenseCategories } from '../expenses/expense-category.service.js';
import { ensureDefaultPaymentMethods } from '../payment-methods/payment-method.service.js';
import { logger } from '../../config/logger.js';
import { offerPicture } from '../storage/r2-usage.js';
import { conflict, invalidSession, unauthenticated, unprocessable } from '../../utils/app-error.js';
import { issueSessionToken, sessionTtlFor } from "./session.js";
import { administratorRoleId, ensureSystemRoles } from "../roles/role.service.js";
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
  /** The signed-in person’s phone, when they have one. */
  phone: string | null;
  /** Null for a user who signs in by phone and has no email address. */
  email: string | null;
  /** Their own picture, null until they add one. */
  picturePath: string | null;
  /** The role held, for display. Screens gate on `permissions`, never on this. */
  role: { id: string; slug: string; name: string };
  /**
   * What this user may do, resolved from their role. The client hides controls
   * it does not see here; the server independently checks the same keys on
   * every request, so this is a convenience, not the boundary.
   */
  permissions: string[];
}

/** The shape every read of a user for session purposes selects. */
const authenticatedUserSelect = {
  id: true,
  name: true,
  phone: true,
  email: true,
  imagePath: true,
  role: { select: { id: true, slug: true, name: true, permissions: { select: { permission: true } } } },
} as const;

function toAuthenticatedUser(user: {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  imagePath: string | null;
  role: { id: string; slug: string; name: string; permissions: { permission: string }[] };
}): AuthenticatedUser {
  return {
    id: user.id,
    name: user.name,
    phone: user.phone,
    email: user.email,
    picturePath: offerPicture(user.imagePath),
    role: { id: user.role.id, slug: user.role.slug, name: user.role.name },
    permissions: user.role.permissions.map((entry) => entry.permission).sort(),
  };
}

export interface LoginResult {
  user: AuthenticatedUser;
  token: string;
  /** How long the session lasts, for the cookie to match the token. */
  ttl: string;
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

    // The starting roles have to exist before the first user can hold one.
    // Idempotent, so a database seeded by migration is left alone.
    await ensureSystemRoles(tx);

    const user = await tx.user.create({
      data: {
        name: input.name,
        email: input.email,
        passwordHash,
        roleId: await administratorRoleId(tx),
      },
      select: authenticatedUserSelect,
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

    // Starting payment methods, with Cash flagged as the till method. Seeded
    // here so cash in hand is answerable from the very first sale rather than
    // only after somebody has been into Settings.
    await ensureDefaultPaymentMethods(tx);

    logger.info({ userId: user.id }, 'Initial administrator created');
    return toAuthenticatedUser(user);
  });
}

/**
 * Signs in with either identifier.
 *
 * The `@` decides which column to look in. Both are unique, so this is still a
 * single-row lookup rather than a scan of two columns — and it cannot match the
 * wrong person, because a string containing `@` is never a stored phone number
 * and a normalised phone number is never a stored email.
 *
 * The phone is normalised the same way it was on the way in, so somebody who
 * registered `0300-1234567` can sign in by typing `0300 1234567`.
 */
export async function login(input: LoginInput): Promise<LoginResult> {
  const identifier = input.identifier.trim();
  const where = looksLikeEmail(identifier)
    ? { email: identifier.toLowerCase() }
    : { phone: normalisePhone(identifier) };

  const user = await prisma.user.findUnique({
    where,
    select: {
      ...authenticatedUserSelect,
      active: true,
      passwordHash: true,
      tokenVersion: true,
      role: { ...authenticatedUserSelect.role, select: { ...authenticatedUserSelect.role.select, active: true } },
    },
  });

  const passwordMatches = await verifyPassword(input.password, user?.passwordHash ?? DUMMY_HASH);

  // A retired role is refused here as well as on every request. Letting the
  // sign-in succeed and then failing everything after it would put the user in
  // a loop with no explanation; and `authenticate` already refuses, so allowing
  // it would only hand out a cookie that cannot be used.
  //
  // One message for every failure mode. Distinguishing "unknown identifier"
  // from "wrong password" would tell an attacker which accounts exist — and now
  // that a phone number is an identifier, which numbers belong to staff.
  if (!user || !passwordMatches || !user.active || !user.role.active) {
    const reason = !user ? 'unknown' : !passwordMatches ? 'password' : !user.active ? 'inactive' : 'role-inactive';
    logger.warn({ identifier, reason }, 'Failed sign-in attempt');
    throw unauthenticated('Those sign-in details are incorrect.');
  }

  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });

  const authenticated = toAuthenticatedUser(user);
  const ttl = sessionTtlFor(authenticated.permissions);
  return {
    user: authenticated,
    token: issueSessionToken({ sub: user.id, tokenVersion: user.tokenVersion }, ttl),
    ttl,
  };
}

export async function getAuthenticatedUser(id: string): Promise<AuthenticatedUser> {
  const user = await prisma.user.findUnique({
    where: { id },
    select: { ...authenticatedUserSelect, active: true, role: { ...authenticatedUserSelect.role, select: { ...authenticatedUserSelect.role.select, active: true } } },
  });

  if (!user || !user.active) throw invalidSession('Your account is no longer active.');
  if (!user.role.active) throw invalidSession('Your role is no longer active. Please contact an administrator.');

  return toAuthenticatedUser(user);
}

/**
 * Changes the signed-in user's own password and invalidates every existing
 * session for that account, including the one making the request. The caller is
 * re-issued a session so they are not signed out of the current tab.
 */
export async function changeOwnPassword(
  userId: string,
  input: ChangePasswordInput,
): Promise<{ token: string; ttl: string }> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, passwordHash: true },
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
    select: { id: true, tokenVersion: true, role: { select: { permissions: { select: { permission: true } } } } },
  });

  logger.info({ userId: user.id }, 'Password changed; existing sessions invalidated');
  const ttl = sessionTtlFor(updated.role.permissions.map((entry) => entry.permission));
  return { token: issueSessionToken({ sub: updated.id, tokenVersion: updated.tokenVersion }, ttl), ttl };
}
