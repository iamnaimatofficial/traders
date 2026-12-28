import os from 'node:os';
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

/** An empty value in a `.env` file means "not set", not "set to nothing". */
function blankToUndefined<T extends z.ZodType>(schema: T) {
  return z.preprocess((value) => (value === '' ? undefined : value), schema.optional());
}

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
  /**
   * The shop this installation is for. Read through `config/brand.ts` by the few
   * places that cannot ask Settings → Business: the name a new install starts
   * with, the device name WhatsApp lists, and the "creator" of exported files.
   * Blank counts as unset.
   */
  APP_NAME: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z
      .string()
      .trim()
      .min(2, 'APP_NAME must be at least 2 characters')
      .max(60, 'APP_NAME must be 60 characters or fewer')
      .default('Naimat Traders'),
  ),
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  UPLOAD_DIR: z.string().min(1).default('./uploads'),
  /**
   * Whether this deployment can keep a file it is given, and where.
   *
   * `local` writes to UPLOAD_DIR, which must be durable storage. `readonly`
   * is for a platform whose filesystem is wiped between requests — a
   * serverless runtime — where an upload would appear to succeed and then be
   * gone. There, uploads are refused with an explanation and documents fall
   * back to the logo bundled with the API. `r2` keeps new uploads in a
   * Cloudflare R2 bucket and needs the R2 settings below.
   */
  STORAGE_DRIVER: z.enum(['local', 'readonly', 'r2']).default('local'),
  /**
   * Cloudflare R2, reached through its S3-compatible API.
   *
   * All five are required together. They are checked when STORAGE_DRIVER is
   * `r2`, and also whenever any one of them is set, so a half-finished
   * configuration fails at boot instead of on the first upload. With the driver
   * still `local` they are what lets the migration script copy existing images
   * before the switch. Blank counts as unset.
   */
  CLOUDFLARE_ACCOUNT_ID: blankToUndefined(z.string().min(1)),
  R2_ACCESS_KEY_ID: blankToUndefined(z.string().min(1)),
  R2_SECRET_ACCESS_KEY: blankToUndefined(z.string().min(1)),
  R2_BUCKET_NAME: blankToUndefined(z.string().min(1)),
  /** The public address the bucket is served from — a custom domain in production. */
  R2_PUBLIC_URL: blankToUndefined(z.string().url('R2_PUBLIC_URL must be an absolute URL')),
  /** Only to point at something other than R2, such as a local stand-in for tests. */
  R2_ENDPOINT: blankToUndefined(z.string().url('R2_ENDPOINT must be an absolute URL')),
  /**
   * Stops using R2 for the rest of the month once the requests this application has
   * made reach the limits below, so the free tier is never exceeded.
   *
   * While the limit is reached the server makes no further request to R2: uploads are
   * refused with an explanation, and pictures that live in R2 are left out of the
   * answers so every screen shows its default image (documents print with the
   * bundled logo). Pictures kept on the local disk are unaffected. A new month starts
   * from zero. Turn it off with `false` — on a paid plan, say — and nothing is
   * counted or refused. Blank counts as unset, which is on.
   */
  R2_USAGE_LIMIT_ENABLED: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z
      .enum(['true', 'false'], { error: 'R2_USAGE_LIMIT_ENABLED must be true or false' })
      .default('true')
      .transform((value) => value === 'true'),
  ),
  /**
   * Cloudflare's free tier per month: Class A (writes) 1 million, Class B (reads) 10
   * million. See https://developers.cloudflare.com/r2/pricing/. Lower them to leave a
   * margin: only the requests this server makes are counted, not the ones a browser
   * makes to the public address, so Cloudflare's own count is always the higher one.
   */
  R2_MONTHLY_CLASS_A_LIMIT: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.coerce.number().int().positive().default(1_000_000),
  ),
  R2_MONTHLY_CLASS_B_LIMIT: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.coerce.number().int().positive().default(10_000_000),
  ),
  /**
   * Where this machine keeps a copy of the R2 pictures it has read (the business logo, for
   * documents), so R2 is asked once, not once per restart, and a document can still be
   * drawn with its logo when R2 cannot be reached or the month's allowance is used up.
   * A picture's name is its content, so a copy is never stale. Blank is the machine's
   * temporary folder; a relative path is read from the server folder, like UPLOAD_DIR.
   */
  R2_LOCAL_CACHE_DIR: blankToUndefined(z.string().min(1)),
  /** The most that folder may hold, in megabytes; the picture used longest ago goes first. 0 turns it off. */
  R2_LOCAL_CACHE_MAX_MB: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.coerce.number().int().nonnegative().default(64),
  ),
  /**
   * The key the online shop's server sends with every request (modules/shop). Unset:
   * there is no online shop, and its addresses answer 404.
   */
  SHOP_API_KEY: blankToUndefined(z.string().min(32, 'SHOP_API_KEY must be at least 32 characters')),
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

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  /** Where the bucket is served from, without a trailing slash. */
  publicUrl: string;
  /** The S3 API address. */
  endpoint: string;
  /** The monthly request ceiling that keeps R2 inside its free tier. */
  usage: UsageLimitConfig;
  /** The copy of R2 pictures kept on this machine; null when it is turned off. */
  cache: { dir: string; maxBytes: number } | null;
}

