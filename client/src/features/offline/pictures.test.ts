import { afterEach, describe, expect, it, vi } from 'vitest';
import { UPLOADS_CACHE, keepPictures } from './pictures';

/**
 * Pictures are fetched ahead so the order page still shows them with no connection.
 * Once they can live on a media domain, two things matter: the lookup must not be
 * thrown off by the `Vary: Origin` that CORS responses carry (or every picture is
 * fetched again on every visit), and one picture that cannot be fetched must not
 * stop the rest.
 */

function fakeCaches(initial: string[] = []) {
  const stored = new Set(initial);
  const lookups: { path: string; options: unknown }[] = [];
  const cache = {
    match: vi.fn(async (path: string, options?: unknown) => {
      lookups.push({ path, options });
      return stored.has(path) ? new Response('x') : undefined;
    }),
    add: vi.fn(async (path: string) => {
      if (path.includes('broken')) throw new TypeError('Failed to fetch');
      stored.add(path);
    }),
  };
  const caches = { open: vi.fn(async (name: string) => (name === UPLOADS_CACHE ? cache : Promise.reject(new Error(`unexpected cache ${name}`)))) };
  return { caches, cache, stored, lookups };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('keepPictures', () => {
  it('fetches the pictures that are not kept yet, from either place', async () => {
    const fake = fakeCaches(['/uploads/products/kept.png']);
    vi.stubGlobal('caches', fake.caches);

    await keepPictures([
      '/uploads/products/kept.png',
      '/uploads/products/new.png',
      'https://media.example.test/products/p1/0db79337cbab.webp',
      null,
      undefined,
    ]);

    expect(fake.cache.add.mock.calls.map(([path]) => path)).toEqual([
      '/uploads/products/new.png',
      'https://media.example.test/products/p1/0db79337cbab.webp?cors=1',
    ]);
  });

  it('keeps a media-domain picture under the address the page asks for it at, so it is not fetched twice', async () => {
    const fake = fakeCaches(['https://media.example.test/products/p1/0db79337cbab.webp?cors=1']);
    vi.stubGlobal('caches', fake.caches);

    await keepPictures(['https://media.example.test/products/p1/0db79337cbab.webp']);

    expect(fake.cache.add).not.toHaveBeenCalled();
  });

  it('looks pictures up ignoring Vary, which a CORS response from the media domain carries', async () => {
    const fake = fakeCaches();
    vi.stubGlobal('caches', fake.caches);

    await keepPictures(['https://media.example.test/products/p1/0db79337cbab.webp']);

    expect(fake.lookups[0]?.options).toEqual({ ignoreVary: true });
  });

  it('asks for each picture once, however often it is listed', async () => {
    const fake = fakeCaches();
    vi.stubGlobal('caches', fake.caches);

    await keepPictures(['/uploads/products/a.png', '/uploads/products/a.png']);

    expect(fake.cache.add).toHaveBeenCalledTimes(1);
  });

  it('carries on past a picture that cannot be fetched', async () => {
    const fake = fakeCaches();
    vi.stubGlobal('caches', fake.caches);

    await keepPictures(['https://media.example.test/broken.webp', '/uploads/products/after.png']);

    expect(fake.stored.has('/uploads/products/after.png')).toBe(true);
  });

  it('does nothing where the browser has no cache storage', async () => {
    vi.stubGlobal('caches', undefined);

    await expect(keepPictures(['/uploads/products/a.png'])).resolves.toBeUndefined();
  });
});
