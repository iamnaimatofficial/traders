import type { RequestHandler } from 'express';
import { prisma } from '../config/prisma.js';
import { asyncHandler } from '../utils/http.js';
import { forbidden, invalidSession, unauthenticated } from '../utils/app-error.js';
import { SESSION_COOKIE, verifySessionToken } from '../modules/auth/session.js';
import type { Permission } from '../modules/roles/permissions.js';

/**
 * Authentication and authorisation.
 *
 * `authenticate` re-reads the user, their role and that role's permissions on
 * every request rather than trusting anything baked into the token. For a
 * single-store system the extra indexed lookup is negligible, and it means a
 * deactivated account, a demoted user, or a permission taken off a role loses
 * access on the very next request instead of at token expiry.
 *
 * Nothing here knows the name of a role. Every gate names a *permission*, so a
 * business can invent a role — a storekeeper, an order booker — and grant it
 * capabilities without a line of code changing.
 */
export const authenticate: RequestHandler = asyncHandler(async (req, _res, next) => {
  const token = (req.cookies as Record<string, string | undefined> | undefined)?.[SESSION_COOKIE];
  if (!token) throw unauthenticated();

  const payload = verifySessionToken(token);
  const user = await readSessionUser(payload.sub);

  if (!user || !user.active) throw invalidSession('Your account is no longer active. Please contact an administrator.');
  if (user.tokenVersion !== payload.tokenVersion) throw invalidSession();
  // A deactivated role takes its holders with it. Without this an administrator
  // could retire a role and its users would keep working until they signed out.
  if (!user.roleActive) {
    throw invalidSession('Your role is no longer active. Please contact an administrator.');
  }

  req.user = {
    id: user.id,
    name: user.name,
    phone: user.phone,
    email: user.email,
    role: { id: user.roleId, slug: user.roleSlug, name: user.roleName },
    permissions: user.permissions,
  };
  next();
});

interface SessionUserRow {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  active: boolean;
  tokenVersion: number;
  roleId: string;
  roleSlug: string;
  roleName: string;
  roleActive: boolean;
  permissions: string[];
}

/**
 * The user, their role and its permissions, in one statement.
 *
 * Prisma loads a nested select as one query per relation, sent one after the
 * other: three here, before every protected request. On a database across a
 * network each is a round trip, and round trips are most of what a request
 * costs, so the join is written out. The FILTER keeps a role that grants
 * nothing from reading as a single blank permission.
 */
async function readSessionUser(userId: string): Promise<SessionUserRow | undefined> {
  const rows = await prisma.$queryRaw<SessionUserRow[]>`
    SELECT u.id, u.name, u.phone, u.email, u.active, u."tokenVersion",
           r.id AS "roleId", r.slug AS "roleSlug", r.name AS "roleName", r.active AS "roleActive",
           COALESCE(array_agg(p.permission) FILTER (WHERE p.permission IS NOT NULL), '{}') AS permissions
    FROM "User" u
    JOIN "Role" r ON r.id = u."roleId"
    LEFT JOIN "RolePermission" p ON p."roleId" = r.id
    WHERE u.id = ${userId}::uuid
    GROUP BY u.id, r.id
  `;
  return rows[0];
}

/**
 * Permission gate. Applied on the server for every protected action — hiding a
 * button in the UI is a convenience, never the enforcement point.
 *
 * Several permissions mean "any of these", which is what a screen reachable by
 * more than one kind of user needs.
 */
export function requirePermission(...permissions: Permission[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) return next(unauthenticated());
    const held = new Set(req.user.permissions);
    if (!permissions.some((permission) => held.has(permission))) return next(forbidden());
    next();
  };
}

/** Whether the current request's user holds a permission. For body-dependent checks. */
export function hasPermission(req: { user?: { permissions: string[] } }, permission: Permission): boolean {
  return req.user?.permissions.includes(permission) ?? false;
}
