import { useQuery } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import { ApiError } from '@/lib/api';
import { withOfflineCopy } from '@/features/offline/snapshots';
import { bankAccountsQueryKey, fetchBankAccounts } from './bank-accounts.api';
import type { BankAccount } from './bank-accounts.api';

export const activeBankAccountsQueryKey = [...bankAccountsQueryKey, 'active'] as const;

const NONE: BankAccount[] = [];

/**
 * Reads the active accounts again when the server has refused the one a form sent.
 *
 * A refusal of `bankAccountId` means the picker was offering an account that is no
 * longer open: someone closed it after the list was read, and the list is kept for
 * minutes. Without this the cashier would be refused again for the same account.
 * With it the closed account drops out, and the picker moves to one that is open.
 * Call it from a payment form's `onError`; any other failure is left alone.
 */
export function refreshBankAccountsAfterRefusal(queryClient: QueryClient, error: unknown): void {
  if (error instanceof ApiError && error.fieldErrors.bankAccountId) {
    void queryClient.invalidateQueries({ queryKey: activeBankAccountsQueryKey });
  }
}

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
