import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { loadServerEnv } from './env-files.js';

/**
 * Environment loading and validation.
 *
 * The API reads `server/.env`; the web app has its own file. Values are
 * validated once at import time, so the process refuses to start on invalid
 * configuration rather than failing later inside a request handler.
 */

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const repositoryRoot = path.resolve(serverRoot, '..');

// Reads server/.env, then the repository root as a fallback for checkouts that
// predate the split. Real process environment always wins over both, so a
// deployment's own variables are never shadowed by a file. See env-files.ts.
loadServerEnv(serverRoot);

const durationPattern = /^\d+(ms|s|m|h|d)$/;

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().max(65_535).default(4000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  TEST_DATABASE_URL: z.string().min(1).optional(),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  SESSION_TTL: z
    .string()
    .regex(durationPattern, 'SESSION_TTL must look like 30m, 8h or 7d')
    .default('8h'),
  APP_ORIGIN: z.string().url('APP_ORIGIN must be an absolute URL'),
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  UPLOAD_DIR: z.string().min(1).default('./uploads'),
  /**
   * Whether this deployment can keep a file it is given.
   *
   * `local` writes to UPLOAD_DIR, which must be durable storage. `readonly`
   * is for a platform whose filesystem is wiped between requests — a
   * serverless runtime — where an upload would appear to succeed and then be
   * gone. There, uploads are refused with an explanation and documents fall
   * back to the logo bundled with the API.
   */
  STORAGE_DRIVER: z.enum(['local', 'readonly']).default('local'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
  /** Requests per IP per 15 minutes across the whole API. */
  API_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(600),
  /**
   * How many reverse proxies sit in front of this process.
   *
   * Express reads the client address that many entries from the right of
   * `X-Forwarded-For`, and the rate limiters key on it. Too low and every user
   * shares the proxy's address — ten failed sign-ins would lock out the whole
   * shop. Too high and a client can spoof its own address by sending the
   * header, which is the other half of the same bug.
   *
   * 1 is right for a single Nginx or a single platform router. 2 is right when
   * a second proxy forwards to it — the web app's host rewriting /api to this
   * service, for instance. Verify rather than assume: sign in and check the
   * address the request log shows is the browser's, not a data-centre's.
   */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(1),
  /**
   * The address the API listens on. Unset, it listens on every interface, as it
   * always has. The Windows app sets 127.0.0.1: there the API is the whole
   * system on one PC, and nothing else on the shop's network should reach it.
   */
  HOST: z.string().min(1).optional(),
  /**
   * Serve the built web app (`client/dist`) from this process as well.
   *
   * Set only by the Windows app. Deployments serve the web app from Nginx or
   * Vercel and leave this unset. A relative path is read from the server
   * folder, like UPLOAD_DIR.
   */
  WEB_APP_DIR: z.string().min(1).optional(),
  /**
   * Shut down gracefully when standard input closes.
   *
   * How the Windows app stops the API: a windowless child on Windows receives
   * no Ctrl+C or SIGTERM, but closing its stdin works, and Windows closes it
   * for the app if the app itself is killed. Off by default, because under a
   * terminal or PM2 stdin is not a lifeline.
   */
  STOP_WHEN_STDIN_CLOSES: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /**
   * Whether this process may hold the shop's WhatsApp connection.
   *
   * Off unless set, and it is meant to be on in exactly one place: the machine
   * that stays switched on. WhatsApp links an account to a *live* connection, and
   * a serverless function is the opposite of one — so the setting is refused
   * outright on such a platform, below, rather than quietly failing to connect.
   *
   * With it off, no WhatsApp code is loaded, no connection is attempted and the
   * screens that mention WhatsApp are not shown. The existing Share button, which
   * hands a PDF to the device's own share sheet, is unaffected either way.
   */
  WHATSAPP_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /**
   * Encrypts the stored WhatsApp login.
   *
   * What is stored is, in effect, the shop's WhatsApp session: whoever can read
   * it can send as the shop. It lives in the database rather than in files, and
   * this key is what stops a leaked database dump or backup from being a leaked
   * login. Required when WhatsApp is enabled; losing it means linking again.
   */
  WHATSAPP_AUTH_KEY: z.string().min(32, 'WHATSAPP_AUTH_KEY must be at least 32 characters').optional(),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues
    .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('\n');
  throw new Error(`Invalid environment configuration:\n${issues}\n\nCopy .env.example to .env and fill in the values.`);
}

const data = parsed.data;

if (data.WHATSAPP_ENABLED) {
  const problems: string[] = [];
  if (!data.WHATSAPP_AUTH_KEY) {
    problems.push('WHATSAPP_AUTH_KEY is required when WHATSAPP_ENABLED=true (at least 32 characters).');
  }
  // `VERCEL` is set by the platform at build and run time. A function there lives
  // for one request, so a WhatsApp login could not survive it — and two instances
  // linking at once would knock each other off the account.
  if (process.env.VERCEL) {
    problems.push('WHATSAPP_ENABLED=true cannot run on Vercel: WhatsApp needs a process that stays running. Set it to false here and enable it on the always-on machine.');
  }
  if (problems.length > 0) {
    throw new Error(`Invalid WhatsApp configuration:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`);
  }
}

export const env = {
  ...data,
  /** Absolute upload root — resolved once so no module has to guess the cwd. */
  UPLOAD_ROOT: path.resolve(serverRoot, data.UPLOAD_DIR),
  /** Absolute web app folder, when this process serves the screens too. */
  WEB_APP_ROOT: data.WEB_APP_DIR ? path.resolve(serverRoot, data.WEB_APP_DIR) : undefined,
  isProduction: data.NODE_ENV === 'production',
  isTest: data.NODE_ENV === 'test',
  paths: { serverRoot, repositoryRoot },
} as const;

export type Env = typeof env;

/**
 * Guards that only make sense once, at boot, and that would be unsafe to relax
 * silently. Kept separate from schema parsing so tests can import `env` freely.
 */
export function assertProductionSafety(): void {
  if (!env.isProduction) return;

  const problems: string[] = [];
  if (!env.COOKIE_SECURE) problems.push('COOKIE_SECURE must be true in production (session cookies would be sent over plain HTTP).');
  if (env.APP_ORIGIN.startsWith('http://')) problems.push('APP_ORIGIN must use HTTPS in production.');
  if (/change|replace|example|secret-change/i.test(env.JWT_SECRET)) problems.push('JWT_SECRET still contains placeholder text.');

  if (problems.length > 0) {
    throw new Error(`Unsafe production configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  }
}
