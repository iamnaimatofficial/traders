import type { InvalidateQueryFilters } from '@tanstack/react-query';
import { apiPickerList } from '@/lib/api';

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
 * The server once capped `pageSize` at 100 and this requested one page, so a shop
 * with more than 100 active customers could not invoice the ones past it: they
 * never appeared in the picker. The whole list comes in one request now.
 */
export const fetchActiveCustomerOptions = (signal?: AbortSignal): Promise<CustomerOption[]> =>
  apiPickerList<CustomerOption>('/customers', { signal, query: { status: 'active' } });

/**
 * Every customer query except the picker list: what goes out of date when money
 * moves (a sale, a payment, an adjustment, a cancellation) or reminders are paused.
 *
 * Those change balances, statements and recovery status, and none of what the
 * picker holds: name, phone, address, credit limit. Marked out of date with the
 * rest, the whole list would be downloaded again before the next sale for nothing.
 * Editing a customer is the one change that reaches the picker, and it marks all
 * of `['customers']`.
 */
export const customerQueriesExceptPicker = {
  queryKey: ['customers'],
  predicate: (query) => query.queryKey[1] !== activeCustomerOptionsQueryKey[1],
} satisfies InvalidateQueryFilters;
