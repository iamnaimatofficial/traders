import { apiList } from '@/lib/api';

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
 * page, because they never appeared in the picker. The pages are walked, with a
 * ceiling so a runaway list cannot be pulled into the browser unbounded.
 */
const PAGE_SIZE = 100;
const MAX_PAGES = 20;

export async function fetchActiveCustomerOptions(signal?: AbortSignal): Promise<CustomerOption[]> {
  const first = await apiList<CustomerOption>('/customers', {
    signal,
    query: { status: 'active', pageSize: PAGE_SIZE, page: 1 },
  });

  const options = [...first.data];
  const pages = Math.min(first.meta.pageCount, MAX_PAGES);

  for (let page = 2; page <= pages; page += 1) {
    const next = await apiList<CustomerOption>('/customers', {
      signal,
      query: { status: 'active', pageSize: PAGE_SIZE, page },
    });
    options.push(...next.data);
  }

  return options;
}
