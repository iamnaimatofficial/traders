import type { RequestHandler } from 'express';
import type { UserRole } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { asyncHandler } from '../utils/http.js';
import { forbidden, invalidSession, unauthenticated } from '../utils/app-error.js';
import { SESSION_COOKIE, verifySessionToken } from '../modules/auth/session.js';

/**
 * Authentication and authorisation.
 *
 * `authenticate` re-reads the user on every request rather than trusting the
 * role baked into the token. For a single-store system the extra primary-key
 * lookup is negligible, and it means a deactivated account or a demoted
 * administrator loses access immediately instead of at token expiry.
 */
export const authenticate: RequestHandler = asyncHandler(async (req, _res, next) => {
  const token = (req.cookies as Record<string, string | undefined> | undefined)?.[SESSION_COOKIE];
  if (!token) throw unauthenticated();

  const payload = verifySessionToken(token);

  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
    select: { id: true, name: true, email: true, role: true, active: true, tokenVersion: true },
  });

  if (!user || !user.active) throw invalidSession('Your account is no longer active. Please contact an administrator.');
  if (user.tokenVersion !== payload.tokenVersion) throw invalidSession();

  req.user = { id: user.id, name: user.name, email: user.email, role: user.role };
  next();
});

/**
 * Role gate. Applied on the server for every protected action — hiding a button
 * in the UI is a convenience, never the enforcement point.
 */
export function authorize(...roles: UserRole[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) return next(unauthenticated());
    if (!roles.includes(req.user.role)) return next(forbidden());
    next();
  };
}
