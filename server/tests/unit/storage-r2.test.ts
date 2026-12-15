import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FAKE_BUCKET, startFakeS3 } from '../helpers/fake-s3.js';
import type { FakeS3 } from '../helpers/fake-s3.js';

/**
 * The storage service with STORAGE_DRIVER=r2, talking to a stand-in for R2.
 * Each case loads the service afresh under its own environment, because the
 * driver is read from the configuration when the module is first imported.
 */

const PUBLIC = 'https://media.example.test';
const IMMUTABLE = 'public, max-age=31536000, immutable';

let fake: FakeS3;
/** The folder this case keeps its copies in, so no case sees another's. */
let cacheDir: string;

async function load(driver: 'r2' | 'local' | 'readonly' = 'r2', endpoint = fake.endpoint, extra: Record<string, string> = {}) {
  vi.resetModules();
  vi.stubEnv('STORAGE_DRIVER', driver);
  vi.stubEnv('CLOUDFLARE_ACCOUNT_ID', 'acct');
  vi.stubEnv('R2_ACCESS_KEY_ID', 'test-access-key');
  vi.stubEnv('R2_SECRET_ACCESS_KEY', 'test-secret-key');
  vi.stubEnv('R2_BUCKET_NAME', FAKE_BUCKET);
  vi.stubEnv('R2_PUBLIC_URL', PUBLIC);
  vi.stubEnv('R2_ENDPOINT', endpoint);
  // What is counted is tested against a real database elsewhere; these cases need none.
  vi.stubEnv('R2_USAGE_LIMIT_ENABLED', 'false');
  vi.stubEnv('R2_LOCAL_CACHE_DIR', cacheDir);
  vi.stubEnv('R2_LOCAL_CACHE_MAX_MB', undefined);
  for (const [name, value] of Object.entries(extra)) vi.stubEnv(name, value);
  const storage = await import('../../src/modules/storage/storage.service.js');
  const { env } = await import('../../src/config/env.js');
  return { storage, env };
}

const jpeg = (width = 800, height = 600, background = '#3366cc') =>
  sharp({ create: { width, height, channels: 3, background } }).jpeg().toBuffer();

const request = (buffer: Buffer, over: Record<string, unknown> = {}) => ({
  bucket: 'products' as const,
  ownerId: 'o1',
  buffer,
  mimeType: 'image/jpeg',
  maxBytes: 3 * 1024 * 1024,
  ...over,
});

beforeAll(async () => {
  fake = await startFakeS3();
});
afterAll(async () => {
  await fake.stop();
});
beforeEach(async () => {
  fake.reset();
  cacheDir = await mkdtemp(path.join(os.tmpdir(), 'naimat-r2-copy-'));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.resetModules();
  await rm(cacheDir, { recursive: true, force: true });
});

