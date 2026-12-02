import { apiListAll } from '@/lib/api';

/** Active customers as picker options, read from the customer endpoint. */
export interface CustomerOption {
  id: string;
  name: string;
  phone: string | null;
  /**
   * Carried so the picker can be searched by it. A shopkeeper often knows the
   * shop's street before its registered name, and the field already travels in
   * the response — this only stops it being thrown away.
   */
  address: string | null;
  creditLimit: string | null;
}

export const activeCustomerOptionsQueryKey = ['customers', 'options'] as const;

/**
 * The server caps `pageSize` at 100, and this used to request one page. A shop
 * with more than 100 active customers could not invoice the ones past the first
 * page, because they never appeared in the picker. Every page is read, with a
 * ceiling so a runaway list cannot be pulled into the browser unbounded.
 */
export const fetchActiveCustomerOptions = (signal?: AbortSignal): Promise<CustomerOption[]> =>
  apiListAll<CustomerOption>('/customers', { signal, query: { status: 'active' }, pageSize: 100, maxPages: 20 });
