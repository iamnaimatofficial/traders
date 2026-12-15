import { mkdir, readFile, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';

/**
 * A copy, on this machine's disk, of objects the server has read from R2.
 *
 * An R2 object's name is its content (see `objectKeyFor`), so a copy can never be
 * stale: the same name is always the same bytes. That makes this the simplest kind of
 * cache — nothing to invalidate, only a size to keep in bounds. Keeping the copy means
 * the server asks R2 for a picture once, not once per restart or per process, and that a
 * document can still be drawn with its real logo when R2 cannot be reached or this
 * month's request allowance is used up.
 *
 * It is a convenience and never a requirement: any problem with the disk makes it an
 * empty cache, not an error, and a name that is not an object name is ignored.
 */

export interface ObjectCache {
  /** The kept bytes, or null when there are none (or the cache cannot be read). */
  get(key: string): Promise<Buffer | null>;
  /** Keeps the bytes. Never throws. */
  put(key: string, bytes: Buffer): Promise<void>;
}

export interface ObjectCacheOptions {
  /** Past this much, the object used longest ago is let go. */
  maxBytes?: number;
}

const DEFAULT_MAX_BYTES = 64 * 1024 * 1024;

/** An object name: two to four plain segments, none starting with a dot, so no `..` and no hidden file. */
const SEGMENT = '[A-Za-z0-9][A-Za-z0-9._-]*';
const OBJECT_NAME = new RegExp(`^${SEGMENT}(?:/${SEGMENT}){1,3}$`);

function locate(dir: string, key: string): string | null {
  if (!OBJECT_NAME.test(key)) return null;
  const target = path.resolve(dir, ...key.split('/'));
  return target.startsWith(path.resolve(dir) + path.sep) ? target : null;
}

async function filesUnder(root: string): Promise<{ file: string; bytes: number; used: number }[]> {
  const found: { file: string; bytes: number; used: number }[] = [];
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) {
      found.push(...(await filesUnder(full)));
    } else {
      try {
        const info = await stat(full);
        found.push({ file: full, bytes: info.size, used: info.mtimeMs });
      } catch {
        // Gone since it was listed.
      }
    }
  }
  return found;
}

/** The copy this process uses: null when R2 is not set up or the copy is turned off. */
let shared: ObjectCache | null | undefined;
export function objectCache(): ObjectCache | null {
  if (shared === undefined) {
    shared = env.R2?.cache ? createObjectCache(env.R2.cache.dir, { maxBytes: env.R2.cache.maxBytes }) : null;
  }
  return shared;
}

export function createObjectCache(dir: string, options: ObjectCacheOptions = {}): ObjectCache {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  // Bytes added since the folder was last measured. Measuring walks the folder, so it is
  // done only after a tenth of the limit has been added, not on every write.
  let addedSinceMeasured = Number.POSITIVE_INFINITY;

  async function trim(keep: string): Promise<void> {
    const files = await filesUnder(dir);
    let total = files.reduce((sum, file) => sum + file.bytes, 0);
    addedSinceMeasured = 0;
    if (total <= maxBytes) return;
    // Oldest use first. The object just given is never let go, even if it alone is too big.
    for (const file of files.sort((a, b) => a.used - b.used)) {
      if (total <= maxBytes) break;
      if (file.file === keep) continue;
      await rm(file.file, { force: true });
      total -= file.bytes;
    }
  }

  return {
    async get(key) {
      const target = locate(dir, key);
      if (!target) return null;
      try {
        const bytes = await readFile(target);
        // Reading counts as using it: what is looked at often is what is kept.
        const now = new Date();
        await utimes(target, now, now).catch(() => undefined);
        return bytes;
      } catch {
        return null;
      }
    },

    async put(key, bytes) {
      const target = locate(dir, key);
      if (!target) return;
      // Written beside its place and moved into it, so a reader never sees half a file.
      const partial = `${target}.${randomUUID()}.partial`;
      try {
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(partial, bytes);
        await rename(partial, target);
        addedSinceMeasured += bytes.byteLength;
        if (addedSinceMeasured > maxBytes / 10) await trim(target);
      } catch (error) {
        await rm(partial, { force: true }).catch(() => undefined);
        logger.debug({ err: error, key }, 'Could not keep a copy of the object on disk');
      }
    },
  };
}