describe('storeFile on r2', () => {
  it('stores a product picture under its owner, named by its content', async () => {
    const { storage } = await load();
    const stored = await storage.storeFile({ ...request(await jpeg()), allowedTypes: storage.IMAGE_TYPES });

    expect(stored.key).toMatch(/^products\/o1\/[0-9a-f]{12}\.webp$/);
    expect(stored.objectKey).toBe(stored.key);
    expect(stored.url).toBe(`${PUBLIC}/${stored.key}`);
    expect(stored.created).toBe(true);
    expect(fake.count('PUT')).toBe(1);

    const object = fake.objects.get(stored.key);
    expect(object?.contentType).toBe('image/webp');
    expect(object?.cacheControl).toBe(IMMUTABLE);
    expect(object?.body.byteLength).toBe(stored.bytes);
  });

  it('stores a logo as a PNG under the business', async () => {
    const { storage } = await load();
    const png = await sharp({ create: { width: 900, height: 300, channels: 3, background: '#cc3366' } }).png().toBuffer();
    const stored = await storage.storeFile({
      ...request(png, { bucket: 'business', ownerId: 'b1', mimeType: 'image/png' }),
      allowedTypes: storage.IMAGE_TYPES,
    });

    expect(stored.key).toMatch(/^business\/b1\/logo-[0-9a-f]{12}\.png$/);
    expect(fake.objects.get(stored.key)?.contentType).toBe('image/png');
  });

  it('finds the same picture already there and does not write it again', async () => {
    const { storage } = await load();
    const input = { ...request(await jpeg()), allowedTypes: storage.IMAGE_TYPES };

    const first = await storage.storeFile(input);
    const second = await storage.storeFile(input);

    expect(second.key).toBe(first.key);
    expect(second.created).toBe(false);
    expect(fake.count('PUT')).toBe(1);
  });

  it('gives two products with the same picture a copy each', async () => {
    const { storage } = await load();
    const buffer = await jpeg();
    const one = await storage.storeFile({ ...request(buffer, { ownerId: 'p1' }), allowedTypes: storage.IMAGE_TYPES });
    const two = await storage.storeFile({ ...request(buffer, { ownerId: 'p2' }), allowedTypes: storage.IMAGE_TYPES });

    expect(one.key).not.toBe(two.key);
    expect(fake.objects.size).toBe(2);
  });

  it('refuses text labelled as a PNG before anything is sent', async () => {
    const { storage } = await load();
    await expect(
      storage.storeFile({
        ...request(Buffer.from('#!/bin/sh\nrm -rf /'), { mimeType: 'image/png' }),
        allowedTypes: storage.IMAGE_TYPES,
      }),
    ).rejects.toMatchObject({ status: 422 });
    expect(fake.calls).toHaveLength(0);
  });

  it('refuses a declared type that is not allowed', async () => {
    const { storage } = await load();
    await expect(
      storage.storeFile({ ...request(await jpeg(), { mimeType: 'image/svg+xml' }), allowedTypes: storage.IMAGE_TYPES }),
    ).rejects.toThrowError(/Unsupported file type/);
  });

  it('refuses a file above the size limit', async () => {
    const { storage } = await load();
    await expect(
      storage.storeFile({ ...request(Buffer.alloc(2048), { maxBytes: 1024 }), allowedTypes: storage.IMAGE_TYPES }),
    ).rejects.toThrowError(/smaller than/);
    expect(fake.calls).toHaveLength(0);
  });

  it('says so, and stores nothing, when R2 cannot be reached', async () => {
    const dead = await startFakeS3();
    const endpoint = dead.endpoint;
    await dead.stop();
    const { storage } = await load('r2', endpoint);

    await expect(
      storage.storeFile({ ...request(await jpeg()), allowedTypes: storage.IMAGE_TYPES }),
    ).rejects.toMatchObject({ status: 503, code: 'STORAGE_UNAVAILABLE' });
    expect(fake.objects.size).toBe(0);
  });

  it('needs to be told whose picture it is', async () => {
    const { storage } = await load();
    await expect(
      storage.storeFile({ ...request(await jpeg(), { ownerId: undefined }), allowedTypes: storage.IMAGE_TYPES }),
    ).rejects.toThrowError(/ownerId/);
  });
});

describe('discardStored', () => {
  it('removes a picture the failed upload had just created', async () => {
    const { storage } = await load();
    const stored = await storage.storeFile({ ...request(await jpeg()), allowedTypes: storage.IMAGE_TYPES });

    await storage.discardStored('products', 'o1', stored);
    expect(fake.objects.has(stored.key)).toBe(false);
  });

  it('leaves alone a picture that was already there, because a row may still use it', async () => {
    const { storage } = await load();
    const input = { ...request(await jpeg()), allowedTypes: storage.IMAGE_TYPES };
    await storage.storeFile(input);
    const again = await storage.storeFile(input);

    await storage.discardStored('products', 'o1', again);
    expect(fake.objects.has(again.key)).toBe(true);
  });
});

