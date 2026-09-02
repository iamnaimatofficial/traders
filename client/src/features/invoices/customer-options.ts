import { apiList } from '@/lib/api';

/** Active customers as picker options, read from the customer endpoint. */
export interface CustomerOption {
  id: string;
  name: string;
  phone: string | null;
  creditLimit: string | null;
}

export const activeCustomerOptionsQueryKey = ['customers', 'options'] as const;

export async function fetchActiveCustomerOptions(signal?: AbortSignal): Promise<CustomerOption[]> {
  const result = await apiList<CustomerOption>('/customers', { signal, query: { status: 'active', pageSize: 100 } });
  return result.data;
}
