import { beforeEach, describe, expect, it } from 'vitest';
// The client project has no Node types, and `?raw` hands back the same bytes (as lib/theme.test.ts does).
import template from '../../../sw/service-worker.js?raw';
import { neededOffline } from '@/lib/offline-files';

/**
 * The service worker, run for real in a sandbox with a stand-in for the browser's
 * cache and network. What these pin is which requests it takes over: the app's own
 * files and pictures, and — now that pictures can live on a media domain — those
 * pictures too; never the API, never a write, never an unrelated site.
 */

const ORIGIN = 'https://shop.example.test';
const MEDIA = 'https://media.example.test';
const PICTURE = `${MEDIA}/products/p1/0db79337cbab.webp`;

class FakeCache {
  entries = new Map<string, Response>();
  async match(request: { url: string } | string): Promise<Response | undefined> {
    const stored = this.entries.get(typeof request === 'string' ? request : request.url);
    return stored?.clone();
  }
  async put(request: { url: string } | string, response: Response): Promise<void> {
    this.entries.set(typeof request === 'string' ? request : request.url, response);
  }
  async keys(): Promise<{ url: string }[]> {
    return [...this.entries.keys()].map((url) => ({ url }));
  }
  async delete(request: { url: string }): Promise<boolean> {
    return this.entries.delete(request.url);
  }
  async addAll(): Promise<void> {}
}

interface Harness {
  handled: (request: Partial<FakeRequest>) => Promise<{ intercepted: boolean; response?: Response }>;
  network: { calls: string[]; online: boolean; status: number };
  caches: Map<string, FakeCache>;
}

interface FakeRequest {
  url: string;
  method: string;
  mode: string;
  destination: string;
}

function load(): Harness {
  const handlers = new Map<string, (event: unknown) => void>();
  const stores = new Map<string, FakeCache>();
  const network = { calls: [] as string[], online: true, status: 200 };

  const sandbox = {
    self: {
      location: { origin: ORIGIN },
      addEventListener: (type: string, handler: (event: unknown) => void) => handlers.set(type, handler),
      skipWaiting: () => Promise.resolve(),
      clients: { claim: () => Promise.resolve() },
    },
    caches: {
      open: async (name: string) => {
        if (!stores.has(name)) stores.set(name, new FakeCache());
        return stores.get(name)!;
      },
      match: async () => undefined,
      keys: async () => [...stores.keys()],
      delete: async (name: string) => stores.delete(name),
    },
    fetch: async (request: { url: string }) => {
      network.calls.push(request.url);
      if (!network.online) throw new TypeError('Failed to fetch');
      return new Response('picture bytes', { status: network.status, headers: { 'content-type': 'image/webp' } });
    },
    Request,
    Response,
    URL,
    setTimeout,
  };
  // The worker is a plain script that reads its browser globals; give it ours as parameters.
  const names = Object.keys(sandbox);
  new Function(...names, template.replace('__BUILD_VERSION__', 'test').replace('__PRECACHE_MANIFEST__', '[]'))(...names.map((name) => sandbox[name as keyof typeof sandbox]));

  return {
    network,
    caches: stores,
    async handled(partial) {
      const request: FakeRequest = { url: `${ORIGIN}/`, method: 'GET', mode: 'no-cors', destination: 'image', ...partial };
      let responded: Promise<Response> | undefined;
      handlers.get('fetch')!({ request, respondWith: (promise: Promise<Response>) => (responded = promise) });
      return responded ? { intercepted: true, response: await responded } : { intercepted: false };
    },
  };
}

describe('the service worker and pictures', () => {
  let worker: Harness;

  beforeEach(() => {
    worker = load();
  });

  it("keeps taking over the API's own pictures", async () => {
    const result = await worker.handled({ url: `${ORIGIN}/uploads/products/rice.png` });

    expect(result.intercepted).toBe(true);
  });

  it('takes over a picture on the media domain that was asked for with CORS', async () => {
    const result = await worker.handled({ url: PICTURE, mode: 'cors' });

    expect(result.intercepted).toBe(true);
    expect(await result.response?.text()).toBe('picture bytes');
  });

  it('keeps a copy of it, and serves that copy with no connection and without asking again', async () => {
    await worker.handled({ url: PICTURE, mode: 'cors' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    worker.network.online = false;
    worker.network.calls.length = 0;

    const again = await worker.handled({ url: PICTURE, mode: 'cors' });

    expect(await again.response?.text()).toBe('picture bytes');
    expect(worker.network.calls).toEqual([]);
  });

  it('keeps the logo the same way', async () => {
    const result = await worker.handled({ url: `${MEDIA}/business/b1/logo-0de78ab2c493.png`, mode: 'cors' });

    expect(result.intercepted).toBe(true);
  });

  it("keeps a person's picture the same way", async () => {
    const result = await worker.handled({ url: `${MEDIA}/users/u1/0db79337cbab.webp?cors=1`, mode: 'cors' });

    expect(result.intercepted).toBe(true);
  });

  it('answers with an empty failure, not a thrown error, when the picture cannot be fetched and is not kept', async () => {
    worker.network.online = false;

    const result = await worker.handled({ url: PICTURE, mode: 'cors' });

    expect(result.response?.status).toBe(504);
  });

  it('does not keep what the media domain refused, so a 403 is never the picture for the next year', async () => {
    worker.network.status = 403;
    const refused = await worker.handled({ url: PICTURE, mode: 'cors' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(refused.response?.status).toBe(403);

    worker.network.online = false;
    const later = await worker.handled({ url: PICTURE, mode: 'cors' });

    expect(later.response?.status).toBe(504);
  });

  it.each([
    ['a picture asked for without CORS (the page then loads it itself)', { url: PICTURE, mode: 'no-cors' }],
    ['something other than a picture', { url: PICTURE, mode: 'cors', destination: 'script' }],
    ['a path that is not a product picture or a logo', { url: `${MEDIA}/tracker/pixel.png`, mode: 'cors' }],
    ['a write', { url: PICTURE, mode: 'cors', method: 'PUT' }],
    ['the API', { url: `${ORIGIN}/api/products`, mode: 'cors', destination: '' }],
  ])('leaves %s alone', async (_label, request) => {
    const result = await worker.handled(request);

    expect(result.intercepted).toBe(false);
  });
});

describe('the files kept for working offline', () => {
  it('leaves out the map, which is large, needs the internet anyway and is opened by few', () => {
    const built = ['index.html', 'assets/index-B1.js', 'assets/map-canvas-BI.js', 'assets/map-canvas-Bp.css', 'assets/maplibre-gl-worker-CW.js', 'assets/index-B1.js.map', 'sw.js'];
    expect(built.filter(neededOffline)).toEqual(['index.html', 'assets/index-B1.js']);
  });
});
