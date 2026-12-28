import 'server-only';
import { headers } from 'next/headers';
import { settings } from '@/lib/settings';

const PATIENCE = 10_000;

/** The POS said no, or said nothing. `details` is its reason, or null when there is none to show. */
export class PosError extends Error {
  constructor(message, { status = null, details = null, cause } = {}) {
    super(message, { cause });
    this.name = 'PosError';
    this.status = status;
    this.details = details;
  }
}

/**
 * Asks the POS something, from this server only: the key must never reach a browser.
 * `client` is the customer's address, which the POS counts by to stop anyone who guesses.
 */
export async function askPos(path, { body, client } = {}) {
  let response;
  let answer = null;
  try {
    response = await fetch(`${settings.pos.url}/api/shop/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'x-shop-key': settings.pos.key, ...(client && { 'x-shop-client': client }), ...(body && { 'content-type': 'application/json' }) },
      body: body && JSON.stringify(body),
      cache: 'no-store',
      signal: AbortSignal.timeout(PATIENCE),
    });
    answer = await response.json().catch(() => null);
  } catch (cause) {
    throw new PosError('The POS did not answer.', { cause });
  }
  if (response.ok && answer?.data !== undefined) return answer.data;
  throw new PosError(answer?.error?.message ?? 'The POS gave an answer the shop cannot read.', { status: response.status, details: answer?.error?.details ?? null });
}

/**
 * Asks on behalf of the customer whose request this is. The proxy in front of the shop adds the address it saw
 * at the end; anything before that was written by the visitor and proves nothing.
 */
export const askForCustomer = async (path, body) => askPos(path, { body, client: (await headers()).get('x-forwarded-for')?.split(',').at(-1).trim() });
