import { createHash } from 'node:crypto';
import { appendFile, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import type { PrismaClient } from '@prisma/client';
import { passThroughImage, processImage } from './image-pipeline.js';
import type { ProcessedImage } from './image-pipeline.js';
import type { R2Store } from './r2-store.js';
import { isLimitReached } from './r2-usage.js';
import { IMMUTABLE_CACHE_CONTROL, objectKeyFor } from './storage.service.js';
import type { StorageBucket } from './storage.service.js';

/**
 * Moves the pictures that are still local files into R2.
 *
 * Built to be run on a shop's live data, so every choice here is the cautious one:
 *
 *  - Nothing local is ever deleted or moved. Not by this code, not as an option.
 *    The old folder is the backup until a person decides otherwise.
 *  - A row is pointed at R2 only after the object has been read back from R2 and
 *    its bytes hash to what was sent (and, when asked, after the public address
 *    has served the same bytes). Until then the row still names the local file.
 *  - Only the two picture columns of a row are written, and only if the row still
 *    says what it said when it was read. A picture changed in the meantime wins.
 *  - Object names come from the content, so running it again — after a crash, or
 *    just to be sure — finds the work already done instead of repeating it. The
 *    database is the progress record: a row with a key is finished.
 *
 * The functions take what they need as arguments, so the same code runs from the
 * command line and from the tests.
 */

export interface MigrationOptions {
  /** Without this it is a dry run: it reads and reports, and writes nothing. */
  apply: boolean;
  /** The folder that holds `products/` and `business/`: the API's UPLOAD_DIR. */
  sourceDir: string;
  /** Copy the files as they are instead of redrawing them the way new uploads are. */
  keepOriginalBytes: boolean;
  /** Also fetch each picture from its public address and compare. */
  verifyPublic: boolean;
  /** How many times each file is attempted before it is given up on. */
  retries: number;
  limit?: number;
  only?: 'products' | 'business';
  /** One line of JSON is appended here for every picture, as it is dealt with. */
  journalPath?: string;
}

export interface MigrationDeps {
  prisma: PrismaClient;
  /** Null is fine for a dry run, which then cannot say what R2 already holds. */
  store: R2Store | null;
  /** Used for `verifyPublic`. Defaults to the global `fetch`. */
  fetchPublic?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  onEntry?: (entry: EntryResult) => void;
}

export type EntryStatus = 'succeeded' | 'duplicate' | 'failed' | 'skipped' | 'would-migrate';

export interface EntryResult {
  table: 'Product' | 'Business';
  id: string;
  path: string;
  status: EntryStatus;
  reason?: string;
  key?: string;
  bytesBefore?: number;
  bytesAfter?: number;
}

export interface MigrationReport {
  mode: 'dry-run' | 'apply';
  startedAt: string;
  finishedAt: string;
  /**
   * succeeded: uploaded, verified, row updated.
   * duplicate: the same picture was already in R2; verified, row updated.
   * failed: could not be done; the row is untouched; running again retries it.
   * skipped: nothing to do or nothing safe to do, with the reason.
   * would-migrate: a dry run's version of succeeded.
   */
  counts: Record<EntryStatus, number>;
  entries: EntryResult[];
  /** Rows that were already finished before this run. */
  alreadyMigrated: number;
  /** Rows whose local files are byte-for-byte the same file. */
  sharedContent: { sha256: string; ids: string[] }[];
  /** Files in the upload folder that no unfinished row points at. Listed, never uploaded or touched. */
  localFilesNotReferenced: string[];
  totals: { bytesBefore: number; bytesAfter: number };
  /**
   * Present when the run ended before its list did, with why and how many pictures it
   * never got to. Those rows are untouched; running again picks them up.
   */
  stoppedEarly?: { reason: string; notAttempted: number };
}

interface Candidate {
  table: 'Product' | 'Business';
  bucket: 'products' | 'business';
  id: string;
  path: string;
}

const LOCAL_PATH = /^\/uploads\/(products|business)\/([^/\\]+)$/;
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Why a run stopped before the end of its list. Running out of requests is the same on every picture, so it ends the run. */
const ALLOWANCE_USED_UP = 'the monthly allowance of R2 requests is used up; run it again next month, or raise the limits';
const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function withAttempts<T>(attempts: number, sleep: (ms: number) => Promise<void>, task: () => Promise<T>): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= Math.max(1, attempts); attempt += 1) {
    try {
      return await task();
    } catch (error) {
      lastError = error;
      if (isLimitReached(error)) break;
      if (attempt < attempts) await sleep(500 * 2 ** (attempt - 1));
    }
  }
  throw lastError;
}

