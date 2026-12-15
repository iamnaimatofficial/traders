import { mkdir, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createObjectCache } from '../../src/modules/storage/object-cache.js';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'naimat-object-cache-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const KEY = 'business/b1/logo-0123456789ab.png';
const bytes = (text: string, size = text.length) => Buffer.from(text.padEnd(size, '.'));

/** Every file under a folder, by path relative to it. */
async function filesUnder(root: string, prefix = ''): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(path.join(root, prefix), { withFileTypes: true })) {
    const relative = path.posix.join(prefix, entry.name);
    if (entry.isDirectory()) found.push(...(await filesUnder(root, relative)));
    else found.push(relative);
  }
  return found.sort();
}

describe('the copy of R2 objects kept on this machine', () => {
  it('gives back exactly what was kept', async () => {
    const cache = createObjectCache(dir);
    await cache.put(KEY, bytes('the logo'));

    expect((await cache.get(KEY))?.equals(bytes('the logo'))).toBe(true);
  });

  it('knows nothing of an object it was never given', async () => {
    await expect(createObjectCache(dir).get(KEY)).resolves.toBeNull();
  });

  it('keeps the object under the same name as in R2, so one can be found from the other', async () => {
    await createObjectCache(dir).put(KEY, bytes('x'));

    expect(await filesUnder(dir)).toEqual([KEY]);
  });

  it('leaves no half-written file behind', async () => {
    const cache = createObjectCache(dir);
    await Promise.all([cache.put(KEY, bytes('a')), cache.put(KEY, bytes('a')), cache.put('products/p1/aaaaaaaaaaaa.webp', bytes('b'))]);

    expect(await filesUnder(dir)).toEqual([KEY, 'products/p1/aaaaaaaaaaaa.webp']);
  });

  describe('a name that is not an object name', () => {
    const odd = [
      '../escape.png',
      'products/../../escape.png',
      '/absolute/path.png',
      'C:/windows/escape.png',
      'products\\p1\\x.webp',
      'products//x.webp',
      'products/p1/',
      '',
      'single.png',
      'products/./x.webp',
      'a/b/c/d/e/too-deep.webp',
    ];

    it.each(odd)('is refused and nothing is written for %j', async (key) => {
      const outside = path.join(dir, '..', 'escape.png');
      const cache = createObjectCache(path.join(dir, 'cache'));
      await mkdir(path.join(dir, 'cache'), { recursive: true });

      await expect(cache.put(key, bytes('x'))).resolves.toBeUndefined();
      await expect(cache.get(key)).resolves.toBeNull();

      expect(await filesUnder(dir)).toEqual([]);
      await expect(stat(outside)).rejects.toThrow();
    });
  });

  describe('when it grows past its limit', () => {
    it('lets go of the one used longest ago, and keeps the newest', async () => {
      const cache = createObjectCache(dir, { maxBytes: 250 });
      await cache.put('products/p1/aaaaaaaaaaaa.webp', bytes('old', 100));
      await cache.put('products/p2/bbbbbbbbbbbb.webp', bytes('mid', 100));
      // Make the order unmistakable whatever the file system's clock resolution.
      const past = Date.now() / 1000;
      await utimes(path.join(dir, 'products/p1/aaaaaaaaaaaa.webp'), past - 300, past - 300);
      await utimes(path.join(dir, 'products/p2/bbbbbbbbbbbb.webp'), past - 200, past - 200);

      await cache.put('products/p3/cccccccccccc.webp', bytes('new', 100));

      expect(await cache.get('products/p1/aaaaaaaaaaaa.webp')).toBeNull();
      expect(await cache.get('products/p2/bbbbbbbbbbbb.webp')).not.toBeNull();
      expect(await cache.get('products/p3/cccccccccccc.webp')).not.toBeNull();
    });

    it('counts reading an object as using it', async () => {
      const cache = createObjectCache(dir, { maxBytes: 250 });
      await cache.put('products/p1/aaaaaaaaaaaa.webp', bytes('read-me', 100));
      await cache.put('products/p2/bbbbbbbbbbbb.webp', bytes('other', 100));
      const past = Date.now() / 1000;
      await utimes(path.join(dir, 'products/p1/aaaaaaaaaaaa.webp'), past - 300, past - 300);
      await utimes(path.join(dir, 'products/p2/bbbbbbbbbbbb.webp'), past - 200, past - 200);

      await cache.get('products/p1/aaaaaaaaaaaa.webp');
      await cache.put('products/p3/cccccccccccc.webp', bytes('new', 100));

      expect(await cache.get('products/p1/aaaaaaaaaaaa.webp')).not.toBeNull();
      expect(await cache.get('products/p2/bbbbbbbbbbbb.webp')).toBeNull();
    });

    it('never throws away the object it was just given, even when that one alone is over the limit', async () => {
      const cache = createObjectCache(dir, { maxBytes: 10 });

      await cache.put(KEY, bytes('bigger than the whole limit', 100));

      expect(await cache.get(KEY)).not.toBeNull();
    });
  });

  describe('when the folder cannot be used', () => {
    it('is a cache that is always empty, never an error', async () => {
      // A file where the folder should be: nothing can be created beneath it.
      const blocker = path.join(dir, 'blocker');
      await writeFile(blocker, 'not a folder');
      const cache = createObjectCache(path.join(blocker, 'cache'));

      await expect(cache.put(KEY, bytes('x'))).resolves.toBeUndefined();
      await expect(cache.get(KEY)).resolves.toBeNull();
      expect((await readFile(blocker)).toString()).toBe('not a folder');
    });
  });
});
