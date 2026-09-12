import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { AppError, unprocessable } from '../../utils/app-error.js';

/**
 * Storage abstraction.
 *
 * Business services never touch the filesystem directly: they hand a buffer to
 * `storeFile` and receive back a public URL path. The MVP writes to the local
 * disk under `UPLOAD_DIR`; replacing that with object storage later means
 * changing only this file.
 */

/** Logical buckets. Each maps to a subdirectory under the upload root. */
export type StorageBucket = 'business' | 'products' | 'invoices';

export interface StoredFile {
  /** Public path served by the API, e.g. `/uploads/business/<uuid>.png`. */
  url: string;
  /** Bucket-relative key, used when the file has to be deleted or replaced. */
  key: string;
  bytes: number;
}

export interface StoreFileInput {
  bucket: StorageBucket;
  buffer: Buffer;
  mimeType: string;
  /** Hard ceiling enforced after the upload middleware's own limit. */
  maxBytes: number;
  /** Accepted MIME types mapped to the extension written to disk. */
  allowedTypes: Readonly<Record<string, string>>;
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

  const extension = input.allowedTypes[input.mimeType];
  if (!extension) {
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

  const filename = `${randomUUID()}${extension}`;
  const directory = bucketDirectory(input.bucket);
  const target = resolveInsideBucket(input.bucket, filename);

  await mkdir(directory, { recursive: true });
  await writeFile(target, input.buffer, { flag: 'wx' });

  return {
    url: `${PUBLIC_PREFIX}/${input.bucket}/${filename}`,
    key: filename,
    bytes: input.buffer.byteLength,
  };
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

export async function ensureStorageReady(): Promise<void> {
  // Nothing to prepare, and nowhere to prepare it: creating these directories
  // is the first thing that fails on a read-only filesystem, and it fails at
  // boot, which would take the whole API down rather than one feature.
  if (env.STORAGE_DRIVER === 'readonly') {
    logger.info('Storage is read-only: uploads are disabled and documents use the bundled default logo.');
    return;
  }

  const buckets: StorageBucket[] = ['business', 'products', 'invoices'];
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
