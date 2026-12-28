import { apiList, apiRequest } from '@/lib/api';
import type { Paginated } from '@/lib/api';

/** An additional selling unit of a product: a carton of 24, a bundle of 12. */
export interface ProductUnit {
  id: string;
  unitId: string;
  unitName: string;
  /** Base units in one of this unit. */
  conversion: string;
  sellingPrice: string;
  wholesalePrice: string | null;
  /** Scanning this code selects the product *and* this unit. */
  barcode: string | null;
}

export interface ProductUnitPayload {
  unitId: string;
  conversion: string;
  sellingPrice: string;
  wholesalePrice: string | null;
  barcode: string | null;
}

export interface Product {
  id: string;
  name: string;
  sku: string;
  barcode: string | null;
  categoryId: string;
  category: { id: string; name: string; active: boolean };
  baseUnitId: string;
  /** The base unit's name — what stock and the product's own prices are per. */
  unit: string;
  /** Additional selling units, smallest conversion first. */
  units: ProductUnit[];
  /** Left out for someone who may not see costs. */
  purchasePrice?: string;
  sellingPrice: string;
  wholesalePrice: string | null;
  /** Read-only: maintained by the stock service, not by this module. */
  currentStock: string;
  minimumStock: string;
  imagePath: string | null;
  description: string | null;
  active: boolean;
  /** Shown in the online shop, and among its first products. */
  showOnline: boolean;
  featured: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProductsQuery {
  search: string;
  status: 'active' | 'inactive' | 'all';
  categoryId: string;
  /** Leaves out what has nothing on the shelf. */
  inStock?: 'true';
  /** In the online shop, or not. */
  online?: 'true' | 'false';
  page: number;
  pageSize: number;
}

export interface CreateProductPayload {
  name: string;
  sku: string;
  barcode: string | null;
  categoryId: string;
  baseUnitId: string;
  /** The whole set of additional selling units; on edit it replaces what was there. */
  units: ProductUnitPayload[];
  /** Required when adding a product; left out of an edit that must not touch the cost. */
  purchasePrice?: string;
  sellingPrice: string;
  wholesalePrice: string | null;
  minimumStock: string;
  description: string | null;
  active: boolean;
  showOnline: boolean;
  featured: boolean;
}

export type UpdateProductPayload = Partial<CreateProductPayload>;

export const productsQueryKey = (query?: Partial<ProductsQuery>) => ['products', query ?? {}] as const;

/** The list's filters without its paging — what the totals band over it is asked. */
export type ProductScope = Pick<ProductsQuery, 'search' | 'status' | 'categoryId' | 'inStock'>;

export interface ProductStats {
  products: number;
  active: number;
  inactive: number;
  /** Active products at or below their reorder level but not yet at zero. */
  lowStock: number;
  /** Active products with nothing left on the shelf. */
  outOfStock: number;
  /** What the stock on hand cost. Left out for someone who may not see costs. */
  stockValue?: string;
  /** What the same stock would fetch at the selling price. */
  retailValue: string;
}

export const productStatsQueryKey = (scope: ProductScope) => ['products', 'stats', scope] as const;

export const fetchProductStats = (scope: ProductScope, signal?: AbortSignal) =>
  apiRequest<ProductStats>('/products/stats', { signal, query: { ...scope } });

/**
 * One product, by id.
 *
 * Nested under the same `['products']` root as the list so that invalidating
 * after a save refreshes both, rather than leaving a stale detail page behind a
 * freshly updated table.
 */
export const productQueryKey = (id: string) => ['products', 'detail', id] as const;

export const fetchProducts = (query: ProductsQuery, signal?: AbortSignal): Promise<Paginated<Product>> =>
  apiList<Product>('/products', { signal, query: { ...query } });

export const fetchProduct = (id: string, signal?: AbortSignal) =>
  apiRequest<Product>(`/products/${id}`, { signal });

export const createProduct = (payload: CreateProductPayload) =>
  apiRequest<Product>('/products', { method: 'POST', body: payload });

export const updateProduct = (id: string, payload: UpdateProductPayload) =>
  apiRequest<Product>(`/products/${id}`, { method: 'PATCH', body: payload });

export function uploadProductImage(id: string, file: File) {
  const body = new FormData();
  body.append('image', file);
  return apiRequest<Product>(`/products/${id}/image`, { method: 'POST', body });
}

export const removeProductImage = (id: string) =>
  apiRequest<Product>(`/products/${id}/image`, { method: 'DELETE' });
