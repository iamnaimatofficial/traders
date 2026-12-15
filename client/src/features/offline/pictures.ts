/**
 * Keeps the product pictures on the device, so the order page still shows them
 * with no connection.
 *
 * The service worker already keeps every picture it has served. This asks for
 * the ones nobody has scrolled to yet, one at a time so a phone's connection is
 * not swamped, and skips those already kept.
 */

/** The cache the service worker reads `/uploads/` from; the two names must match. */
export const UPLOADS_CACHE = 'naimat-uploads';

export async function keepPictures(paths: readonly (string | null | undefined)[]): Promise<void> {
  if (typeof caches === 'undefined') return;
  const cache = await caches.open(UPLOADS_CACHE);
  for (const path of new Set(paths)) {
    if (!path) continue;
    try {
      // `ignoreVary`: a picture on the media domain answers with `Vary: Origin`, which a
      // plain lookup would never match, so every one would be fetched again on every visit.
      if (!(await cache.match(path, { ignoreVary: true }))) await cache.add(path);
    } catch {
      // A missing file, a full disk or a dropped line: the next visit tries again.
    }
  }
}
