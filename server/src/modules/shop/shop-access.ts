import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { Request, RequestHandler } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { env } from '../../config/env.js';
import { PostgresRateLimitStore } from '../../middleware/rate-limit-store.js';
import { AppError, notFound, unauthenticated } from '../../utils/app-error.js';

/**
 * Who may speak for the online shop, and how often.
 *
 * The shop's own server asks, never a customer's browser, so what is checked here is
 * a key that only the two servers know. Without a key the online shop does not exist.
 */

const digest = (value: string) => createHash('sha256').update(value).digest();

export const requireShopKey: RequestHandler = (req, _res, next) => {
  const expected = env.SHOP_API_KEY;
  if (!expected) return next(notFound('The requested endpoint does not exist.'));
  // Compared as digests, so neither the length nor the first wrong letter can be timed.
  if (!timingSafeEqual(digest(req.get('x-shop-key') ?? ''), digest(expected))) {
    return next(unauthenticated('The online shop’s key is not right.'));
  }
  next();
};

/**
 * The customer's address, passed on by the shop's server; every customer arrives from
 * that one server, so counting by its address would shut the shop for all of them at
 * once. Only read behind `requireShopKey`.
 */
export function shopClientAddress(req: Request): string {
  const passedOn = req.get('x-shop-client') ?? '';
  return ipKeyGenerator(isIP(passedOn) ? passedOn : (req.ip ?? ''));
}

/**
 * A limit of the shop's own. Loose where it counts addresses, because the customers of
 * one mobile network share a few of them.
 */
export function shopLimiter(name: string, limit: number, minutes: number, keyOf: (req: Request) => string = shopClientAddress) {
  return rateLimit({
    windowMs: minutes * 60_000,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: () => env.isTest,
    keyGenerator: keyOf,
    store: new PostgresRateLimitStore(`shop-${name}`),
    handler: (_req, _res, next) =>
      next(new AppError(429, 'RATE_LIMITED', 'Too many tries. Please wait a while and try again.')),
  });
}
