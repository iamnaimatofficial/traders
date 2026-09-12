import { existsSync } from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

/**
 * The same file order the application itself uses, for the scripts that run
 * outside it — Prisma's CLI, the provisioning and reset tools, the connection
 * check. See `src/config/env-files.ts` for the reasoning; this is its plain-JS
 * twin, because these scripts run before anything is compiled.
 *
 * `server/.env` first, the repository root after it as a fallback for checkouts
 * that predate the split, and `override: false` throughout so a value already
 * in the real environment beats both.
 */
export function loadServerEnv(serverRoot) {
  for (const file of [path.join(serverRoot, '.env'), path.join(serverRoot, '..', '.env')]) {
    if (existsSync(file)) dotenv.config({ path: file, override: false });
  }
}
