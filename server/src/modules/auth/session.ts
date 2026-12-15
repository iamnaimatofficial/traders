import type { CookieOptions, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';
import { invalidSession } from '../../utils/app-error.js';
import { PERMISSIONS } from '../roles/permissions.js';

/**
 * Session issuing and verification.
 *
 * Sessions are stateless JWTs delivered in an HTTP-only cookie, so the token is
 * never readable by client JavaScript. `tokenVersion` is carried in the payload
 * and compared against the database on every authenticated request: bumping the
 * column (on password change or deactivation) invalidates every outstanding
 * session for that user without needing a server-side session store.
 */

export const SESSION_COOKIE = 'naimat_session';

/**
 * What the token carries.
 *
 * Deliberately only an identity and a revocation counter. The role used to ride
 * along here and was never once read for a decision — `authenticate` always
 * re-read it from the database — so carrying it only created a second, staler
 * copy of the most security-sensitive fact in the system. Now that a role's
 * permissions can be edited at any moment, a token that claimed a role would be
 * actively misleading.
 */
export interface SessionPayload {
  sub: string;
  tokenVersion: number;
}

/**
 * How long a sign-in lasts.
 *
 * A booker opens the app in shops with no signal, where signing in again is not
 * possible, so theirs lasts a week. Anybody who can make a sale keeps the
 * shorter time set for the business.
 */
export function sessionTtlFor(permissions: readonly string[]): string {
  const bookerOnly =
    permissions.includes(PERMISSIONS.ORDERS_BOOK) && !permissions.includes(PERMISSIONS.INVOICES_CREATE);
  return bookerOnly ? '7d' : env.SESSION_TTL;
}

export function issueSessionToken(payload: SessionPayload, ttl: string = env.SESSION_TTL): string {
  return jwt.sign({ tokenVersion: payload.tokenVersion }, env.JWT_SECRET, {
    subject: payload.sub,
    expiresIn: ttl as jwt.SignOptions['expiresIn'],
    issuer: 'naimat-traders',
  });
}

export function verifySessionToken(token: string): SessionPayload {
  let decoded: unknown;
  try {
    decoded = jwt.verify(token, env.JWT_SECRET, { issuer: 'naimat-traders' });
  } catch {
    throw invalidSession();
  }

  if (
    typeof decoded !== 'object' ||
    decoded === null ||
    typeof (decoded as Record<string, unknown>).sub !== 'string' ||
    typeof (decoded as Record<string, unknown>).tokenVersion !== 'number'
  ) {
    throw invalidSession();
  }

  const payload = decoded as Record<string, unknown>;
  return {
    sub: payload.sub as string,
    tokenVersion: payload.tokenVersion as number,
  };
}

function cookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    // 'lax' keeps the cookie on top-level navigations while blocking it on
    // cross-site form posts. The app and API share an origin behind Nginx, so
    // 'none' (which would require third-party cookie support) is unnecessary.
    sameSite: 'lax',
    path: '/',
  };
}

export function setSessionCookie(res: Response, token: string, maxAgeMs: number): void {
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions(), maxAge: maxAgeMs });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE, cookieOptions());
}

const DURATION_UNITS: Record<string, number> = { ms: 1, s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 };

/** Converts the configured `SESSION_TTL` (e.g. `8h`) into milliseconds. */
export function sessionTtlMs(ttl: string = env.SESSION_TTL): number {
  const match = /^(\d+)(ms|s|m|h|d)$/.exec(ttl);
  if (!match) throw new Error(`Unsupported session TTL: ${ttl}`);
  const [, amount, unit] = match;
  return Number(amount) * (DURATION_UNITS[unit as string] ?? 0);
}
