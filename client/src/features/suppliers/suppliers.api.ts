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

export const fetchSuppliers = (query: SuppliersQuery, signal?: AbortSignal): Promise<Paginated<Supplier>> =>
  apiList<Supplier>('/suppliers', { signal, query: { ...query } });

export const createSupplier = (payload: CreateSupplierPayload) =>
  apiRequest<Supplier>('/suppliers', { method: 'POST', body: payload });

export const updateSupplier = (id: string, payload: UpdateSupplierPayload) =>
  apiRequest<Supplier>(`/suppliers/${id}`, { method: 'PATCH', body: payload });
