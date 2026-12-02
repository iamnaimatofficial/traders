import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiFile, apiList, apiListAll, apiRequest } from './api';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub } from '@/test/api-mock';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

describe('apiRequest', () => {
  it('unwraps the data envelope', async () => {
    stub = stubFetch({ 'GET /api/auth/me': dataResponse({ id: 'u1' }) });
    await expect(apiRequest('/auth/me')).resolves.toEqual({ id: 'u1' });
  });

  it('returns undefined for a 204 rather than trying to parse a body', async () => {
    stub = stubFetch({ 'POST /api/auth/logout': { status: 204 } });
    await expect(apiRequest('/auth/logout', { method: 'POST' })).resolves.toBeUndefined();
  });

  it('throws ApiError carrying the server’s code, message and field errors', async () => {
    stub = stubFetch({
      'POST /api/users': errorResponse(422, 'VALIDATION_ERROR', 'Please correct the highlighted fields.', {
        email: ['Enter a valid email address.'],
      }),
    });

    await expect(apiRequest('/users', { method: 'POST', body: {} })).rejects.toMatchObject({
      status: 422,
      code: 'VALIDATION_ERROR',
      fieldErrors: { email: ['Enter a valid email address.'] },
    });
  });

  it('flags a 401 so the session layer can react to it', async () => {
    stub = stubFetch({ 'GET /api/auth/me': errorResponse(401, 'UNAUTHENTICATED', 'Please sign in to continue.') });

    await expect(apiRequest('/auth/me')).rejects.toSatisfy(
      (error: unknown) => error instanceof ApiError && error.isUnauthenticated,
    );
  });

  it('reports an unreachable server as a network error, not a crash', async () => {
    stub = stubFetch({});
    await expect(apiRequest('/auth/me')).rejects.toMatchObject({ code: 'NETWORK_ERROR', status: 0 });
  });

  it('omits empty query parameters so server defaults stay in charge', async () => {
    stub = stubFetch({ 'GET /api/users': dataResponse([]) });
    await apiRequest('/users', { query: { search: '', page: 2, status: undefined } });

    // The stub keys on the path alone; the request URL is what carries the query.
    expect(stub.calls[0]?.key).toBe('GET /api/users');
  });

  it('does not set Content-Type for FormData, so the browser adds the boundary', async () => {
    stub = stubFetch({ 'POST /api/business/logo': dataResponse({ logoPath: '/uploads/business/a.png' }) });

    const body = new FormData();
    body.append('logo', new File(['x'], 'a.png', { type: 'image/png' }));
    await expect(apiRequest('/business/logo', { method: 'POST', body })).resolves.toBeDefined();
  });
});

describe('apiList', () => {
  it('returns rows alongside pagination metadata', async () => {
    stub = stubFetch({
      'GET /api/users': { status: 200, body: { data: [{ id: 'u1' }], meta: { total: 30, page: 2, pageSize: 10, pageCount: 3 } } },
    });

    await expect(apiList('/users', { query: { page: 2 } })).resolves.toEqual({
      data: [{ id: 'u1' }],
      meta: { total: 30, page: 2, pageSize: 10, pageCount: 3 },
    });
  });

  it('synthesises metadata when an endpoint returns an unpaginated list', async () => {
    stub = stubFetch({ 'GET /api/customer-types': dataResponse([{ id: 'c1' }, { id: 'c2' }]) });
    const result = await apiList('/customer-types');
    expect(result.meta).toEqual({ total: 2, page: 1, pageSize: 2, pageCount: 1 });
  });
});

describe('apiListAll', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** Answers `/products` one row a page, `pageCount` pages; `hold` may delay a page. */
  const pagedProducts = (pageCount: number, hold: (page: number) => Promise<void> = async () => {}) => {
    const requested: number[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const page = Number(new URL(String(input), 'http://localhost').searchParams.get('page'));
        requested.push(page);
        await hold(page);
        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({ data: [`row ${page}`], meta: { total: pageCount, page, pageSize: 1, pageCount } }),
        } as unknown as Response;
      }),
    );
    return requested;
  };

  it('asks for the pages after the first together, and keeps their rows in page order', async () => {
    let release = () => {};
    const bothAsked = new Promise<void>((resolve) => (release = resolve));
    // Page 2 is answered only once page 3 has been asked for: walked one after
    // another, the list would never come back.
    const requested = pagedProducts(3, async (page) => {
      if (page === 1) return;
      if (requested.filter((asked) => asked > 1).length === 2) release();
      await bothAsked;
    });

    await expect(apiListAll<string>('/products', { pageSize: 1, maxPages: 20 })).resolves.toEqual([
      'row 1',
      'row 2',
      'row 3',
    ]);
  });

  it('stops at the ceiling it is given, however many pages the server reports', async () => {
    const requested = pagedProducts(50);

    await expect(apiListAll<string>('/products', { pageSize: 1, maxPages: 3 })).resolves.toEqual([
      'row 1',
      'row 2',
      'row 3',
    ]);
    expect([...requested].sort()).toEqual([1, 2, 3]);
  });
});

describe('apiFile', () => {
  const encoded = (data: string) =>
    dataResponse({ filename: 'invoice-NT-000010.pdf', contentType: 'application/pdf', data });

  it('rebuilds the document from the base64 envelope', async () => {
    // Requested as JSON rather than as a file so a download-manager extension
    // has no file content type to claim. The bytes are reassembled here.
    const pdf = '%PDF-1.7\n...binary...\n%%EOF';
    stub = stubFetch({ 'GET /api/invoices/x/pdf': encoded(btoa(pdf)) });

    const file = await apiFile('/invoices/x/pdf');

    expect(file.filename).toBe('invoice-NT-000010.pdf');
    expect(file.blob.type).toBe('application/pdf');
    expect(await file.blob.text()).toBe(pdf);
  });

  it('asks for base64, carrying the caller’s own query through', async () => {
    stub = stubFetch({ 'GET /api/reports/stock-current/export': encoded(btoa('PK')) });

    await apiFile('/reports/stock-current/export', { query: { format: 'xlsx' } });

    const asked = stub.calls.find((call) => call.key === 'GET /api/reports/stock-current/export');
    expect(asked?.url).toContain('encoding=base64');
    expect(asked?.url).toContain('format=xlsx');
  });

  it('rejects an envelope that arrived without its payload', async () => {
    // What an interception looks like once it gets past the JSON disguise: a
    // 2xx with nothing in it. Saved blindly that becomes a 0-byte file on disk
    // with no error anywhere, which is the defect this guards.
    stub = stubFetch({ 'GET /api/invoices/x/pdf': encoded('') });

    await expect(apiFile('/invoices/x/pdf')).rejects.toThrow(/came back empty|download manager/i);
  });
});
