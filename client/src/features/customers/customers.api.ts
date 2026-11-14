import { apiList, apiRequest } from '@/lib/api';
import type { Paginated } from '@/lib/api';
import type { RouteDay } from '@/features/recovery/recovery.api';

export interface Customer {
  id: string;
  /** Human-readable customer number, e.g. `C-000123`. Issued on creation. */
  code: string;
  name: string;
  phone: string | null;
  address: string | null;
  typeId: string;
  type: { id: string; name: string; active: boolean };
  /** The recovery round this customer sits on; null when no round covers them. */
  areaId: string | null;
  area: { id: string; name: string; routeDay: RouteDay; active: boolean } | null;
  /** Decimal values arrive as strings so no precision is lost in JSON. */
  openingBalance: string;
  creditLimit: string | null;
  notes: string | null;
  /** How messages address them, e.g. "Ahmed bhai"; null falls back to the name. */
  addressAs: string | null;
  active: boolean;
  /** Asked not to be messaged automatically on WhatsApp. Absent on records from before it existed. */
  whatsappOptOut?: boolean;
  /** Recovery reminders are on hold for this customer. */
  remindersPaused: boolean;
  /** When a paused or needs-a-visit customer was last resumed; starts one more round. */
  remindersResumedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CustomersQuery {
  search: string;
  status: 'active' | 'inactive' | 'all';
  typeId: string;
  /** An area id, `all`, or `none` for the customers no round covers. */
  areaId: string;
  page: number;
  pageSize: number;
}

export interface CreateCustomerPayload {
  name: string;
  phone: string | null;
  address: string | null;
  typeId: string;
  areaId: string | null;
  openingBalance: string;
  creditLimit: string | null;
  notes: string | null;
  addressAs: string | null;
  active: boolean;
  whatsappOptOut?: boolean;
}

/** Opening balance is absent by design: it is fixed at creation. */
export type UpdateCustomerPayload = Partial<Omit<CreateCustomerPayload, 'openingBalance'>>;

export const customersQueryKey = (query?: Partial<CustomersQuery>) => ['customers', query ?? {}] as const;

/** The list's filters without its paging — what the totals band over it is asked. */
export type CustomerScope = Pick<CustomersQuery, 'search' | 'status' | 'typeId' | 'areaId'>;

export interface CustomerStats {
  customers: number;
  active: number;
  inactive: number;
  /** What the customers in scope owe, summed over those who owe anything. */
  receivable: string;
  /** How many of them owe something. */
  owing: number;
  /** Held on account for customers who have paid ahead, as a positive figure. */
  advance: string;
  inAdvance: number;
  /** Customers with a credit limit set — the denominator for `overLimit`. */
  withLimit: number;
  overLimit: number;
}

export const customerStatsQueryKey = (scope: CustomerScope) => ['customers', 'stats', scope] as const;

export const fetchCustomerStats = (scope: CustomerScope, signal?: AbortSignal) =>
  apiRequest<CustomerStats>('/customers/stats', { signal, query: { ...scope } });

export const fetchCustomers = (query: CustomersQuery, signal?: AbortSignal): Promise<Paginated<Customer>> =>
  apiList<Customer>('/customers', { signal, query: { ...query } });

export const createCustomer = (payload: CreateCustomerPayload) =>
  apiRequest<Customer>('/customers', { method: 'POST', body: payload });

export const updateCustomer = (id: string, payload: UpdateCustomerPayload) =>
  apiRequest<Customer>(`/customers/${id}`, { method: 'PATCH', body: payload });
