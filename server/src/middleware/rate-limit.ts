import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';
import { AppError } from '../utils/app-error.js';
import { PostgresRateLimitStore } from './rate-limit-store.js';

/**
 * Rate limiting, counted in the database rather than in process memory.
 *
 * The counters used to live in memory, which was right while the API was one
 * PM2 process on one server and became wrong the moment it could be more than
 * that. On any platform that runs several instances — Vercel, a container that
 * scales, two workers — an in-memory limit of ten failed sign-ins is ten *per
 * instance*, so an attacker spreading attempts across them gets as many tries
 * as there are instances, and the control that is supposed to stop password
 * guessing stops nothing.
 *
 * Postgres rather than Redis because the API already depends on Postgres and
 * cannot serve a request without it. Adding a second datastore to protect a
 * handful of endpoints would be a new thing to run, pay for and lose.
 *
 * Each limiter gets its own store instance: the prefix is what keeps a client's
 * sign-in count separate from their request count.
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
  store: new PostgresRateLimitStore('auth'),
  handler: (_req, _res, next) => next(rejection),
});

/**
 * A ceiling on the whole API, per client address.
 *
 * Generous by design — a cashier scanning through a sale makes a few requests
 * a second, well inside the default of 600 per 15 minutes — so it never
 * touches legitimate use. What it stops is a runaway script or a scraper
 * pulling every list endpoint in a loop.
 *
 * This one costs a database round trip on every request that reaches the API.
 * That is the price of a limit that means the same thing on every instance, and
 * at a shop's traffic it is not a figure anyone will notice. Behind a platform
 * that already absorbs volumetric attacks at its edge, raising
 * `API_RATE_LIMIT_MAX` is the cheaper knob to reach for before this is removed.
 */
export const apiRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.API_RATE_LIMIT_MAX,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: () => env.isTest,
  store: new PostgresRateLimitStore('api'),
  handler: (_req, _res, next) => next(rejection),
});
