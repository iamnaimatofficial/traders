import { useMemo } from 'react';
import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ComboboxOption } from '@/components/ui/combobox';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { ApiError } from '@/lib/api';
import { activeCustomerOptionsQueryKey, fetchActiveCustomerOptions } from '@/features/invoices/customer-options';
import { withOfflineCopy } from '@/features/offline/snapshots';
import { activeRecoveryAreasQueryKey, fetchActiveRecoveryAreas } from '@/features/recovery/recovery.api';
import { activeProductOptionsQueryKey, fetchActiveProductOptions } from '@/features/stock/product-options';
import type { ProductOption } from '@/features/stock/product-options';
import type { AreaChoice } from './starting-area';

/**
 * The lists an order is built from, taking an order and changing one alike: the
 * products, customers and areas to choose from.
 */

/**
 * The page's lists come through the device copies, so they are asked for with no
 * connection too: held back until online, a copy would never be reached.
 */
export const WORKS_OFFLINE = { networkMode: 'always', refetchOnReconnect: true } as const;

export interface OrderLookups {
  products: ProductOption[];
  customerOptions: ComboboxOption[];
  areaChoices: AreaChoice[];
  /** A booker with rounds opens shops only on them. */
  needsArea: boolean;
  /** What to show in place of the order while the lists are not ready; null when they are. */
  blocked: ReactNode | null;
}

/**
 * The lists an order is built from.
 *
 * `keep` is a customer who has to stay choosable though they are no longer on the
 * active list, such as one switched off since the order being changed was taken.
 */
export function useOrderLookups(userId: string, keep?: { id: string; name: string } | null): OrderLookups {
  const products = useQuery({
    queryKey: activeProductOptionsQueryKey,
    queryFn: ({ signal }) => withOfflineCopy('products', () => fetchActiveProductOptions(signal)),
    ...WORKS_OFFLINE,
  });
  const customers = useQuery({
    queryKey: activeCustomerOptionsQueryKey,
    queryFn: ({ signal }) => withOfflineCopy('customers', () => fetchActiveCustomerOptions(signal)),
    ...WORKS_OFFLINE,
  });
  const areas = useQuery({
    queryKey: activeRecoveryAreasQueryKey,
    queryFn: ({ signal }) => withOfflineCopy('areas', () => fetchActiveRecoveryAreas(signal)),
    ...WORKS_OFFLINE,
    staleTime: 5 * 60_000,
  });

  // A booker with rounds opens shops only on them; one with none, anywhere.
  const ownAreas = useMemo(
    () => (areas.data ?? []).filter((area) => area.bookers.some((booker) => booker.id === userId)),
    [areas.data, userId],
  );
  const areaChoices = ownAreas.length > 0 ? ownAreas : (areas.data ?? []);

  const keepId = keep?.id;
  const keepName = keep?.name;
  const customerOptions = useMemo<ComboboxOption[]>(() => {
    const list: ComboboxOption[] = (customers.data ?? []).map((customer) => ({
      value: customer.id,
      label: customer.name,
      description: [customer.phone, customer.address].filter(Boolean).join(' · ') || undefined,
    }));
    if (keepId && !list.some((option) => option.value === keepId)) list.push({ value: keepId, label: keepName ?? '' });
    return list;
  }, [customers.data, keepId, keepName]);

  const unreachable = (failure: unknown) => failure instanceof ApiError && failure.status === 0;
  let blocked: ReactNode | null = null;
  if ((!products.data && unreachable(products.error)) || (!customers.data && unreachable(customers.error))) {
    blocked = (
      <ErrorState
        title="Not available offline yet"
        message="This phone has no saved copy of the products and customers. Open Book order once while connected and it will keep one."
      />
    );
  } else if (products.isPending || customers.isPending) {
    blocked = <LoadingState label="Loading products…" />;
  } else if ((products.isError && !products.data) || (customers.isError && !customers.data)) {
    blocked = (
      <ErrorState
        message={(products.error ?? customers.error)?.message ?? 'The order page could not be loaded.'}
        onRetry={() => {
          void products.refetch();
          void customers.refetch();
        }}
      />
    );
  }

  return {
    products: products.data ?? [],
    customerOptions,
    areaChoices,
    needsArea: ownAreas.length > 0,
    blocked,
  };
}
