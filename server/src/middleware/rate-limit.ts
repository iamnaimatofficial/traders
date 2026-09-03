import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';
import { AppError } from '../utils/app-error.js';

/**
 * Rate limiting for credential endpoints.
 *
 * Deliberately in-process: the MVP runs a single PM2 instance on one server, so
 * an in-memory counter is accurate and avoids introducing Redis. Should the API
 * ever be scaled to multiple instances this store must be revisited.
 */
const rejection = new AppError(429, 'RATE_LIMITED', 'Too many attempts. Please wait a few minutes and try again.');

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.AUTH_RATE_LIMIT_MAX,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  // Counting only failures means a busy, legitimate user is never locked out.
  skipSuccessfulRequests: true,
  // Disabled under test so suites can exercise repeated invalid logins.
  skip: () => env.isTest,
  handler: (_req, _res, next) => next(rejection),
});

/**
 * A ceiling on the whole API, per client address.
 *
 * Generous by design — a cashier scanning through a sale makes a few requests
 * a second, well inside the default of 600 per 15 minutes — so it never
 * touches legitimate use. What it stops is a runaway script or a scraper
 * pulling every list endpoint in a loop, which on a single-process server is
 * indistinguishable from a denial of service.
 */
export const apiRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.API_RATE_LIMIT_MAX,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: () => env.isTest,
  handler: (_req, _res, next) => next(rejection),
});
