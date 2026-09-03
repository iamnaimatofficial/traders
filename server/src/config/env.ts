import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

/**
 * Environment loading and validation.
 *
 * A single `.env` at the repository root serves both workspaces so there is one
 * place to look when configuration drifts. Values are validated once at import
 * time: the process refuses to start on invalid configuration rather than
 * failing later inside a request handler.
 */

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const repositoryRoot = path.resolve(serverRoot, '..');

// `override: false` keeps real process environment (PM2, CI, systemd) ahead of
// the file, so deployments never accidentally pick up a developer's values.
dotenv.config({ path: path.join(repositoryRoot, '.env'), override: false });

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
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
  /** Requests per IP per 15 minutes across the whole API. */
  API_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(600),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues
    .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('\n');
  throw new Error(`Invalid environment configuration:\n${issues}\n\nCopy .env.example to .env and fill in the values.`);
}

const data = parsed.data;

export const env = {
  ...data,
  /** Absolute upload root — resolved once so no module has to guess the cwd. */
  UPLOAD_ROOT: path.resolve(serverRoot, data.UPLOAD_DIR),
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
