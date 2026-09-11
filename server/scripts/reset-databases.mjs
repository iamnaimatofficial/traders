#!/usr/bin/env node
/**
 * Wipes the local development and test databases.
 *
 *   npm run db:clean            # empty every table, keep the schema
 *   npm run db:clean -- --drop  # drop and recreate the databases entirely
 *   npm run db:clean -- --dev-only | --test-only
 *
 * `--drop` needs the PostgreSQL superuser password in PGPASSWORD, because it
 * recreates the databases; the default truncate mode connects as the application
 * role and needs nothing extra.
 *
 * Refuses to run when NODE_ENV=production, and refuses any database whose name
 * does not look like this project's. Both guards exist because the whole purpose
 * of this script is destruction.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repositoryRoot = path.resolve(serverRoot, '..');
dotenv.config({ path: path.join(repositoryRoot, '.env'), override: false });

const args = process.argv.slice(2);
const flags = {
  drop: args.includes('--drop'),
  devOnly: args.includes('--dev-only'),
  testOnly: args.includes('--test-only'),
  keepUploads: args.includes('--keep-uploads'),
  yes: args.includes('--yes') || args.includes('-y'),
};

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to wipe databases with NODE_ENV=production.');
  process.exit(1);
}

/** Names this script is willing to destroy. Anything else is a typo or a mistake. */
const ALLOWED_NAME = /^naimat[a-z0-9_]*$/i;

function findPsql() {
  const onPath = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['psql'], { encoding: 'utf8' });
  if (onPath.status === 0) {
    const first = onPath.stdout.split(/\r?\n/).find(Boolean);
    if (first) return first.trim();
  }
  for (const version of ['17', '16', '15', '14']) {
    const candidate = `C:\\Program Files\\PostgreSQL\\${version}\\bin\\psql.exe`;
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

const psql = findPsql();
if (!psql) {
  console.error('Could not find psql. Add the PostgreSQL bin directory to PATH and try again.');
  process.exit(1);
}

function parseUrl(raw, label) {
  if (!raw) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    console.error(`${label} is not a valid connection string.`);
    process.exit(1);
  }
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!ALLOWED_NAME.test(database)) {
    console.error(`Refusing to touch "${database}": this script only wipes databases named naimat*.`);
    process.exit(1);
  }
  return {
    label,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    host: url.hostname || 'localhost',
    port: url.port || '5432',
    database,
  };
}

const dev = parseUrl(process.env.DATABASE_URL, 'DATABASE_URL');
const test = parseUrl(process.env.TEST_DATABASE_URL, 'TEST_DATABASE_URL');

const targets = [];
if (!flags.testOnly && dev) targets.push(dev);
if (!flags.devOnly && test) targets.push(test);

if (targets.length === 0) {
  console.error('Nothing to do: no matching database is configured in .env.');
  process.exit(1);
}

/** Runs SQL against a target as the application role. */
function runAsApp(target, sql, database = target.database) {
  const result = spawnSync(
    psql,
    ['-v', 'ON_ERROR_STOP=1', '-U', target.user, '-h', target.host, '-p', target.port, '-d', database, '-t', '-A', '-c', sql],
    { encoding: 'utf8', env: { ...process.env, PGPASSWORD: target.password, PGCLIENTENCODING: 'UTF8' } },
  );
  if (result.status !== 0) {
    console.error(result.stderr?.trim() || `psql exited with code ${result.status}`);
    process.exit(1);
  }
  return result.stdout.trim();
}

/** Runs SQL as the superuser, needed only for DROP/CREATE DATABASE. */
function runAsSuper(target, sql) {
  const superPassword = process.env.PGPASSWORD;
  if (!superPassword) {
    console.error('--drop recreates the databases, so PGPASSWORD must hold the PostgreSQL superuser password.');
    process.exit(1);
  }
  const superUser = process.env.PGSUPERUSER ?? 'postgres';
  const result = spawnSync(
    psql,
    ['-v', 'ON_ERROR_STOP=1', '-U', superUser, '-h', target.host, '-p', target.port, '-d', 'postgres', '-t', '-A', '-c', sql],
    { encoding: 'utf8', env: { ...process.env, PGPASSWORD: superPassword, PGCLIENTENCODING: 'UTF8' } },
  );
  if (result.status !== 0) {
    console.error(result.stderr?.trim() || `psql exited with code ${result.status}`);
    process.exit(1);
  }
  return result.stdout.trim();
}

const ident = (value) => `"${String(value).replace(/"/g, '""')}"`;
const literal = (value) => `'${String(value).replace(/'/g, "''")}'`;

async function confirm() {
  if (flags.yes) return true;
  if (!process.stdin.isTTY) {
    console.error('Not an interactive terminal. Re-run with --yes to confirm.');
    process.exit(1);
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(
    `\nThis will ${flags.drop ? 'DROP AND RECREATE' : 'EMPTY'} ${targets.map((t) => `"${t.database}"`).join(' and ')}.\nType "yes" to continue: `,
  );
  rl.close();
  return answer.trim().toLowerCase() === 'yes';
}

if (!(await confirm())) {
  console.log('Cancelled. Nothing was changed.');
  process.exit(0);
}

for (const target of targets) {
  if (flags.drop) {
    // Existing sessions block DROP DATABASE, so they are terminated first.
    runAsSuper(
      target,
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = ${literal(target.database)} AND pid <> pg_backend_pid()`,
    );
    runAsSuper(target, `DROP DATABASE IF EXISTS ${ident(target.database)}`);
    runAsSuper(target, `CREATE DATABASE ${ident(target.database)} OWNER ${ident(target.user)}`);
    runAsSuper(target, `GRANT ALL ON SCHEMA public TO ${ident(target.user)}`);
    console.log(`Dropped and recreated "${target.database}" — run migrations before using it.`);
    continue;
  }

  // Truncate every table the application owns, including Prisma's migration
  // history is deliberately EXCLUDED so the schema stays valid and migrations
  // are not re-applied on the next start.
  const tables = runAsApp(
    target,
    `SELECT string_agg(format('%I.%I', schemaname, tablename), ', ')
     FROM pg_tables
     WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`,
  );

  if (!tables) {
    console.log(`"${target.database}" has no tables — nothing to empty.`);
    continue;
  }

  runAsApp(target, `TRUNCATE TABLE ${tables} RESTART IDENTITY CASCADE`);
  console.log(`Emptied "${target.database}" (schema and migration history kept).`);
}

// Uploaded logos and product images belong to rows that no longer exist.
if (!flags.keepUploads && !flags.testOnly) {
  const uploadRoot = path.resolve(serverRoot, process.env.UPLOAD_DIR ?? './uploads');
  if (existsSync(uploadRoot)) {
    rmSync(uploadRoot, { recursive: true, force: true });
    console.log(`Removed uploaded files in ${uploadRoot}`);
  }
}

console.log('\nDone. Next:');
if (flags.drop) console.log('  npm run db:migrate            # recreate the schema');
console.log('  npm run db:seed:prod          # roles, an administrator, business settings, reference data');
console.log('  npm run db:seed:products      # the sample product catalogue, if you want it');
console.log('  npm run db:seed:dev           # fabricated customers, sales and stock for manual testing');
