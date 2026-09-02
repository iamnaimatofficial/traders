import { apiList } from '@/lib/api';

/**
 * Active suppliers as picker options.
 *
 * Read from the supplier endpoint, mirroring the customer and product option
 * lists, so a picker and the list screen can never disagree about what exists.
 */
export interface SupplierOption {
  id: string;
  companyName: string;
  contactPerson: string | null;
}

export const activeSupplierOptionsQueryKey = ['suppliers', 'options'] as const;

export async function fetchActiveSupplierOptions(signal?: AbortSignal): Promise<SupplierOption[]> {
  const result = await apiList<SupplierOption>('/suppliers', {
    signal,
    query: { status: 'active', pageSize: 100 },
  });
  return result.data;
}
