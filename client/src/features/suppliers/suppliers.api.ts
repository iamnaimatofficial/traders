import { apiList, apiRequest } from '@/lib/api';
import type { Paginated } from '@/lib/api';

export interface Supplier {
  id: string;
  companyName: string;
  contactPerson: string | null;
  phone: string | null;
  address: string | null;
  openingBalance: string;
  notes: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SuppliersQuery {
  search: string;
  status: 'active' | 'inactive' | 'all';
  page: number;
  pageSize: number;
}

export interface CreateSupplierPayload {
  companyName: string;
  contactPerson: string | null;
  phone: string | null;
  address: string | null;
  openingBalance: string;
  notes: string | null;
  active: boolean;
}

/** Opening balance is absent by design: it is fixed at creation. */
export type UpdateSupplierPayload = Partial<Omit<CreateSupplierPayload, 'openingBalance'>>;

export const suppliersQueryKey = (query?: Partial<SuppliersQuery>) => ['suppliers', query ?? {}] as const;

/** The list's filters without its paging — what the totals band over it is asked. */
export type SupplierScope = Pick<SuppliersQuery, 'search' | 'status'>;

export interface SupplierStats {
  suppliers: number;
  active: number;
  inactive: number;
  /** What is owed to the suppliers in scope, summed over those owed anything. */
  payable: string;
  /** How many of them are owed something. */
  owed: number;
  /** Paid to suppliers ahead of delivery, as a positive figure. */
  advance: string;
  inAdvance: number;
}

export const supplierStatsQueryKey = (scope: SupplierScope) => ['suppliers', 'stats', scope] as const;

export const fetchSupplierStats = (scope: SupplierScope, signal?: AbortSignal) =>
  apiRequest<SupplierStats>('/suppliers/stats', { signal, query: { ...scope } });

export const fetchSuppliers = (query: SuppliersQuery, signal?: AbortSignal): Promise<Paginated<Supplier>> =>
  apiList<Supplier>('/suppliers', { signal, query: { ...query } });

export const createSupplier = (payload: CreateSupplierPayload) =>
  apiRequest<Supplier>('/suppliers', { method: 'POST', body: payload });

export const updateSupplier = (id: string, payload: UpdateSupplierPayload) =>
  apiRequest<Supplier>(`/suppliers/${id}`, { method: 'PATCH', body: payload });
