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
  /** The name the server chose for the document. */
  filename: string | null;
}

/** A document delivered as JSON: its bytes base64-encoded, with its real type. */
interface EncodedDocument {
  filename: string;
  contentType: string;
  data: string;
}

/**
 * Rebuilds the file from the base64 the server sent.
 *
 * Decoded through a byte array rather than handed to `Blob` as a string: a PDF
 * is binary, and `atob` yields a string of char codes that must be copied out
 * one byte at a time or the blob ends up mangled by text encoding.
 */
function base64ToBlob(data: string, contentType: string): Blob {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new Blob([bytes], { type: contentType });
}

/**
 * Fetches a generated document as bytes.
 *
 * Asks the server for base64 inside a JSON envelope rather than for the file
 * itself, and rebuilds the blob here. That indirection exists for one reason:
 * download-manager extensions. IDM's "advanced browser integration" hooks the
 * network layer and claims any response whose `Content-Type` is a file type it
 * recognises — `application/pdf` included. It does so for a `fetch()` from
 * inside the page exactly as for a navigation, and regardless of whether the
 * disposition is `attachment` or `inline`. The page is answered with
 * `204 Intercepted by the IDM Advanced Integration` and an empty body, while the
 * extension re-requests the URL from its own process, where the session cookie
 * does not exist, and is refused. The result is a 0-byte file and no error.
 *
 * Nothing the page can send opts out of that, because the decision is made on
 * the response. JSON is not a file type, so there is nothing to match against;
 * the bytes arrive intact and the blob is assembled here, with the real content
 * type, from data the browser already holds.
 *
 * The cost is roughly a third more bytes on the wire. For the documents this app
 * produces that is a rounding error against a download that silently fails.
 */
export async function apiFile(
  path: string,
  options: { signal?: AbortSignal; query?: RequestOptions['query'] } = {},
): Promise<FileResponse> {
  const document = await apiRequest<EncodedDocument>(path, {
    signal: options.signal,
    query: { ...options.query, encoding: 'base64' },
  });

  // An envelope that arrived without its payload is a failure, not an empty
  // file. Saving it blindly is what put a 0-byte PDF on disk.
  if (!document?.data) {
    throw new ApiError(
      0,
      'EMPTY_FILE',
      'The file came back empty. A download manager extension may have intercepted it — disable it for this site, or use Print instead.',
    );
  }

  return { blob: base64ToBlob(document.data, document.contentType), filename: document.filename };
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

/**
 * Every row of a list, for a screen that needs the whole of it, such as the sale
 * screen's customer and product pickers.
 *
 * The first page says how many there are, and the rest are asked for together.
 * Walked one after another, a shop of a thousand customers and eight hundred
 * products made the sale screen wait on ten requests in a row before it opened.
 *
 * `maxPages` is a ceiling, so a runaway list cannot be pulled into the browser
 * unbounded.
 */
export async function apiListAll<T>(
  path: string,
  options: Omit<RequestOptions, 'method' | 'body'> & { pageSize: number; maxPages: number },
): Promise<T[]> {
  const { pageSize, maxPages, query, signal } = options;
  const page = (number: number) => apiList<T>(path, { signal, query: { ...query, pageSize, page: number } });

  const first = await page(1);
  const rest = Array.from({ length: Math.min(first.meta.pageCount, maxPages) - 1 }, (_, index) => page(index + 2));
  return [first, ...(await Promise.all(rest))].flatMap((result) => result.data);
}