export interface UsageLimitConfig {
  /** Off means nothing is counted and nothing is refused. */
  enabled: boolean;
  /** Class A requests (writes) allowed per calendar month (UTC). */
  classA: number;
  /** Class B requests (reads) allowed per calendar month (UTC). */
  classB: number;
}

const R2_REQUIRED = [
  'CLOUDFLARE_ACCOUNT_ID',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET_NAME',
  'R2_PUBLIC_URL',
] as const;

function readR2Config(): R2Config | undefined {
  const missing = R2_REQUIRED.filter((name) => !data[name]);
  // Whether anyone has started setting R2 up. `CLOUDFLARE_ACCOUNT_ID` does not count: it is
  // a common shell and CI variable (Cloudflare's own tools read it), and a deployment that
  // merely has it must not be refused for not having the rest.
  const anySet = R2_REQUIRED.some((name) => name !== 'CLOUDFLARE_ACCOUNT_ID' && Boolean(data[name]));
  if (data.STORAGE_DRIVER !== 'r2' && !anySet) return undefined;

  if (missing.length > 0) {
    const reason = data.STORAGE_DRIVER === 'r2' ? 'STORAGE_DRIVER=r2' : 'the R2 settings are partly filled in';
    throw new Error(
      `Invalid R2 configuration:\n${missing.map((name) => `  - ${name} is required when ${reason}.`).join('\n')}`,
    );
  }

  const accountId = data.CLOUDFLARE_ACCOUNT_ID!;
  return {
    accountId,
    accessKeyId: data.R2_ACCESS_KEY_ID!,
    secretAccessKey: data.R2_SECRET_ACCESS_KEY!,
    bucket: data.R2_BUCKET_NAME!,
    publicUrl: data.R2_PUBLIC_URL!.replace(/\/+$/, ''),
    endpoint: (data.R2_ENDPOINT ?? `https://${accountId}.r2.cloudflarestorage.com`).replace(/\/+$/, ''),
    usage: {
      enabled: data.R2_USAGE_LIMIT_ENABLED,
      classA: data.R2_MONTHLY_CLASS_A_LIMIT,
      classB: data.R2_MONTHLY_CLASS_B_LIMIT,
    },
    cache:
      data.R2_LOCAL_CACHE_MAX_MB === 0
        ? null
        : {
            dir: data.R2_LOCAL_CACHE_DIR
              ? path.resolve(serverRoot, data.R2_LOCAL_CACHE_DIR)
              : path.join(os.tmpdir(), 'naimat-r2-cache'),
            maxBytes: data.R2_LOCAL_CACHE_MAX_MB * 1024 * 1024,
          },
  };
}

export const env = {
  ...data,
  /** Cloudflare R2 settings: set when STORAGE_DRIVER is `r2`, or whenever all of them are present. */
  R2: readR2Config(),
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
  if (env.SHOP_API_KEY?.startsWith('test-')) problems.push('SHOP_API_KEY is the test key from .env.example, which anyone can read. Make a secret one.');
  if (env.STORAGE_DRIVER === 'r2' && env.R2 && !env.R2.publicUrl.startsWith('https://')) {
    problems.push('R2_PUBLIC_URL must use HTTPS in production (the pictures would be blocked or sent in clear text).');
  }

  if (problems.length > 0) {
    throw new Error(`Unsafe production configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  }
}
