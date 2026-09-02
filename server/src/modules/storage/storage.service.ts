import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { unprocessable } from '../../utils/app-error.js';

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
  const buckets: StorageBucket[] = ['business', 'products', 'invoices'];
  await Promise.all(buckets.map((bucket) => mkdir(bucketDirectory(bucket), { recursive: true })));
}
