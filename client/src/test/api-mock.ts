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
  body?: unknown;
}

export type RouteMap = Record<string, StubResponse | (() => StubResponse)>;

export interface FetchStub {
  /** Every request made, in order, as `METHOD /path`. */
  calls: { key: string; body: unknown }[];
  restore: () => void;
}

export function stubFetch(routes: RouteMap): FetchStub {
  const calls: { key: string; body: unknown }[] = [];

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
    }
    calls.push({ key, body: parsedBody });

    const route = routes[key];
    if (!route) {
      throw new Error(`Unexpected request: ${key}. Declared routes: ${Object.keys(routes).join(', ') || '(none)'}`);
    }

    const { status = 200, body } = typeof route === 'function' ? route() : route;

    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
    } as Response;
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
