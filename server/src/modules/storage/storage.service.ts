import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { AppError, unprocessable } from '../../utils/app-error.js';
import { NOT_VALID_IMAGE_MESSAGE, detectFormat, processImage } from './image-pipeline.js';
import type { DetectedFormat, ImageProfile, ProcessedImage } from './image-pipeline.js';
import { objectCache } from './object-cache.js';
import { r2Store } from './r2-store.js';

/**
 * Storage abstraction.
 *
 * Business services never touch the filesystem or the object store directly:
 * they hand a buffer to `storeFile` and receive back a public URL. Where it
 * goes depends on `STORAGE_DRIVER`:
 *
 *   local     the disk under `UPLOAD_DIR`, as it always has been. The URL is a
 *             path the API itself serves (`/uploads/<bucket>/<file>`).
 *   r2        Cloudflare R2. The picture is checked and redrawn first (see
 *             image-pipeline.ts), named by its owner and its content, and the
 *             URL is its address on the public media domain.
 *   readonly  nowhere: uploads are refused.
 *
 * Rows written before R2 keep their `/uploads/...` path and a null key, and keep
 * working: reading them still goes to the disk, and nothing here ever deletes a
 * local file while the driver is `r2`.
 */

/** Logical buckets. Each maps to a subdirectory under the upload root. */
export type StorageBucket = 'business' | 'products' | 'invoices' | 'users' | 'banners';

export interface StoredFile {
  /** Where a browser fetches it: an API path such as `/uploads/business/<uuid>.png`, or an R2 public URL. */
  url: string;
  /** Bucket-relative file name on disk; the whole object key on R2. Used to delete or replace it. */
  key: string;
  bytes: number;
  /** The R2 object key to record on the row; null for a local file, which the row keeps no key for. */
  objectKey: string | null;
  /**
   * Whether this call wrote the file. False when R2 already held the identical
   * picture for this owner — which a row may well still be using, so a rollback
   * must leave it alone.
   */
  created: boolean;
}

/** What a row remembers about a stored picture. */
export interface StoredRef {
  url: string | null;
  key: string | null;
}

export interface StoreFileInput {
  bucket: StorageBucket;
  buffer: Buffer;
  mimeType: string;
  /** Hard ceiling enforced after the upload middleware's own limit. */
  maxBytes: number;
  /** Accepted MIME types mapped to the extension written to disk. */
  allowedTypes: Readonly<Record<string, string>>;
  /** Whose picture it is: the product or business id. Required on R2, where it is part of the key. */
  ownerId?: string;
}

export const IMAGE_TYPES = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
} as const;

const PUBLIC_PREFIX = '/uploads';

function bucketDirectory(bucket: StorageBucket): string {
  return path.join(env.UPLOAD_ROOT, bucket);
}

/**
 * Resolves a bucket-relative name to an absolute path, refusing anything that
 * escapes the bucket. Filenames are generated server-side, but the check stays
 * so a future caller-supplied name cannot become a path-traversal hole.
 */
function resolveInsideBucket(bucket: StorageBucket, name: string): string {
  const directory = bucketDirectory(bucket);
  const target = path.resolve(directory, name);
  const withinBucket = target === directory || target.startsWith(directory + path.sep);
  if (!withinBucket) {
    throw unprocessable('The requested file path is not allowed.');
  }
  return target;
}

const EXTENSION_BY_FORMAT: Record<DetectedFormat, string> = { png: '.png', jpeg: '.jpg', webp: '.webp' };
const MIME_BY_FORMAT: Record<DetectedFormat, string> = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' };

/** Everything stored on R2 is named by its content, so it can be cached for good. */
export const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';

/** Which redrawing a bucket's pictures get. */
function profileFor(bucket: StorageBucket): ImageProfile {
  if (bucket === 'business') return 'logo';
  if (bucket === 'products') return 'product';
  if (bucket === 'users') return 'avatar';
  if (bucket === 'banners') return 'banner';
  throw new Error(`The ${bucket} bucket does not hold pictures.`);
}

/** The R2 key of a processed picture: its owner, then the start of its hash. */
export function objectKeyFor(bucket: StorageBucket, ownerId: string, image: ProcessedImage): string {
  const name = image.sha256.slice(0, 12);
  return bucket === 'business'
    ? `${bucket}/${ownerId}/logo-${name}${image.extension}`
    : `${bucket}/${ownerId}/${name}${image.extension}`;
}

export async function storeFile(input: StoreFileInput): Promise<StoredFile> {
  // Checked first, so a platform that cannot keep the file says so plainly
  // rather than validating the upload and then failing on the write with an
  // EROFS that reaches the user as "something went wrong".
  if (env.STORAGE_DRIVER === 'readonly') {
    throw new AppError(
      501,
      'STORAGE_READ_ONLY',
      'Uploads are turned off on this deployment: its filesystem does not keep files between requests. ' +
        'The default logo is used on documents instead.',
    );
  }

  const declaredExtension = input.allowedTypes[input.mimeType];
  if (!declaredExtension) {
    const readable = Object.keys(input.allowedTypes)
      .map((type) => type.replace('image/', '').toUpperCase())
      .join(', ');
    throw unprocessable(`Unsupported file type. Allowed formats: ${readable}.`);
  }

  if (input.buffer.byteLength === 0) {
    throw unprocessable('The uploaded file is empty.');
  }

  if (input.buffer.byteLength > input.maxBytes) {
    const limitMb = (input.maxBytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '');
    throw unprocessable(`The file must be smaller than ${limitMb} MB.`);
  }

  return env.STORAGE_DRIVER === 'r2' ? storeInR2(input) : storeOnDisk(input);
}

