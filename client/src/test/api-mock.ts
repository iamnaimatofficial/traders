import { vi } from 'vitest';

/**
 * Minimal fetch stub.
 *
 * Tests declare the responses their screen should receive, keyed by
 * `METHOD /path`. Anything the component requests that was not declared fails
 * loudly rather than resolving to `undefined`, so an unnoticed extra request
 * cannot hide behind a passing test.
 */
export interface StubResponse {
  status?: number;
  /** JSON for API routes; a `Blob` for a document route read through `blob()`. */
  body?: unknown;
  headers?: Record<string, string>;
  /**
   * Milliseconds to wait before answering.
   *
   * Real responses arrive in an order the screen does not control — a record
   * already in the query cache resolves at once while the lists its selects
   * need are still on the wire. A test that answers everything instantly can
   * never reproduce that, so a route can be told to be slow.
   */
  delay?: number;
  /**
   * Holds the answer until this settles.
   *
   * For asserting what a screen does while a request is still on its way. A `delay`
   * cannot do that: it races the test's own clicks, and on a slow CI machine the
   * answer arrives first and the test fails.
   */
  until?: Promise<unknown>;
}

export type RouteMap = Record<string, StubResponse | (() => StubResponse)>;

export interface FetchStub {
  /**
   * Every request made, in order, keyed as `METHOD /path`.
   *
   * `url` keeps the query string, which `key` deliberately drops — routes are
   * declared by path, but a screen that must send a particular filter has to be
   * able to prove it did.
   */
  calls: { key: string; url: string; body: unknown }[];
  restore: () => void;
}

export function stubFetch(routes: RouteMap): FetchStub {
  const calls: { key: string; url: string; body: unknown }[] = [];

  const implementation = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const path = url.split('?')[0] ?? url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const key = `${method} ${path}`;

    let parsedBody: unknown = undefined;
    if (typeof init?.body === 'string') {
      try {
        parsedBody = JSON.parse(init.body);
      } catch {
        parsedBody = init.body;
      }
    } else if (init?.body instanceof FormData) {
      // An upload: kept as the form itself, so a test can read the fields and the file.
      parsedBody = init.body;
    }
    calls.push({ key, url, body: parsedBody });

    const route = routes[key];
    if (!route) {
      throw new Error(`Unexpected request: ${key}. Declared routes: ${Object.keys(routes).join(', ') || '(none)'}`);
    }

    const { status = 200, body, headers = {}, delay, until } = typeof route === 'function' ? route() : route;
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    if (until) await until;

    return {
      ok: status >= 200 && status < 300,
      status,
      headers: new Headers(headers),
      json: async () => body,
      blob: async () => (body instanceof Blob ? body : new Blob([JSON.stringify(body ?? null)])),
    } as unknown as Response;
  });

  vi.stubGlobal('fetch', implementation);

  return { calls, restore: () => vi.unstubAllGlobals() };
}

/** Success envelope produced by the API. */
export const dataResponse = (data: unknown, status = 200): StubResponse => ({ status, body: { data } });

/** Error envelope produced by the API. */
export const errorResponse = (
  status: number,
  code: string,
  message: string,
  fieldErrors?: Record<string, string[]>,
): StubResponse => ({
  status,
  body: { error: { code, message, ...(fieldErrors ? { details: { fieldErrors } } : {}) } },
});