/** What is wrong with an object in R2, or null when it is as it should be. */
async function checkObject(
  store: R2Store,
  key: string,
  expected: { bytes?: number; sha256?: string; sha256Start?: string },
  fetchPublic?: typeof fetch,
): Promise<string | null> {
  const head = await store.head(key);
  if (!head) return 'the object is not in R2';
  if (expected.bytes !== undefined && head.bytes !== expected.bytes) {
    return `its size differs: expected ${expected.bytes} bytes, R2 has ${head.bytes}`;
  }

  const body = await store.get(key);
  if (!body) return 'the object could not be read back';
  const hash = sha256(body);
  const matches = expected.sha256 ? hash === expected.sha256 : hash.startsWith(expected.sha256Start ?? '');
  if (!matches) return 'its content differs from what was sent';

  if (fetchPublic) {
    const response = await fetchPublic(store.publicUrl(key));
    if (!response.ok) return `the public address answered ${response.status}`;
    if (sha256(Buffer.from(await response.arrayBuffer())) !== hash) return 'the public address serves different content';
  }
  return null;
}

async function findCandidates(options: MigrationOptions, prisma: PrismaClient): Promise<{ candidates: Candidate[]; alreadyMigrated: number }> {
  const candidates: Candidate[] = [];
  let alreadyMigrated = 0;

  if (options.only !== 'business') {
    const rows = await prisma.product.findMany({
      where: { imagePath: { startsWith: '/uploads/' }, imageKey: null },
      select: { id: true, imagePath: true },
      orderBy: { id: 'asc' },
    });
    for (const row of rows) candidates.push({ table: 'Product', bucket: 'products', id: row.id, path: row.imagePath! });
    alreadyMigrated += await prisma.product.count({ where: { imageKey: { not: null } } });
  }

  if (options.only !== 'products') {
    const rows = await prisma.business.findMany({
      where: { logoPath: { startsWith: '/uploads/' }, logoKey: null },
      select: { id: true, logoPath: true },
      orderBy: { id: 'asc' },
    });
    for (const row of rows) candidates.push({ table: 'Business', bucket: 'business', id: row.id, path: row.logoPath! });
    alreadyMigrated += await prisma.business.count({ where: { logoKey: { not: null } } });
  }

  return { candidates, alreadyMigrated };
}

/** Where a row's local file is, refusing anything that is not a plain file name in the right folder. */
function localFileFor(sourceDir: string, candidate: Candidate): string | null {
  const match = LOCAL_PATH.exec(candidate.path);
  if (!match || match[1] !== candidate.bucket || match[2] === '.' || match[2] === '..') return null;
  const folder = path.resolve(sourceDir, candidate.bucket);
  const file = path.resolve(folder, match[2]!);
  return path.dirname(file) === folder ? file : null;
}

/** Points the row at R2 — but only if it still says what it said when it was read. */
async function pointRowAtR2(prisma: PrismaClient, candidate: Candidate, url: string, key: string): Promise<boolean> {
  // Raw SQL, so the row's `updatedAt` is not moved: a migration is not an edit.
  const affected =
    candidate.table === 'Product'
      ? await prisma.$executeRaw`UPDATE "Product" SET "imagePath" = ${url}, "imageKey" = ${key} WHERE "id" = ${candidate.id}::uuid AND "imagePath" = ${candidate.path} AND "imageKey" IS NULL`
      : await prisma.$executeRaw`UPDATE "Business" SET "logoPath" = ${url}, "logoKey" = ${key} WHERE "id" = ${candidate.id}::uuid AND "logoPath" = ${candidate.path} AND "logoKey" IS NULL`;
  return affected === 1;
}

