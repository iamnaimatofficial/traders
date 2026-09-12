import { existsSync } from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

/**
 * Where the API looks for its configuration, and in what order.
 *
 * `server/.env` is the real answer. The repository root is still read after it,
 * because until recently one file at the root served both workspaces and a
 * checkout that predates the split should keep working rather than fail with a
 * confusing "DATABASE_URL is required" on a machine where the value is plainly
 * there.
 *
 * Order is precedence, and `override: false` is what makes that true: dotenv
 * never replaces a value already present, so the first file to define a key
 * wins — and the real process environment, set before any of this runs, beats
 * both. That last part is what a deployment depends on. Render and Docker
 * inject variables directly, and a stray `.env` that got copied into an image
 * must never be able to shadow them.
 *
 * Split because the two workspaces deploy to different places now. The API's
 * secrets have no business sitting in the file the web app's build reads, and
 * `JWT_SECRET` in a directory Vercel uploads is a mistake waiting for someone
 * to make it.
 */
export function loadServerEnv(serverRoot: string): void {
  const candidates = [
    path.join(serverRoot, '.env'),
    // The pre-split location. Kept as a fallback, not as a recommendation.
    path.join(serverRoot, '..', '.env'),
  ];

  for (const file of candidates) {
    if (existsSync(file)) dotenv.config({ path: file, override: false });
  }
}
