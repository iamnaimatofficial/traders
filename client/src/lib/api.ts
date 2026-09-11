/**
 * API client.
 *
 * The single place the browser talks to the server. It encodes the response
 * contract (`{ data, meta }` on success, `{ error: { code, message, details } }`
 * on failure) so no component has to unwrap envelopes or guess at error shapes.
 *
 * Requests always send credentials: the session lives in an HTTP-only cookie
 * that JavaScript cannot read, which is why there is no token handling here.
 */

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '/api';

export type FieldErrors = Record<string, string[]>;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fieldErrors: FieldErrors;

  constructor(status: number, code: string, message: string, fieldErrors: FieldErrors = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
  }

  /** The session is gone or was never established — the app must sign the user out. */
  get isUnauthenticated(): boolean {
    return this.status === 401;
  }

  get isForbidden(): boolean {
    return this.status === 403;
  }
}

export interface PaginationMeta {
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export interface Paginated<T> {
  data: T[];
  meta: PaginationMeta;
}

interface ErrorBody {
  error?: { code?: string; message?: string; details?: { fieldErrors?: FieldErrors } };
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Serialised as JSON. Pass a FormData instance for uploads instead. */
  body?: unknown;
  signal?: AbortSignal;
  query?: Record<string, string | number | boolean | undefined | null>;
}

function buildUrl(path: string, query?: RequestOptions['query']): string {
  const url = `${API_BASE_URL}${path}`;
  if (!query) return url;

  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    // Omitting empty values keeps the server's defaults in charge rather than
    // sending `search=undefined`.
    if (value === undefined || value === null || value === '') continue;
    params.set(key, String(value));
  }
  const search = params.toString();
  return search ? `${url}?${search}` : url;
}

async function toApiError(response: Response): Promise<ApiError> {
  let body: ErrorBody = {};
  try {
    body = (await response.json()) as ErrorBody;
  } catch {
    // A non-JSON failure means the request never reached the API — a proxy or
    // gateway answered instead.
  }

  return new ApiError(
    response.status,
    body.error?.code ?? 'UNKNOWN_ERROR',
    body.error?.message ?? 'The request could not be completed. Please try again.',
    body.error?.details?.fieldErrors ?? {},
  );
}

/**
 * Performs a request and unwraps the `data` envelope.
 * Throws `ApiError` for any non-2xx response so TanStack Query can treat it as
 * a failure rather than leaving components to inspect status codes.
 */
export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, signal, query } = options;
  const isFormData = body instanceof FormData;

  let response: Response;
  try {
    response = await fetch(buildUrl(path, query), {
      method,
      credentials: 'include',
      signal,
      // The browser must set the multipart boundary itself, so Content-Type is
      // only declared for JSON payloads.
      headers: isFormData || body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: isFormData ? body : body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the server. Check your connection and try again.');
  }

  if (!response.ok) throw await toApiError(response);
  if (response.status === 204) return undefined as T;

  const payload = (await response.json()) as { data: T };
  return payload.data;
}

export interface FileResponse {
  blob: Blob;
  /** From `Content-Disposition`, when the server suggested one. */
  filename: string | null;
}

/** Reads the filename the server suggested, preferring the RFC 5987 form. */
function filenameFrom(disposition: string | null): string | null {
  if (!disposition) return null;
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  if (encoded?.[1]) {
    try {
      return decodeURIComponent(encoded[1]);
    } catch {
      // Malformed encoding: fall back to the plain form.
    }
  }
  const plain = /filename="([^"]+)"/i.exec(disposition);
  return plain?.[1] ?? null;
}

/**
 * Fetches a generated document as bytes.
 *
 * Used where the browser must hold the file itself — an in-app preview, or a
 * download it can trigger without leaving the page. Plain links remain the
 * default for exports; this exists for the one screen that previews a PDF
 * before printing it.
 */
export async function apiFile(
  path: string,
  options: { signal?: AbortSignal; query?: RequestOptions['query'] } = {},
): Promise<FileResponse> {
  let response: Response;
  try {
    response = await fetch(buildUrl(path, options.query), { credentials: 'include', signal: options.signal });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the server. Check your connection and try again.');
  }

  if (!response.ok) throw await toApiError(response);

  const blob = await response.blob();

  // A 2xx with nothing in it is not a file. A download-manager extension — IDM's
  // "advanced browser integration" is the one seen here — hooks the network
  // layer, claims any response carrying `Content-Disposition: attachment`, and
  // answers the page with `204 Intercepted by the IDM Advanced Integration`. The
  // extension then re-fetches the URL from its own process, without the session
  // cookie, and gets refused.
  //
  // Saved blindly that lands on disk as a 0-byte PDF with no error anywhere, so
  // it is rejected here instead. Callers ask for `inline` precisely so this does
  // not happen; this is the net under that.
  if (response.status === 204 || blob.size === 0) {
    throw new ApiError(
      response.status,
      'EMPTY_FILE',
      'The file came back empty. A download manager extension may have intercepted it — disable it for this site, or use Print instead.',
    );
  }

  return { blob, filename: filenameFrom(response.headers.get('content-disposition')) };
}

/** Variant that preserves pagination metadata alongside the rows. */
export async function apiList<T>(path: string, options: RequestOptions = {}): Promise<Paginated<T>> {
  const { method = 'GET', signal, query } = options;

  const response = await fetch(buildUrl(path, query), { method, credentials: 'include', signal });
  if (!response.ok) throw await toApiError(response);

  const payload = (await response.json()) as { data: T[]; meta?: PaginationMeta };
  return {
    data: payload.data,
    meta: payload.meta ?? { total: payload.data.length, page: 1, pageSize: payload.data.length, pageCount: 1 },
  };
}
