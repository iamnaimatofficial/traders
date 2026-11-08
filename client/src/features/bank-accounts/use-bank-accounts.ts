import { useQuery } from '@tanstack/react-query';
import { withOfflineCopy } from '@/features/offline/snapshots';
import { bankAccountsQueryKey, fetchBankAccounts } from './bank-accounts.api';
import type { BankAccount } from './bank-accounts.api';

export const activeBankAccountsQueryKey = [...bankAccountsQueryKey, 'active'] as const;

const NONE: BankAccount[] = [];

/**
 * The accounts a payment form may offer: the active ones, the default first.
 *
 * `isReady` is false until the list has really arrived, and a form that is about
 * to choose an account must wait for it. An empty list before it loads looks the
 * same as a shop with no accounts, and choosing then would mean choosing again
 * once the list lands — one account picked, then another.
 */
export function useActiveBankAccounts(): { accounts: BankAccount[]; isReady: boolean } {
  const query = useQuery({
    queryKey: activeBankAccountsQueryKey,
    queryFn: ({ signal }) =>
      // Kept on the device, so the sale screen can offer the shop's accounts offline.
      withOfflineCopy('bankAccounts', () => fetchBankAccounts({ active: true }, signal)),
    staleTime: 5 * 60_000,
  });

  return { accounts: query.data ?? NONE, isReady: query.isSuccess };
}
