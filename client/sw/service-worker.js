/* global self, caches, fetch, Request, Response, URL, setTimeout */
/**
 * The app's service worker: lets the app open with no connection.
 *
 * It caches the app itself — the HTML page, the scripts, the styles, the fonts —
 * and nothing that belongs to the server. API responses are never cached here:
 * the sale screen keeps its own copies of what it needs in IndexedDB, written and
 * aged deliberately, and a stale API response served from a cache that nobody
 * remembers exists is exactly the bug this design avoids.
 *
 * This file is a template. The build (`serviceWorkerPlugin` in vite.config.ts)
 * replaces the two placeholders below with this build's version and the exact
 * list of files it produced, and writes the result to `sw.js`. A new deploy is
 * therefore a new worker: it downloads the new files, takes over, and deletes
 * the previous build's cache.
 *
 *   page loads (navigation) → network first, falling back to the cached page;
 *   /assets/, /fonts/       → cache first (their names change when they do);
 *   /uploads/               → product pictures and the logo: cached copy at once,
 *                             refreshed in the background;
 *   media-domain pictures   → the same pictures when they are kept in R2 and asked for
 *                             with CORS: the copy kept, fetched once (their names are
 *                             content hashes, so a name never changes);
 *   /api/                   → never touched.
 */

const VERSION = '__BUILD_VERSION__';
const PRECACHE = /** @type {string[]} */ (JSON.parse('__PRECACHE_MANIFEST__'));

const SHELL_CACHE = `naimat-shell-${VERSION}`;
const UPLOADS_CACHE = 'naimat-uploads';
const PAGE = '/index.html';
/** A page load waits this long for the network before showing the saved copy. */
const NAVIGATION_TIMEOUT_MS = 4000;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      // `reload` skips the HTTP cache, so the copy kept is the one just deployed.
      .then((cache) => cache.addAll(PRECACHE.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('naimat-shell-') && key !== SHELL_CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

function timeout(ms) {
  return new Promise((_resolve, reject) => setTimeout(() => reject(new Error('timeout')), ms));
}

async function navigation(request) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const response = await Promise.race([fetch(request), timeout(NAVIGATION_TIMEOUT_MS)]);
    // Every route of the app is the same page; keep the newest copy of it.
    if (response.ok && response.headers.get('content-type')?.includes('text/html')) {
      await cache.put(PAGE, response.clone());
    }
    return response;
  } catch {
    const cached = (await cache.match(PAGE)) ?? (await caches.match(PAGE));
    return cached ?? new Response('The app is offline and has not been saved on this device yet.', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }
}

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    const cache = await caches.open(SHELL_CACHE);
    await cache.put(request, response.clone());
  }
  return response;
}

/**
 * A product picture or a logo on the media domain: `products/<id>/<hash>.webp` or
 * `business/<id>/logo-<hash>.png`. Only those, and only when the page asked with CORS
 * and for an image, so the worker never answers for some other site's file or an
 * opaque response it could not read.
 */
const MEDIA_PICTURE = /^\/(products|business|users)\/[^/]+\/[^/]+$/;

function isMediaPicture(request, url) {
  return (
    url.origin !== self.location.origin &&
    request.mode === 'cors' &&
    request.destination === 'image' &&
    MEDIA_PICTURE.test(url.pathname)
  );
}

/** Product pictures add up; past this many, the oldest saved ones are dropped. */
const MAX_UPLOADS = 3000;

async function trim(cache) {
  const keys = await cache.keys();
  for (const key of keys.slice(0, Math.max(0, keys.length - MAX_UPLOADS))) await cache.delete(key);
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(UPLOADS_CACHE);
  const cached = await cache.match(request);
  const refresh = fetch(request)
    .then((response) => {
      if (response.ok) void cache.put(request, response.clone()).then(() => trim(cache));
      return response;
    })
    .catch(() => undefined);
  return cached ?? (await refresh) ?? new Response('', { status: 504 });
}

/**
 * Cache first, and never asked twice: the name of a picture on the media domain is a
 * hash of its bytes, so what is kept can never be out of date. Only a good answer is
 * kept; a refusal or an error page must not become the picture for a year.
 */
async function mediaPicture(request) {
  const cache = await caches.open(UPLOADS_CACHE);
  // `ignoreVary`: a CORS answer carries `Vary: Origin`, which would otherwise never match.
  const cached = await cache.match(request, { ignoreVary: true });
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response.ok) void cache.put(request, response.clone()).then(() => trim(cache));
    return response;
  } catch {
    return new Response('', { status: 504 });
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (isMediaPicture(request, url)) {
    event.respondWith(mediaPicture(request));
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(navigation(request));
  } else if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/fonts/') || PRECACHE.includes(url.pathname)) {
    event.respondWith(cacheFirst(request));
  } else if (url.pathname.startsWith('/uploads/')) {
    event.respondWith(staleWhileRevalidate(request));
  }
});
