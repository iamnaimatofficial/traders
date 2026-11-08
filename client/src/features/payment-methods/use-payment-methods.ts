import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { withOfflineCopy } from '@/features/offline/snapshots';
import { fetchPaymentMethods } from './payment-methods.api';

/**
 * The payment methods a form may offer: the active ones from Settings.
 *
 * Forms send the *name* — the server matches it to the method row, which is how a
 * payment is told apart as cash or not. The `isCash` flag rides along because the
 * form needs the same answer the server will give: a bank account is asked for
 * only when the money did not go through the drawer.
 */

export interface PaymentMethodOption {
  name: string;
  /** Whether money moved this way counts towards cash in hand. */
  isCash: boolean;
}

export const activePaymentMethodsQueryKey = ['payment-methods', 'options'] as const;

/** What a form offers before the list has loaded, or on a device that has never loaded it. */
export const FALLBACK_PAYMENT_METHODS: readonly PaymentMethodOption[] = [
  { name: 'Cash', isCash: true },
  { name: 'Bank', isCash: false },
  { name: 'Other', isCash: false },
];

/**
 * Reads the list as it may have been stored.
 *
 * A device copy made before methods carried their cash flag is a plain list of
 * names. It is still good, so it is read rather than thrown away: the only method
 * known to be cash then is the one called Cash, which is how the flag started out.
 * The next successful fetch replaces the copy with the full shape.
 */
export function normalisePaymentMethodOptions(
  stored: readonly (string | PaymentMethodOption)[],
): PaymentMethodOption[] {
  return stored.map((entry) =>
    typeof entry === 'string' ? { name: entry, isCash: entry.toLowerCase() === 'cash' } : entry,
  );
}

export function usePaymentMethodOptions(): { options: readonly PaymentMethodOption[]; isReady: boolean } {
  const query = useQuery({
    queryKey: activePaymentMethodsQueryKey,
    queryFn: ({ signal }) =>
      // Kept on the device, so the sale screen can offer the shop's own methods offline.
      withOfflineCopy('paymentMethods', async () =>
        (await fetchPaymentMethods({ search: '', status: 'active', page: 1, pageSize: 100 }, signal)).data.map(
          (method): PaymentMethodOption => ({ name: method.name, isCash: method.isCash }),
        ),
      ),
    // The cache may hold an older device copy; reading it here covers both shapes.
    select: normalisePaymentMethodOptions,
    staleTime: 5 * 60_000,
  });

  const options = query.data && query.data.length > 0 ? query.data : FALLBACK_PAYMENT_METHODS;
  return { options, isReady: query.isSuccess };
}

export function usePaymentMethodNames(): { names: readonly string[]; isReady: boolean } {
  const { options, isReady } = usePaymentMethodOptions();
  // Memoised: a form lists `names` among its effect dependencies.
  const names = useMemo(() => options.map((option) => option.name), [options]);
  return { names, isReady };
}

/**
 * Whether the method called `name` counts as cash — `undefined` when it is not one
 * of the options, so a caller can tell "not cash" from "not known". Spelled the
 * way the method picker matches: ignoring case and surrounding spaces.
 */
export function isCashMethod(options: readonly PaymentMethodOption[], name: string): boolean | undefined {
  const wanted = name.trim().toLowerCase();
  return options.find((option) => option.name.toLowerCase() === wanted)?.isCash;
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
