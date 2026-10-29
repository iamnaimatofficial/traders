import { useQuery } from '@tanstack/react-query';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { withOfflineCopy } from '@/features/offline/snapshots';
import { fetchPaymentMethods } from './payment-methods.api';

/**
 * The payment methods a form may offer: the active ones from Settings, by name.
 *
 * Forms send the *name* — the server matches it to the method row, which is how a
 * payment is told apart as cash or not — so a name is all a picker needs.
 */

export const activePaymentMethodsQueryKey = ['payment-methods', 'options'] as const;

/** What a form offers before the list has loaded, or on a device that has never loaded it. */
export const FALLBACK_PAYMENT_METHODS = ['Cash', 'Bank', 'Other'] as const;

export function usePaymentMethodNames(): { names: readonly string[]; isReady: boolean } {
  const query = useQuery({
    queryKey: activePaymentMethodsQueryKey,
    queryFn: ({ signal }) =>
      // Kept on the device, so the sale screen can offer the shop's own methods offline.
      withOfflineCopy('paymentMethods', async () =>
        (await fetchPaymentMethods({ search: '', status: 'active', page: 1, pageSize: 100 }, signal)).data.map(
          (method) => method.name,
        ),
      ),
    staleTime: 5 * 60_000,
  });

  const names = query.data && query.data.length > 0 ? query.data : FALLBACK_PAYMENT_METHODS;
  return { names, isReady: query.isSuccess };
}

/**
 * The business's usual payment method, for a form that is about to choose one.
 *
 * `undefined` means "not known yet" — the settings are still loading — and tells
 * the form to wait rather than fall back to Cash and then keep it; `null` means
 * the business has none (or its settings could not be read).
 */
export function useDefaultPaymentMethod(): string | null | undefined {
  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => withOfflineCopy('business', () => fetchBusiness(signal)),
    staleTime: 5 * 60_000,
  });
  // A paused fetch (no network, nothing saved) will not answer; do not wait on it.
  if (business.isPending && business.fetchStatus !== 'paused') return undefined;
  return business.data?.defaultPaymentMethod || null;
}

/**
 * The method a new payment starts on: the business's own default if it is one of
 * the choices, otherwise Cash, otherwise the first there is.
 */
export function pickDefaultMethod(names: readonly string[], preferred?: string | null): string {
  const match = (wanted: string) => names.find((name) => name.toLowerCase() === wanted.trim().toLowerCase());
  return (preferred ? match(preferred) : undefined) ?? match('Cash') ?? names[0] ?? 'Cash';
}
