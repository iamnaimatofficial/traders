#!/usr/bin/env node
/**
 * One-time local database provisioning.
 *
 * Creates the application role and the development/test databases named in
 * DATABASE_URL and TEST_DATABASE_URL, then leaves migrations to Prisma. Run it
 * once per machine:
 *
 *   PGPASSWORD=<postgres-password> npm run db:provision
 *   npm run db:migrate -w server
 *
 * Superuser credentials are read from the environment and never persisted.
 * On a production server the DBA creates the role and database instead; this
 * script refuses to run when NODE_ENV=production.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
dotenv.config({ path: path.join(repositoryRoot, '.env'), override: false });

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to provision databases with NODE_ENV=production.');
  process.exit(1);
}

const SUPERUSER = process.env.PGSUPERUSER ?? 'postgres';
const SUPERPASSWORD = process.env.PGPASSWORD;
const HOST = process.env.PGHOST ?? 'localhost';
const PORT = process.env.PGPORT ?? '5432';

if (!SUPERPASSWORD) {
  console.error('Set PGPASSWORD to the PostgreSQL superuser password before running this script.');
  process.exit(1);
}

/** Locates psql on PATH, falling back to the default Windows install layout. */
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

/** Pulls role, password and database name out of a connection string. */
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
  if (!database) {
    console.error(`${label} does not name a database.`);
    process.exit(1);
  }
  return {
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database,
  };
}

function run(sql, database = 'postgres') {
  const result = spawnSync(
    psql,
    ['-v', 'ON_ERROR_STOP=1', '-U', SUPERUSER, '-h', HOST, '-p', PORT, '-d', database, '-t', '-A', '-c', sql],
    { encoding: 'utf8', env: { ...process.env, PGPASSWORD: SUPERPASSWORD, PGCLIENTENCODING: 'UTF8' } },
  );
  if (result.status !== 0) {
    console.error(result.stderr?.trim() || `psql exited with code ${result.status}`);
    process.exit(1);
  }
  return result.stdout.trim();
}

/** Escapes a value for a single-quoted SQL literal. */
const literal = (value) => `'${String(value).replace(/'/g, "''")}'`;
/** Escapes an identifier for a double-quoted SQL name. */
const ident = (value) => `"${String(value).replace(/"/g, '""')}"`;

const dev = parseUrl(process.env.DATABASE_URL, 'DATABASE_URL');
const test = parseUrl(process.env.TEST_DATABASE_URL, 'TEST_DATABASE_URL');

if (!dev) {
  console.error('DATABASE_URL is not set. Copy .env.example to .env first.');
  process.exit(1);
}

// Role — created if missing, password synchronised either way so the value in
// .env is always the one that works.
const roleExists = run(`SELECT 1 FROM pg_roles WHERE rolname = ${literal(dev.user)}`) === '1';
// CREATEDB is required by `prisma migrate dev`, which builds a throwaway shadow
// database to diff the schema against. Without it, creating a migration fails
// with "permission denied to create database". Applying existing migrations
// (`db:deploy`) does not need it, but a developer machine does.
if (roleExists) {
  run(`ALTER ROLE ${ident(dev.user)} WITH LOGIN CREATEDB PASSWORD ${literal(dev.password)}`);
  console.log(`Role "${dev.user}" already existed; password and CREATEDB synchronised.`);
} else {
  run(`CREATE ROLE ${ident(dev.user)} WITH LOGIN CREATEDB PASSWORD ${literal(dev.password)}`);
  console.log(`Created role "${dev.user}" with CREATEDB.`);
}

for (const target of [dev, test].filter(Boolean)) {
  const exists = run(`SELECT 1 FROM pg_database WHERE datname = ${literal(target.database)}`) === '1';
  if (exists) {
    console.log(`Database "${target.database}" already exists.`);
  } else {
    run(`CREATE DATABASE ${ident(target.database)} OWNER ${ident(target.user)}`);
    console.log(`Created database "${target.database}".`);
  }
  // Prisma needs to create and drop objects in the public schema.
  run(`GRANT ALL ON SCHEMA public TO ${ident(target.user)}`, target.database);
  run(`ALTER SCHEMA public OWNER TO ${ident(target.user)}`, target.database);
}

console.log('\nProvisioning complete. Next:');
console.log('  npm run db:migrate -w server     # apply migrations');
console.log('  npm run db:seed:prod -w server   # starting data and the first administrator');
