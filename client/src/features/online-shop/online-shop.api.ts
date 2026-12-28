import { apiRequest } from '@/lib/api';

export interface ProductsOnlineChange {
  /** `all` is every product in use, on whatever page of the list it is. */
  productIds: string[] | 'all';
  showOnline?: boolean;
  featured?: boolean;
}

export const setProductsOnline = (change: ProductsOnlineChange) =>
  apiRequest<{ changed: number }>('/products/online', { method: 'PATCH', body: change });