async function filesInFolder(sourceDir: string, bucket: StorageBucket): Promise<string[]> {
  try {
    const entries = await readdir(path.join(sourceDir, bucket), { withFileTypes: true });
    return entries.filter((entry) => entry.isFile() && !entry.name.startsWith('.')).map((entry) => entry.name);
  } catch {
    return [];
  }
}

export async function migrateImages(options: MigrationOptions, deps: MigrationDeps): Promise<MigrationReport> {
  const { prisma, store } = deps;
  const sleep = deps.sleep ?? realSleep;
  const fetchPublic = options.verifyPublic ? (deps.fetchPublic ?? fetch) : undefined;
  if (options.apply && !store) throw new Error('Applying needs R2 to be configured.');

  const startedAt = new Date().toISOString();
  const { candidates: found, alreadyMigrated } = await findCandidates(options, prisma);
  const candidates = options.limit === undefined ? found : found.slice(0, options.limit);

  const entries: EntryResult[] = [];
  const byContent = new Map<string, string[]>();
  const totals = { bytesBefore: 0, bytesAfter: 0 };

  const record = async (entry: EntryResult): Promise<void> => {
    entries.push(entry);
    if (options.apply && options.journalPath) {
      await appendFile(options.journalPath, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
    }
    deps.onEntry?.(entry);
  };

  let stoppedEarly: MigrationReport['stoppedEarly'];
  // A dry run that is refused stops asking R2 and says so on the rest.
  let r2Note: string | undefined;

  for (const [position, candidate] of candidates.entries()) {
    const base = { table: candidate.table, id: candidate.id, path: candidate.path } as const;

    const file = localFileFor(options.sourceDir, candidate);
    if (!file) {
      await record({ ...base, status: 'skipped', reason: 'the stored path is not one this tool can read' });
      continue;
    }

    let original: Buffer;
    try {
      original = await readFile(file);
    } catch (error) {
      const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
      await record({
        ...base,
        status: missing ? 'skipped' : 'failed',
        reason: missing ? 'the local file was not found' : `the local file could not be read: ${reasonOf(error)}`,
      });
      continue;
    }

    const originalHash = sha256(original);
    byContent.set(originalHash, [...(byContent.get(originalHash) ?? []), candidate.id]);

    let image: ProcessedImage;
    try {
      image = options.keepOriginalBytes
        ? await passThroughImage(original)
        : await processImage(original, candidate.bucket === 'business' ? 'logo' : 'product');
    } catch (error) {
      await record({ ...base, status: 'failed', reason: reasonOf(error), bytesBefore: original.byteLength });
      continue;
    }

    const key = objectKeyFor(candidate.bucket, candidate.id, image);
    const sizes = { key, bytesBefore: original.byteLength, bytesAfter: image.buffer.byteLength };

    if (!options.apply) {
      let existing: { bytes: number } | null = null;
      let note = r2Note;
      if (store && !r2Note) {
        try {
          existing = await store.head(key);
        } catch (error) {
          note = `R2 could not be checked: ${reasonOf(error)}`;
          if (isLimitReached(error)) r2Note = note;
        }
      }
      const present = existing?.bytes === image.buffer.byteLength;
      await record({
        ...base,
        ...sizes,
        status: present ? 'duplicate' : 'would-migrate',
        ...(present ? { reason: 'already in R2; only the row would be updated' } : note ? { reason: note } : {}),
      });
      totals.bytesBefore += sizes.bytesBefore;
      totals.bytesAfter += sizes.bytesAfter;
      continue;
    }

    try {
      const { existed } = await withAttempts(options.retries, sleep, async () => {
        const existing = await store!.head(key);
        const already = existing?.bytes === image.buffer.byteLength;
        if (!already) {
          await store!.put(key, image.buffer, { contentType: image.contentType, cacheControl: IMMUTABLE_CACHE_CONTROL });
        }
        const problem = await checkObject(store!, key, { bytes: image.buffer.byteLength, sha256: image.sha256 }, fetchPublic);
        if (problem) throw new Error(problem);
        return { existed: already };
      });

      const updated = await pointRowAtR2(prisma, candidate, store!.publicUrl(key), key);
      if (!updated) {
        await record({ ...base, ...sizes, status: 'skipped', reason: 'the row changed while its picture was being copied, so it was left as it is' });
        continue;
      }
      await record({ ...base, ...sizes, status: existed ? 'duplicate' : 'succeeded', ...(existed ? { reason: 'already in R2' } : {}) });
      totals.bytesBefore += sizes.bytesBefore;
      totals.bytesAfter += sizes.bytesAfter;
    } catch (error) {
      await record({ ...base, ...sizes, status: 'failed', reason: reasonOf(error) });
      if (isLimitReached(error)) {
        stoppedEarly = { reason: ALLOWANCE_USED_UP, notAttempted: candidates.length - position - 1 };
        break;
      }
    }
  }

  // Files nothing points at: reported so a person can decide, never uploaded or touched.
  const referenced = new Set(found.map((candidate) => `${candidate.bucket}/${LOCAL_PATH.exec(candidate.path)?.[2] ?? ''}`));
  const localFilesNotReferenced: string[] = [];
  for (const bucket of ['products', 'business'] as const) {
    if (options.only && options.only !== bucket) continue;
    for (const name of await filesInFolder(options.sourceDir, bucket)) {
      if (!referenced.has(`${bucket}/${name}`)) localFilesNotReferenced.push(`${bucket}/${name}`);
    }
  }

  const counts: Record<EntryStatus, number> = { succeeded: 0, duplicate: 0, failed: 0, skipped: 0, 'would-migrate': 0 };
  for (const entry of entries) counts[entry.status] += 1;

  return {
    mode: options.apply ? 'apply' : 'dry-run',
    startedAt,
    finishedAt: new Date().toISOString(),
    counts,
    entries,
    alreadyMigrated,
    sharedContent: [...byContent.entries()]
      .filter(([, ids]) => ids.length > 1)
      .map(([hash, ids]) => ({ sha256: hash, ids })),
    localFilesNotReferenced: localFilesNotReferenced.sort(),
    totals,
    ...(stoppedEarly ? { stoppedEarly } : {}),
  };
}

export interface VerifyReport {
  checked: number;
  problems: { table: string; id: string; key: string; reason: string }[];
  /** Present when the check ended early: those pictures were not checked, which is not the same as being fine. */
  stoppedEarly?: { reason: string; notChecked: number };
}

/**
 * Re-checks every picture the database says is in R2: it is there, and its bytes
 * still hash to the name it was given. Run it after a migration, and again before
 * deciding that the local folder can go.
 */
export async function verifyMigrated(deps: MigrationDeps, options: { verifyPublic: boolean }): Promise<VerifyReport> {
  const { prisma, store } = deps;
  if (!store) throw new Error('Verifying needs R2 to be configured.');
  const fetchPublic = options.verifyPublic ? (deps.fetchPublic ?? fetch) : undefined;

  const rows: { table: string; id: string; key: string }[] = [
    ...(await prisma.product.findMany({ where: { imageKey: { not: null } }, select: { id: true, imageKey: true }, orderBy: { id: 'asc' } })).map(
      (row) => ({ table: 'Product', id: row.id, key: row.imageKey! }),
    ),
    ...(await prisma.business.findMany({ where: { logoKey: { not: null } }, select: { id: true, logoKey: true }, orderBy: { id: 'asc' } })).map(
      (row) => ({ table: 'Business', id: row.id, key: row.logoKey! }),
    ),
  ];

  const problems: VerifyReport['problems'] = [];
  let stoppedEarly: VerifyReport['stoppedEarly'];
  for (const [position, row] of rows.entries()) {
    const name = /([0-9a-f]{12})\.[a-z]+$/.exec(row.key)?.[1];
    if (!name) {
      problems.push({ ...row, reason: 'the key is not in the form this tool writes' });
      continue;
    }
    try {
      const problem = await checkObject(store, row.key, { sha256Start: name }, fetchPublic);
      if (problem) problems.push({ ...row, reason: problem });
    } catch (error) {
      if (isLimitReached(error)) {
        stoppedEarly = { reason: ALLOWANCE_USED_UP, notChecked: rows.length - position };
        break;
      }
      problems.push({ ...row, reason: reasonOf(error) });
    }
  }
  return { checked: rows.length, problems, ...(stoppedEarly ? { stoppedEarly } : {}) };
}
