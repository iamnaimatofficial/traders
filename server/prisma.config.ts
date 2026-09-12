import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { defineConfig, env } from 'prisma/config';

/**
 * Prisma CLI configuration.
 *
 * Prisma 7 removed `datasource.url` from `schema.prisma`: the schema now
 * describes only the shape of the data, and the connection belongs to tooling
 * config (here) and to the runtime client (`src/config/prisma.ts`), which takes
 * a driver adapter.
 *
 * The whole repository shares one `.env` at the root, and the Prisma CLI
 * discovers config relative to its own working directory rather than running any
 * of our application code, so the root file is loaded explicitly here. Without
 * this, `prisma migrate` reports an unset DATABASE_URL even though the value is
 * plainly there.
 */
const serverRoot = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(serverRoot, '..', '.env'), quiet: true });

/**
 * The connection migrations run over, which is not always the one the app uses.
 *
 * A connection pooler in transaction mode — Neon's `-pooler` endpoint, PgBouncer,
 * Supabase's pooled port — hands each transaction whatever server connection is
 * free. That is exactly right for an application and exactly wrong for a
 * migration: `prisma migrate` takes a session-level advisory lock so two
 * deployments cannot apply the same migration at once, and a lock taken on one
 * connection means nothing to the next statement if it arrives on another. The
 * failure is not a clean error either — it is a migration that appears to hang.
 *
 * So migrations get a direct connection. `DIRECT_DATABASE_URL` sets it
 * explicitly, and if it is absent a pooled Neon host is converted to its direct
 * form, because Neon's two hostnames differ by exactly that one label and
 * pasting the string the dashboard offers first should not be a trap.
 *
 * Nothing is guessed silently: when the URL is rewritten it says so.
 */
function directHost(url: string): string {
  try {
    const parsed = new URL(url);
    if (!parsed.hostname.includes('-pooler.')) return url;
    parsed.hostname = parsed.hostname.replace('-pooler.', '.');
    return parsed.toString();
  } catch {
    // Not a URL this can reason about. Hand it back untouched and let the
    // Prisma CLI produce its own, better, error about it.
    return url;
  }
}

function migrationUrl(): string {
  const explicit = process.env.DIRECT_DATABASE_URL?.trim();
  if (explicit) return explicit;

  const configured = process.env.DATABASE_URL?.trim();
  // Left to Prisma to report: its message for a missing datasource URL is
  // better than anything worth writing here.
  if (!configured) return env('DATABASE_URL');

  const direct = directHost(configured);
  if (direct !== configured) {
    // stderr, not stdout: this is a diagnostic about the run, and the Prisma
    // CLI's own output on stdout is something people pipe and parse.
    console.error(
      'Migrations will use the direct endpoint: a pooled connection cannot hold the advisory lock they need.\n' +
        '  Set DIRECT_DATABASE_URL to choose it yourself.',
    );
  }
  return direct;
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: {
    url: migrationUrl(),
  },
});