async function storeOnDisk(input: StoreFileInput): Promise<StoredFile> {
  // The declared type is only the browser's claim. The first bytes say what the
  // file is, and the file is named after that.
  const format = detectFormat(input.buffer);
  if (!format || !input.allowedTypes[MIME_BY_FORMAT[format]]) throw unprocessable(NOT_VALID_IMAGE_MESSAGE);

  const filename = `${randomUUID()}${EXTENSION_BY_FORMAT[format]}`;
  const directory = bucketDirectory(input.bucket);
  const target = resolveInsideBucket(input.bucket, filename);

  await mkdir(directory, { recursive: true });
  await writeFile(target, input.buffer, { flag: 'wx' });

  return {
    url: `${PUBLIC_PREFIX}/${input.bucket}/${filename}`,
    key: filename,
    bytes: input.buffer.byteLength,
    objectKey: null,
    created: true,
  };
}

async function storeInR2(input: StoreFileInput): Promise<StoredFile> {
  const store = r2Store();
  if (!store) throw new Error('STORAGE_DRIVER is r2 but R2 is not configured.');
  if (!input.ownerId) throw new Error('storeFile needs an ownerId when the driver is r2: it is part of the key.');

  const image = await processImage(input.buffer, profileFor(input.bucket));
  const key = objectKeyFor(input.bucket, input.ownerId, image);

  // The same picture for the same owner has the same key: if it is already
  // there, it is not written again.
  const existing = await store.head(key);
  const created = !existing || existing.bytes !== image.buffer.byteLength;
  if (created) {
    await store.put(key, image.buffer, { contentType: image.contentType, cacheControl: IMMUTABLE_CACHE_CONTROL });
  }

  return { url: store.publicUrl(key), key, bytes: image.buffer.byteLength, objectKey: key, created };
}

/**
 * Best-effort removal of a previously stored file. Failures are logged but not
 * thrown: a stale file on disk must never fail the business operation that
 * replaced it.
 */
export async function deleteFile(bucket: StorageBucket, key: string): Promise<void> {
  if (env.STORAGE_DRIVER === 'readonly') return;
  try {
    await rm(resolveInsideBucket(bucket, key), { force: true });
  } catch (error) {
    logger.warn({ err: error, bucket, key }, 'Could not remove stored file');
  }
}

/** An R2 key that really belongs to this owner in this bucket, and is a plain file name beneath it. */
function isOwnKey(bucket: StorageBucket, ownerId: string, key: string): boolean {
  const prefix = `${bucket}/${ownerId}/`;
  return key.startsWith(prefix) && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(key.slice(prefix.length));
}

/**
 * Removes the picture a row used to have, once the row no longer points at it.
 *
 * Never throws: a stale object must not fail the operation that replaced it.
 * Deletion goes by the key the row stored, and only when that key is a file of
 * this owner in this bucket — a key read from the database is still input. `keep`
 * is the key just written; replacing a picture with the same picture removes
 * nothing. A legacy local file is removed only when the driver is `local`.
 */
export async function releaseStored(
  bucket: StorageBucket,
  ownerId: string,
  previous: StoredRef,
  keep?: string,
): Promise<void> {
  try {
    if (previous.key) {
      if (previous.key === keep) return;
      if (!isOwnKey(bucket, ownerId, previous.key)) {
        logger.warn({ bucket, ownerId, key: previous.key }, 'Not removing a stored key that does not belong to this record');
        return;
      }
      const store = r2Store();
      if (!store) {
        logger.warn({ bucket, key: previous.key }, 'R2 is not configured, so the old picture was left in place');
        return;
      }
      await store.remove(previous.key);
      return;
    }

    if (env.STORAGE_DRIVER !== 'local') return;
    const localKey = keyFromUrl(bucket, previous.url);
    if (localKey && localKey !== keep) await deleteFile(bucket, localKey);
  } catch (error) {
    logger.warn({ err: error, bucket, key: previous.key }, 'Could not remove the previous stored picture');
  }
}

/** Takes back what a failed save had just written. Does nothing for a picture that was already there. */
export async function discardStored(bucket: StorageBucket, ownerId: string, stored: StoredFile): Promise<void> {
  if (!stored.created) return;
  if (stored.objectKey) await releaseStored(bucket, ownerId, { url: null, key: stored.objectKey });
  else await deleteFile(bucket, stored.key);
}

/** Whether this deployment can keep an uploaded file at all. */
export function uploadsEnabled(): boolean {
  return env.STORAGE_DRIVER !== 'readonly';
}

