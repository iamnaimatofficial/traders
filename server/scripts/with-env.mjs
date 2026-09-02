#!/usr/bin/env node
/**
 * Runs a command with the repository-root `.env` loaded.
 *
 * The application loads that file itself through `src/config/env.ts`, but the
 * Prisma CLI is a separate process that never executes our code. It looks for a
 * `.env` by walking up from its own working directory — which is the `server`
 * workspace when npm runs it with `-w server` — and this repository keeps a
 * single `.env` at the root. Without this wrapper every Prisma command fails
 * with "Environment variable not found: DATABASE_URL".
 *
 * A missing file is not fatal: on a CI runner or in a container the variables
 * come from the real environment instead. It only complains when the value is
 * absent from both, and then it says what to do about it.
 *
 *   node scripts/with-env.mjs prisma migrate dev
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repositoryRoot = path.resolve(serverRoot, '..');
const envPath = path.join(repositoryRoot, '.env');

if (existsSync(envPath)) {
  // `override: false` keeps real process environment ahead of the file, so a
  // deployment's own variables are never shadowed by a stray local copy.
  dotenv.config({ path: envPath, override: false });
}

const [command, ...args] = process.argv.slice(2);

if (!command) {
  console.error('Usage: node scripts/with-env.mjs <command> [args...]');
  process.exit(1);
}

if (!process.env.DATABASE_URL) {
  console.error(
    [
      '',
      'DATABASE_URL is not set, so this command cannot reach the database.',
      '',
      existsSync(envPath)
        ? `  ${envPath} exists but does not define DATABASE_URL.`
        : `  No .env file was found at ${envPath}.`,
      '',
      'On a fresh checkout:',
      '',
      '  cp .env.example .env      # .env is git-ignored, so it is never cloned',
      '  PGPASSWORD=<postgres-password> npm run db:provision',
      '  npm run db:migrate',
      '',
      'In CI or a container, supply DATABASE_URL through the environment instead.',
      '',
    ].join('\n'),
  );
  process.exit(1);
}

/**
 * Passed as one string rather than a command plus an args array.
 *
 * A shell is required on Windows, where npm-installed binaries are `.cmd`
 * shims. Node warns when an args array is combined with `shell: true`, because
 * the arguments are concatenated rather than escaped — a real risk when they
 * come from user input. Here they come from this repository's own package.json
 * scripts, so building the line explicitly is both equivalent and honest about
 * what is happening.
 */
const child = spawn([command, ...args].join(' '), {
  stdio: 'inherit',
  env: process.env,
  shell: true,
  cwd: serverRoot,
});

child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 0);
});
