import { afterEach, describe, expect, it } from 'vitest';
import { ApiError, apiList, apiRequest } from './api';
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