/** Extracts the bucket-relative key from a public URL produced by `storeFile`. */
export function keyFromUrl(bucket: StorageBucket, url: string | null | undefined): string | null {
  if (!url) return null;
  const prefix = `${PUBLIC_PREFIX}/${bucket}/`;
  if (!url.startsWith(prefix)) return null;
  const key = url.slice(prefix.length);
  return key.includes('/') || key.includes('\\') ? null : key;
}

/**
 * Reads a previously stored file back into memory.
 *
 * Document rendering needs the business logo as bytes, and going through the
 * abstraction keeps the renderer free of filesystem paths — the same call works
 * unchanged when this bucket moves to object storage. A missing file returns
 * null rather than throwing: a logo deleted from disk should degrade to a
 * document without a logo, not to a failed download.
 */
export async function readStoredFile(bucket: StorageBucket, key: string): Promise<Buffer | null> {
  try {
    return await readFile(resolveInsideBucket(bucket, key));
  } catch (error) {
    logger.warn({ err: error, bucket, key }, 'Could not read stored file');
    return null;
  }
}

/** The last few pictures read from R2. Their names are their content, so they can never be stale. */
const IMAGE_MEMORY_LIMIT = 4;
const recentImages = new Map<string, Buffer>();

function remember(key: string, bytes: Buffer): void {
  recentImages.set(key, bytes);
  if (recentImages.size > IMAGE_MEMORY_LIMIT) recentImages.delete(recentImages.keys().next().value as string);
}

/**
 * A stored picture's bytes, wherever it lives: R2 for a row with a key, the disk
 * for a legacy row. Null when it cannot be read — documents then print without
 * it or with the bundled logo, instead of failing.
 *
 * A picture from R2 is looked for in memory, then in this machine's own copy (see
 * object-cache.ts), and only then asked of R2 — which is counted against the month's
 * allowance, and which a copy on disk makes unnecessary after the first read.
 */
export async function readStoredImage(bucket: StorageBucket, ref: StoredRef): Promise<Buffer | null> {
  if (ref.key) {
    const remembered = recentImages.get(ref.key);
    if (remembered) return remembered;

    const kept = await objectCache()?.get(ref.key);
    if (kept) {
      remember(ref.key, kept);
      return kept;
    }

    const store = r2Store();
    if (!store) {
      logger.warn({ bucket, key: ref.key }, 'R2 is not configured, so the stored picture could not be read');
      return null;
    }
    try {
      const bytes = await store.get(ref.key);
      if (!bytes) {
        logger.warn({ bucket, key: ref.key }, 'The stored picture is not in R2');
        return null;
      }
      remember(ref.key, bytes);
      await objectCache()?.put(ref.key, bytes);
      return bytes;
    } catch {
      // The store has already logged why.
      return null;
    }
  }

  const localKey = keyFromUrl(bucket, ref.url);
  return localKey ? readStoredFile(bucket, localKey) : null;
}

export async function ensureStorageReady(): Promise<void> {
  // Nothing to prepare, and nowhere to prepare it: creating these directories
  // is the first thing that fails on a read-only filesystem, and it fails at
  // boot, which would take the whole API down rather than one feature.
  if (env.STORAGE_DRIVER === 'readonly') {
    logger.info('Storage is read-only: uploads are disabled and documents use the bundled default logo.');
    return;
  }

  // Local files for rows that predate R2 still need their folders to be there.
  if (env.STORAGE_DRIVER === 'r2') {
    logger.info('Uploads go to Cloudflare R2; existing local files are still served from UPLOAD_DIR.');
  }

  const buckets: StorageBucket[] = ['business', 'products', 'invoices', 'users', 'banners'];
  await Promise.all(buckets.map((bucket) => mkdir(bucketDirectory(bucket), { recursive: true })));
}

/**
 * The logo shipped with the API, used when the shop has not uploaded one.
 *
 * Documents had no letterhead mark at all until a logo was uploaded, which on a
 * deployment that cannot accept uploads means never. The file travels with the
 * server rather than the browser bundle: the PDF renderer needs the bytes, and
 * putting it in the web app's assets would ship it to every visitor for a
 * picture only the server draws.
 *
 * Read once and kept. It is the same bytes on every invoice, and re-reading it
 * per document would be a filesystem hit per download.
 *
 * The file is deliberately small — 400 px wide, drawn into a 46 pt box, so
 * still over 600 dpi in print. pdfkit re-encodes the raw pixels into every
 * document it draws, so the source resolution is paid for on every download:
 * the original 1093 px artwork added 792 KB to each invoice, this adds 126 KB.
 * Replacing it with a larger export will quietly make every download heavier.
 */
let cachedDefaultLogo: Buffer | null | undefined;

export async function defaultLogo(): Promise<Buffer | null> {
  if (cachedDefaultLogo !== undefined) return cachedDefaultLogo;
  try {
    cachedDefaultLogo = await readFile(path.join(env.paths.serverRoot, 'assets', 'logo.png'));
  } catch (error) {
    // Not fatal: a document without a logo is still a correct document.
    logger.warn({ err: error }, 'Default logo is missing; documents will print without one');
    cachedDefaultLogo = null;
  }
  return cachedDefaultLogo;
}
