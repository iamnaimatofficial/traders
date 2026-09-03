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

export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: {
    url: env('DATABASE_URL'),
  },
});
