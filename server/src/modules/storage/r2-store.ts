import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { env } from '../../config/env.js';
import type { R2Config } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { AppError } from '../../utils/app-error.js';

/**
 * Cloudflare R2, reached through its S3-compatible API.
 *
 * The one place that knows about the SDK. It deals in keys and bytes and
 * nothing else — what a key is called, and what the bytes are, is decided by
 * `storage.service.ts` — so a different S3-compatible store could replace it
 * without touching anything else.
 *
 * Failure is reported one way. Whatever went wrong (a refused connection, a
 * timeout, a 5xx, a rejected credential) the caller gets a 503
 * `STORAGE_UNAVAILABLE` whose message is fit for the screen, and the specifics
 * go to the log. An object that is simply not there is not a failure: `head` and
 * `get` answer `null`.
 */

export interface PutOptions {
  contentType: string;
  cacheControl: string;
}

export interface R2Store {
  put(key: string, body: Buffer, options: PutOptions): Promise<void>;
  /** Size of the object, or null when there is none. */
  head(key: string): Promise<{ bytes: number } | null>;
  /** The object's bytes, or null when there is none. */
  get(key: string): Promise<Buffer | null>;
  /** Removes the object. Removing one that is already gone succeeds. */
  remove(key: string): Promise<void>;
  /** Where a browser fetches the object from. */
  publicUrl(key: string): string;
}

/** Long enough for a slow phone connection's upload to reach us, short enough that a dead link is noticed. */
const CONNECT_TIMEOUT_MS = 5_000;
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_ATTEMPTS = 3;

const UNAVAILABLE_MESSAGE = 'Image storage is not reachable right now. Please try again in a moment.';

interface SdkError {
  name?: string;
  message?: string;
  $metadata?: { httpStatusCode?: number };
}

function isMissing(error: unknown): boolean {
  const name = (error as SdkError | undefined)?.name;
  return name === 'NoSuchKey' || name === 'NotFound';
}

function unavailable(operation: string, key: string, error: unknown): AppError {
  const sdk = (error ?? {}) as SdkError;
  // Only what helps to diagnose it. The SDK's error objects can carry the whole
  // request, and the request carries a signature.
  logger.error(
    { operation, key, errorName: sdk.name, httpStatus: sdk.$metadata?.httpStatusCode, reason: sdk.message },
    'Object storage request failed',
  );
  return new AppError(503, 'STORAGE_UNAVAILABLE', UNAVAILABLE_MESSAGE);
}

export function createR2Store(config: R2Config): R2Store {
  const client = new S3Client({
    region: 'auto',
    endpoint: config.endpoint,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    // R2 accepts the bucket in the path, which also keeps a stand-in server simple.
    forcePathStyle: true,
    maxAttempts: MAX_ATTEMPTS,
    requestHandler: { connectionTimeout: CONNECT_TIMEOUT_MS, requestTimeout: REQUEST_TIMEOUT_MS },
    // Newer SDK releases add a checksum trailer to every upload unless told not to,
    // which R2 does not accept for every operation. Only where the API requires one.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
  const Bucket = config.bucket;

  return {
    async put(key, body, options) {
      try {
        await client.send(
          new PutObjectCommand({
            Bucket,
            Key: key,
            Body: body,
            ContentLength: body.byteLength,
            ContentType: options.contentType,
            CacheControl: options.cacheControl,
          }),
        );
      } catch (error) {
        throw unavailable('put', key, error);
      }
    },

    async head(key) {
      try {
        const response = await client.send(new HeadObjectCommand({ Bucket, Key: key }));
        return { bytes: response.ContentLength ?? 0 };
      } catch (error) {
        if (isMissing(error)) return null;
        throw unavailable('head', key, error);
      }
    },

    async get(key) {
      try {
        const response = await client.send(new GetObjectCommand({ Bucket, Key: key }));
        const bytes = await response.Body?.transformToByteArray();
        return bytes ? Buffer.from(bytes) : null;
      } catch (error) {
        if (isMissing(error)) return null;
        throw unavailable('get', key, error);
      }
    },

    async remove(key) {
      try {
        await client.send(new DeleteObjectCommand({ Bucket, Key: key }));
      } catch (error) {
        throw unavailable('remove', key, error);
      }
    },

    publicUrl(key) {
      return `${config.publicUrl}/${key.split('/').map(encodeURIComponent).join('/')}`;
    },
  };
}

let shared: R2Store | null | undefined;

/** The store the environment describes, or null when R2 is not configured. */
export function r2Store(): R2Store | null {
  if (shared === undefined) shared = env.R2 ? createR2Store(env.R2) : null;
  return shared;
}