describe('releaseStored', () => {
  const put = (key: string) => fake.objects.set(key, { body: Buffer.from('x'), contentType: 'image/webp', cacheControl: IMMUTABLE });

  it('removes the picture a row used to have', async () => {
    const { storage } = await load();
    put('products/o1/old000000000.webp');

    await storage.releaseStored('products', 'o1', { url: `${PUBLIC}/products/o1/old000000000.webp`, key: 'products/o1/old000000000.webp' });
    expect(fake.objects.size).toBe(0);
  });

  it('does not remove the picture that has just replaced it, even when they are the same', async () => {
    const { storage } = await load();
    put('products/o1/same00000000.webp');

    await storage.releaseStored(
      'products',
      'o1',
      { url: null, key: 'products/o1/same00000000.webp' },
      'products/o1/same00000000.webp',
    );
    expect(fake.objects.has('products/o1/same00000000.webp')).toBe(true);
    expect(fake.count('DELETE')).toBe(0);
  });

  it.each([
    ['a key that climbs out of its folder', 'products/o1/../o2/x.webp'],
    ['a key outside the owner', 'products/o2/x.webp'],
    ['a key in another bucket', 'business/o1/x.webp'],
    ['a key with no file name', 'products/o1/'],
    ['a key that is only dots', 'products/o1/..'],
  ])('never deletes %s', async (_label, key) => {
    const { storage } = await load();
    put(key);

    await storage.releaseStored('products', 'o1', { url: null, key });
    expect(fake.count('DELETE')).toBe(0);
  });

  it('leaves a local file alone when the driver is r2', async () => {
    const { storage, env } = await load();
    const directory = path.join(env.UPLOAD_ROOT, 'products');
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, 'legacy.png'), 'still here');

    await storage.releaseStored('products', 'o1', { url: '/uploads/products/legacy.png', key: null });

    await expect(readFile(path.join(directory, 'legacy.png'), 'utf8')).resolves.toBe('still here');
    expect(fake.calls).toHaveLength(0);
    await rm(directory, { recursive: true, force: true });
  });

  it('removes a local file when the driver is local', async () => {
    const { storage, env } = await load('local');
    const directory = path.join(env.UPLOAD_ROOT, 'products');
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, 'legacy.png'), 'remove me');

    await storage.releaseStored('products', 'o1', { url: '/uploads/products/legacy.png', key: null });

    await expect(readFile(path.join(directory, 'legacy.png'))).rejects.toThrowError();
    await rm(directory, { recursive: true, force: true });
  });

  it('swallows a storage failure, because a stale object must not fail the business operation', async () => {
    const { storage } = await load();
    put('products/o1/stuck0000000.webp');
    fake.failNext(5, 'status500');

    await expect(
      storage.releaseStored('products', 'o1', { url: null, key: 'products/o1/stuck0000000.webp' }),
    ).resolves.toBeUndefined();
  });
});

