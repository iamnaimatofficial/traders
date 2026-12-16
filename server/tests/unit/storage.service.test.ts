import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { env } from '../../src/config/env.js';
import { AppError } from '../../src/utils/app-error.js';
import { IMAGE_TYPES, defaultLogo, deleteFile, keyFromUrl, storeFile } from '../../src/modules/storage/storage.service.js';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

afterAll(async () => {
  await rm(env.UPLOAD_ROOT, { recursive: true, force: true });
});

describe('storeFile', () => {
  it('writes the file inside its bucket and returns a public URL', async () => {
    const stored = await storeFile({
      bucket: 'business',
      buffer: PNG,
      mimeType: 'image/png',
      maxBytes: 1024,
      allowedTypes: IMAGE_TYPES,
    });

    expect(stored.url).toMatch(/^\/uploads\/business\/[0-9a-f-]{36}\.png$/);
    expect(stored.bytes).toBe(PNG.byteLength);

    const onDisk = path.join(env.UPLOAD_ROOT, 'business', stored.key);
    await expect(readFile(onDisk)).resolves.toEqual(PNG);
  });

  it('generates a unique name per upload so files are never overwritten', async () => {
    const options = { bucket: 'business', buffer: PNG, mimeType: 'image/png', maxBytes: 1024, allowedTypes: IMAGE_TYPES } as const;
    const [first, second] = await Promise.all([storeFile({ ...options }), storeFile({ ...options })]);
    expect(first.key).not.toBe(second.key);
  });

  it('rejects a disallowed MIME type', async () => {
    await expect(
      storeFile({ bucket: 'business', buffer: PNG, mimeType: 'image/svg+xml', maxBytes: 1024, allowedTypes: IMAGE_TYPES }),
    ).rejects.toThrowError(/Unsupported file type/);
  });

  it('rejects a file above the size limit', async () => {
    await expect(
      storeFile({ bucket: 'business', buffer: Buffer.alloc(2048), mimeType: 'image/png', maxBytes: 1024, allowedTypes: IMAGE_TYPES }),
    ).rejects.toThrowError(/smaller than/);
  });

  it('rejects bytes that are not an image, whatever type the browser declared', async () => {
    await expect(
      storeFile({
        bucket: 'business',
        buffer: Buffer.from('#!/bin/sh\nrm -rf /'),
        mimeType: 'image/png',
        maxBytes: 1024,
        allowedTypes: IMAGE_TYPES,
      }),
    ).rejects.toMatchObject({ status: 422, message: /not a valid/i });
  });

  it('names the file after what it really is, not after what the browser said', async () => {
    const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBPVP8 ')]);
    const stored = await storeFile({
      bucket: 'business',
      buffer: webp,
      mimeType: 'image/png',
      maxBytes: 1024,
      allowedTypes: IMAGE_TYPES,
    });
    expect(stored.key).toMatch(/\.webp$/);
  });

  it('rejects an empty file', async () => {
    await expect(
      storeFile({ bucket: 'business', buffer: Buffer.alloc(0), mimeType: 'image/png', maxBytes: 1024, allowedTypes: IMAGE_TYPES }),
    ).rejects.toThrowError(AppError);
  });
});

describe('keyFromUrl', () => {
  it('extracts the key from a URL this service produced', () => {
    expect(keyFromUrl('business', '/uploads/business/abc.png')).toBe('abc.png');
  });

  it('returns null for a URL belonging to another bucket or an absolute URL', () => {
    expect(keyFromUrl('business', '/uploads/products/abc.png')).toBeNull();
    expect(keyFromUrl('business', 'https://evil.example/uploads/business/abc.png')).toBeNull();
  });

  it('refuses a key containing path separators, so traversal cannot reach deletion', () => {
    expect(keyFromUrl('business', '/uploads/business/../../.env')).toBeNull();
    expect(keyFromUrl('business', '/uploads/business/nested/file.png')).toBeNull();
  });

  it('returns null for empty input', () => {
    expect(keyFromUrl('business', null)).toBeNull();
    expect(keyFromUrl('business', undefined)).toBeNull();
  });
});

describe('deleteFile', () => {
  it('removes a stored file', async () => {
    const stored = await storeFile({
      bucket: 'business',
      buffer: PNG,
      mimeType: 'image/png',
      maxBytes: 1024,
      allowedTypes: IMAGE_TYPES,
    });
    const onDisk = path.join(env.UPLOAD_ROOT, 'business', stored.key);

    await deleteFile('business', stored.key);
    await expect(stat(onDisk)).rejects.toThrowError();
  });

  it('is silent when the file is already gone', async () => {
    await expect(deleteFile('business', 'does-not-exist.png')).resolves.toBeUndefined();
  });

  it('refuses to delete outside its bucket', async () => {
    // The file it must not reach is made here, one level above the bucket. It was
    // once the repository's own `.env`, which exists on a developer's machine and
    // nowhere else, so this test failed on every fresh checkout, CI included.
    const outside = path.join(env.UPLOAD_ROOT, 'outside-the-bucket.txt');
    await mkdir(env.UPLOAD_ROOT, { recursive: true });
    await writeFile(outside, 'must survive');

    // The traversal is caught inside the service and logged, so the caller sees
    // no error — but the file outside the bucket must still be there, untouched.
    await expect(deleteFile('business', '../outside-the-bucket.txt')).resolves.toBeUndefined();
    await expect(readFile(outside, 'utf8')).resolves.toBe('must survive');
  });
});

describe('the logo that ships with the API', () => {
  it('is present and is a PNG', async () => {
    // Documents fall back to this whenever the shop has not uploaded a logo,
    // which on a deployment that cannot accept uploads means always. Losing the
    // file would take the letterhead off every invoice and challan with nothing
    // else failing, so its existence is worth asserting.
    const logo = await defaultLogo();
    expect(logo).not.toBeNull();
    expect(logo?.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  });
});

describe('a deployment whose filesystem is discarded between requests', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('refuses an upload rather than appearing to accept it', async () => {
    // Serverless hosts hand each request a fresh filesystem. A write there
    // succeeds and the bytes are gone by the next request, so the shopkeeper
    // sees a logo that vanishes with no error anywhere. Refusing outright is
    // the honest answer, and it is what STORAGE_DRIVER=readonly selects.
    vi.resetModules();
    vi.stubEnv('STORAGE_DRIVER', 'readonly');
    const storage = await import('../../src/modules/storage/storage.service.js');

    await expect(
      storage.storeFile({ bucket: 'business', buffer: PNG, mimeType: 'image/png', maxBytes: 1024, allowedTypes: IMAGE_TYPES }),
    ).rejects.toMatchObject({ status: 501, code: 'STORAGE_READ_ONLY' });
  });

  it('still serves the bundled logo, so documents keep their letterhead', async () => {
    vi.resetModules();
    vi.stubEnv('STORAGE_DRIVER', 'readonly');
    const storage = await import('../../src/modules/storage/storage.service.js');

    await expect(storage.defaultLogo()).resolves.toBeInstanceOf(Buffer);
  });
});
