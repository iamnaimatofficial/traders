import { apiList, apiRequest } from '@/lib/api';
import type { Paginated } from '@/lib/api';

export interface Category {
  id: string;
  name: string;
  description: string | null;
  active: boolean;
  productCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface CategoriesQuery {
  search: string;
  status: 'active' | 'inactive' | 'all';
  page: number;
  pageSize: number;
}

export const categoriesQueryKey = (query?: Partial<CategoriesQuery>) => ['categories', query ?? {}] as const;

/** Options for a picker: active categories only, in one page. */
export const activeCategoriesQueryKey = ['categories', 'options'] as const;

export const fetchCategories = (query: CategoriesQuery, signal?: AbortSignal): Promise<Paginated<Category>> =>
  apiList<Category>('/categories', { signal, query: { ...query } });

export async function fetchActiveCategories(signal?: AbortSignal): Promise<Category[]> {
  const result = await apiList<Category>('/categories', { signal, query: { status: 'active', pageSize: 100 } });
  return result.data;
}

export const createCategory = (payload: { name: string; description: string | null; active: boolean }) =>
  apiRequest<Category>('/categories', { method: 'POST', body: payload });

export const updateCategory = (id: string, payload: { name?: string; description?: string | null; active?: boolean }) =>
  apiRequest<Category>(`/categories/${id}`, { method: 'PATCH', body: payload });
