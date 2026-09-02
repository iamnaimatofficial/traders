const API_URL = process.env.NEXT_PUBLIC_API_URL ?? '/api';

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string, public details?: unknown) { super(message); }
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, { credentials: 'include', ...options, headers: { ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }), ...options.headers } });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({ error: { message: 'The request failed.' } }));
    throw new ApiError(response.status, payload.error?.message ?? 'The request failed.', payload.error?.code, payload.error?.details);
  }
  if (response.status === 204) return undefined as T;
  return response.json();
}

export const jsonBody = (value: unknown): RequestInit => ({ body: JSON.stringify(value) });
