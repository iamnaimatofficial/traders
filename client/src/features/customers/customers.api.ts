import { apiList, apiRequest } from '@/lib/api';
import type { Paginated } from '@/lib/api';

export interface Customer {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  typeId: string;
  type: { id: string; name: string; active: boolean };
  /** Decimal values arrive as strings so no precision is lost in JSON. */
  openingBalance: string;
  creditLimit: string | null;
  notes: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CustomersQuery {
  search: string;
  status: 'active' | 'inactive' | 'all';
  typeId: string;
  page: number;
  pageSize: number;
}

export interface CreateCustomerPayload {
  name: string;
  phone: string | null;
  address: string | null;
  typeId: string;
  openingBalance: string;
  creditLimit: string | null;
  notes: string | null;
  active: boolean;
}

/** Opening balance is absent by design: it is fixed at creation. */
export type UpdateCustomerPayload = Partial<Omit<CreateCustomerPayload, 'openingBalance'>>;

export const customersQueryKey = (query?: Partial<CustomersQuery>) => ['customers', query ?? {}] as const;

export const fetchCustomers = (query: CustomersQuery, signal?: AbortSignal): Promise<Paginated<Customer>> =>
  apiList<Customer>('/customers', { signal, query: { ...query } });

export const createCustomer = (payload: CreateCustomerPayload) =>
  apiRequest<Customer>('/customers', { method: 'POST', body: payload });

export const updateCustomer = (id: string, payload: UpdateCustomerPayload) =>
  apiRequest<Customer>(`/customers/${id}`, { method: 'PATCH', body: payload });
