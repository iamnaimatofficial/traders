import { apiList } from '@/lib/api';

/**
 * Active products as picker options.
 *
 * Read from the product endpoint rather than duplicated here, so the option
 * list and the catalogue can never disagree about what exists.
 */
export interface ProductOption {
  id: string;
  name: string;
  sku: string;
  unit: string;
  currentStock: string;
  /** Catalogue price, used to pre-fill an invoice line. */
  sellingPrice: string;
}

export const activeProductOptionsQueryKey = ['products', 'options'] as const;

export async function fetchActiveProductOptions(signal?: AbortSignal): Promise<ProductOption[]> {
  const result = await apiList<ProductOption>('/products', {
    signal,
    query: { status: 'active', pageSize: 100 },
  });
  return result.data;
}
