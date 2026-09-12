#!/usr/bin/env node
/**
 * Answers one question: can this machine reach the database in `.env`, and is
 * it in a state the application can start against?
 *
 * It exists because every other way of finding out is indirect. `npm run dev`
 * fails with a stack trace that says `ECONNREFUSED` and nothing about which of
 * the six possible causes it was; `prisma migrate status` needs migrations to
 * already be reachable to say anything useful. This connects the way the
 * application does, reports what it found, and names the fix when it fails.
 *
 *   npm run db:check
 *   npm run db:check -- --test    # check TEST_DATABASE_URL instead
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import pg from 'pg';

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envPath = path.join(serverRoot, '..', '.env');
if (existsSync(envPath)) dotenv.config({ path: envPath, override: false });

const useTest = process.argv.includes('--test');
const variable = useTest ? 'TEST_DATABASE_URL' : 'DATABASE_URL';
const url = process.env[variable]?.trim();

/** Never print a password, not even to a terminal the operator owns. */
function redact(value) {
  try {
    const parsed = new URL(value);
    if (parsed.password) parsed.password = '***';
    return parsed.toString();
  } catch {
    return value.replace(/:[^:@/]*@/, ':***@');
  }
}

function fail(headline, ...advice) {
  console.error(`\n  ✖ ${headline}\n`);
  for (const line of advice) console.error(`    ${line}`);
  console.error('');
  process.exitCode = 1;
}

if (!url) {
  fail(
    `${variable} is not set.`,
    'Copy .env.example to .env and paste a connection string into it.',
    'Local:  postgresql://naimat:PASSWORD@localhost:5432/naimat_traders?schema=public',
    'Neon:   the string from the Neon dashboard, exactly as it is offered.',
  );
  process.exit();
}

let host = '(unparseable)';
let pooled = false;
try {
  const parsed = new URL(url);
  host = parsed.hostname;
  // Neon names its pooled endpoint this way; PgBouncer in front of anything
  // else is invisible from the URL, which is why this is a hint and not a test.
  pooled = host.includes('-pooler.');
} catch {
  /* Reported by the connection attempt below, with a better message. */
}

console.log(`\n  Checking ${variable}`);
console.log(`  ${redact(url)}\n`);

const client = new pg.Client({
  connectionString: url,
  // A connection that is going to fail should fail while somebody is watching.
  // The default is no timeout at all, which on a wrong host looks like a hang.
  connectionTimeoutMillis: 15_000,
  statement_timeout: 15_000,
});

const startedAt = Date.now();

try {
  await client.connect();
  const connectedIn = Date.now() - startedAt;

  const { rows: [server] } = await client.query(
    `SELECT current_database() AS database,
            current_user       AS "user",
            version()          AS version`,
  );

  // `pg_stat_ssl` is standard from PostgreSQL 9.5 and present on Neon. Wrapped
  // anyway: a managed provider may restrict it, and not knowing whether TLS is
  // on is not a reason to fail a check that has already connected.
  let encrypted = null;
  try {
    const { rows } = await client.query(
      'SELECT ssl, version FROM pg_stat_ssl WHERE pid = pg_backend_pid()',
    );
    encrypted = rows[0] ?? null;
  } catch {
    /* Left null and reported as unknown. */
  }

  const { rows: [applied] } = await client.query(`
    SELECT COUNT(*)::int AS count
    FROM information_schema.tables
    WHERE table_schema = current_schema() AND table_name = '_prisma_migrations'
  `);

  let migrations = null;
  if (applied.count > 0) {
    const { rows } = await client.query(`
      SELECT COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE finished_at IS NULL)::int AS unfinished,
             MAX(migration_name) AS latest
      FROM "_prisma_migrations"
    `);
    migrations = rows[0];
  }

  console.log(`  ✔ Connected in ${connectedIn} ms`);
  console.log(`    Database   ${server.database}  (as ${server.user})`);
  console.log(`    Server     ${String(server.version).split(' ').slice(0, 2).join(' ')}`);
  console.log(
    `    Encrypted  ${
      encrypted === null ? 'unknown' : encrypted.ssl ? `yes — ${encrypted.version}` : 'NO — traffic is in clear text'
    }`,
  );

  if (!migrations) {
    console.log('    Migrations none applied yet — run: npm run db:deploy');
  } else if (migrations.unfinished > 0) {
    console.log(`    Migrations ${migrations.total} recorded, ${migrations.unfinished} did not finish`);
  } else {
    console.log(`    Migrations ${migrations.total} applied, latest ${migrations.latest}`);
  }

  if (pooled) {
    console.log(
      '\n    Note: this is a pooled endpoint. The application is happy with it;\n' +
        '    migrations are sent to the direct endpoint automatically, and\n' +
        '    DIRECT_DATABASE_URL overrides that if your provider differs.',
    );
  }

  if (encrypted && encrypted.ssl === false && host !== 'localhost' && host !== '127.0.0.1') {
    console.log(
      '\n    Warning: connected without TLS to a remote host. Add ?sslmode=verify-full\n' +
        '    to the connection string.',
    );
  }

  console.log('');
} catch (error) {
  const code = error?.code;
  const advice = {
    ECONNREFUSED: [
      'Nothing is listening there.',
      'Local: is PostgreSQL running?  Neon: check the host is copied in full.',
    ],
    ENOTFOUND: ['That host does not resolve. Check the hostname for a typo.'],
    ETIMEDOUT: ['The host did not answer. A firewall between here and it is the usual cause.'],
    // Neon resolves every `*.neon.tech` name, so a mistyped endpoint never
    // reaches DNS — its proxy answers, and it answers with this. Which means
    // this code covers two quite different mistakes and has to say so.
    '28P01': [
      'The server rejected these credentials.',
      'Check the password — and on Neon, check the host too: a mistyped or',
      'deleted endpoint is refused here rather than failing to resolve.',
    ],
    '3D000': ['That database does not exist on the server.', 'Local: npm run db:provision'],
    '28000': ['The server refused this user or this connection type.'],
  }[code] ?? [error?.message ?? String(error)];

  fail(`Could not connect${code ? ` (${code})` : ''}.`, ...advice);
} finally {
  await client.end().catch(() => {
    /* Already gone; nothing to close. */
  });
}
