import { apiList, apiRequest } from '@/lib/api';
import type { Paginated } from '@/lib/api';

export interface CustomerType {
  id: string;
  name: string;
  active: boolean;
  /** How many customers use this type — shown so an admin can judge impact. */
  customerCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerTypesQuery {
  search: string;
  status: 'active' | 'inactive' | 'all';
  page: number;
  pageSize: number;
}

export const customerTypesQueryKey = (query?: Partial<CustomerTypesQuery>) => ['customer-types', query ?? {}] as const;

/** Options for a picker: active types only, in one page. */
export const activeCustomerTypesQueryKey = ['customer-types', 'options'] as const;

export const fetchCustomerTypes = (query: CustomerTypesQuery, signal?: AbortSignal): Promise<Paginated<CustomerType>> =>
  apiList<CustomerType>('/customer-types', { signal, query: { ...query } });

export async function fetchActiveCustomerTypes(signal?: AbortSignal): Promise<CustomerType[]> {
  const result = await apiList<CustomerType>('/customer-types', {
    signal,
    query: { status: 'active', pageSize: 100 },
  });
  return result.data;
}

export const createCustomerType = (payload: { name: string; active: boolean }) =>
  apiRequest<CustomerType>('/customer-types', { method: 'POST', body: payload });

export const updateCustomerType = (id: string, payload: { name?: string; active?: boolean }) =>
  apiRequest<CustomerType>(`/customer-types/${id}`, { method: 'PATCH', body: payload });
