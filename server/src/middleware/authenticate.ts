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

  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
    select: {
      id: true,
      name: true,
      phone: true,
      email: true,
      active: true,
      tokenVersion: true,
      role: {
        select: {
          id: true,
          slug: true,
          name: true,
          active: true,
          permissions: { select: { permission: true } },
        },
      },
    },
  });

  if (!user || !user.active) throw invalidSession('Your account is no longer active. Please contact an administrator.');
  if (user.tokenVersion !== payload.tokenVersion) throw invalidSession();
  // A deactivated role takes its holders with it. Without this an administrator
  // could retire a role and its users would keep working until they signed out.
  if (!user.role.active) {
    throw invalidSession('Your role is no longer active. Please contact an administrator.');
  }

  req.user = {
    id: user.id,
    name: user.name,
    phone: user.phone,
    email: user.email,
    role: { id: user.role.id, slug: user.role.slug, name: user.role.name },
    permissions: user.role.permissions.map((entry) => entry.permission),
  };
  next();
});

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