describe('readStoredImage', () => {
  it('returns the bytes of a stored object', async () => {
    const { storage } = await load();
    const stored = await storage.storeFile({
      ...request(await jpeg(), { bucket: 'business', ownerId: 'b1' }),
      allowedTypes: storage.IMAGE_TYPES,
    });

    const bytes = await storage.readStoredImage('business', { url: stored.url, key: stored.key });
    expect(bytes?.equals(fake.objects.get(stored.key)!.body)).toBe(true);
  });

  it('serves a repeat from memory, since the name is the content', async () => {
    const { storage } = await load();
    const stored = await storage.storeFile({
      ...request(await jpeg(), { bucket: 'business', ownerId: 'b1' }),
      allowedTypes: storage.IMAGE_TYPES,
    });

    await storage.readStoredImage('business', { url: stored.url, key: stored.key });
    await storage.readStoredImage('business', { url: stored.url, key: stored.key });
    expect(fake.count('GET')).toBe(1);
  });

  describe('the copy kept on this machine', () => {
    const logoRequest = async (storage: Awaited<ReturnType<typeof load>>['storage']) =>
      storage.storeFile({ ...request(await jpeg(), { bucket: 'business', ownerId: 'b1' }), allowedTypes: storage.IMAGE_TYPES });

    it('spares R2 a second read after the server restarts', async () => {
      const first = await load();
      const stored = await logoRequest(first.storage);
      await first.storage.readStoredImage('business', { url: stored.url, key: stored.key });
      expect(fake.count('GET')).toBe(1);

      // A restart: nothing in memory, the same folder.
      const restarted = await load();
      const bytes = await restarted.storage.readStoredImage('business', { url: stored.url, key: stored.key });

      expect(bytes?.equals(fake.objects.get(stored.key)!.body)).toBe(true);
      expect(fake.count('GET')).toBe(1);
    });

    it('still has the picture when R2 cannot be reached', async () => {
      const first = await load();
      const stored = await logoRequest(first.storage);
      await first.storage.readStoredImage('business', { url: stored.url, key: stored.key });
      const dead = await startFakeS3();
      const endpoint = dead.endpoint;
      await dead.stop();

      const offline = await load('r2', endpoint);
      const bytes = await offline.storage.readStoredImage('business', { url: stored.url, key: stored.key });

      expect(bytes?.equals(fake.objects.get(stored.key)!.body)).toBe(true);
    });

    it('keeps nothing for a picture that could not be read', async () => {
      const { storage } = await load();
      await storage.readStoredImage('business', { url: `${PUBLIC}/business/b1/logo-000000000000.png`, key: 'business/b1/logo-000000000000.png' });

      expect(await readdir(cacheDir)).toEqual([]);
    });

    it('is not used at all when its size is set to 0', async () => {
      const first = await load('r2', fake.endpoint, { R2_LOCAL_CACHE_MAX_MB: '0' });
      const stored = await logoRequest(first.storage);
      await first.storage.readStoredImage('business', { url: stored.url, key: stored.key });

      const restarted = await load('r2', fake.endpoint, { R2_LOCAL_CACHE_MAX_MB: '0' });
      await restarted.storage.readStoredImage('business', { url: stored.url, key: stored.key });

      expect(fake.count('GET')).toBe(2);
      expect(await readdir(cacheDir)).toEqual([]);
    });
  });

  it('answers null for an object that is missing', async () => {
    const { storage } = await load();
    await expect(
      storage.readStoredImage('business', { url: `${PUBLIC}/business/b1/logo-000000000000.png`, key: 'business/b1/logo-000000000000.png' }),
    ).resolves.toBeNull();
  });

  it('answers null, not an error, when R2 is down', async () => {
    const dead = await startFakeS3();
    const endpoint = dead.endpoint;
    await dead.stop();
    const { storage } = await load('r2', endpoint);

    await expect(
      storage.readStoredImage('business', { url: `${PUBLIC}/business/b1/logo-000000000000.png`, key: 'business/b1/logo-000000000000.png' }),
    ).resolves.toBeNull();
  });

  it('still reads a local file for a row that has no key', async () => {
    const { storage, env } = await load();
    const directory = path.join(env.UPLOAD_ROOT, 'business');
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, 'old-logo.png'), 'legacy bytes');

    const bytes = await storage.readStoredImage('business', { url: '/uploads/business/old-logo.png', key: null });
    expect(bytes?.toString()).toBe('legacy bytes');
    await rm(directory, { recursive: true, force: true });
  });
});

describe('uploadsEnabled', () => {
  it.each([
    ['local', true],
    ['r2', true],
    ['readonly', false],
  ] as const)('is %s → %s', async (driver, expected) => {
    const { storage } = await load(driver);
    expect(storage.uploadsEnabled()).toBe(expected);
  });
});

describe('objectKeyFor', () => {
  it('names a product picture by owner and the start of its hash', async () => {
    const { storage } = await load();
    const key = storage.objectKeyFor('products', 'abc', {
      buffer: Buffer.alloc(0),
      contentType: 'image/webp',
      extension: '.webp',
      sha256: 'f'.repeat(64),
      width: 1,
      height: 1,
    });
    expect(key).toBe('products/abc/ffffffffffff.webp');
  });
});
