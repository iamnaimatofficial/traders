import { apiList, apiRequest } from '@/lib/api';
import type { Paginated } from '@/lib/api';

/**
 * Units of measure — pcs, ctn, bundle, kg — are reference data managed in
 * Settings, on the same footing as categories and customer types.
 */
export interface Unit {
  id: string;
  name: string;
  active: boolean;
  /** Products that use this unit, as base or selling unit — shown so an admin can judge impact. */
  productCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface UnitsQuery {
  search: string;
  status: 'active' | 'inactive' | 'all';
  page: number;
  pageSize: number;
}

export const unitsQueryKey = (query?: Partial<UnitsQuery>) => ['units', query ?? {}] as const;

/** Options for a picker: active units only, in one page. */
export const activeUnitsQueryKey = ['units', 'options'] as const;

export const fetchUnits = (query: UnitsQuery, signal?: AbortSignal): Promise<Paginated<Unit>> =>
  apiList<Unit>('/units', { signal, query: { ...query } });

export async function fetchActiveUnits(signal?: AbortSignal): Promise<Unit[]> {
  const result = await apiList<Unit>('/units', { signal, query: { status: 'active', pageSize: 100 } });
  return result.data;
}

export const createUnit = (payload: { name: string; active: boolean }) =>
  apiRequest<Unit>('/units', { method: 'POST', body: payload });

export const updateUnit = (id: string, payload: { name?: string; active?: boolean }) =>
  apiRequest<Unit>(`/units/${id}`, { method: 'PATCH', body: payload });
