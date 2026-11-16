import { apiList, apiRequest } from '@/lib/api';
import type { Paginated } from '@/lib/api';
import type { Payment } from '@/features/payments/payments.api';

/**
 * The shop's own bank accounts and mobile wallets — where money goes into or comes
 * out of when a payment is not cash. The payment method says how it moved; the
 * account says where. Each account also names the method that reaches it, so a
 * JazzCash payment is offered the JazzCash wallet rather than a bank account.
 *
 * Accounts are deactivated rather than deleted, because payments point at them.
 */
export interface BankAccount {
  id: string;
  bankName: string;
  accountTitle: string;
  accountNumber: string;
  /** Stored without spaces and in upper case. */
  iban: string | null;
  /**
   * The payment method that reaches it: Bank, JazzCash, Easypaisa. Null on an
   * account from before accounts named one, and missing from a device copy saved
   * before then — read it with `?.`.
   */
  paymentMethod: { id: string; name: string } | null;
  /** At most one account is the default, and it is always active. */
  isDefault: boolean;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BankAccountPayload {
  /** One of the shop's active, non-cash methods. */
  paymentMethodId: string;
  bankName: string;
  accountTitle: string;
  accountNumber: string;
  /** Blank clears it. */
  iban?: string | null;
}

export interface BankAccountUpdate extends Partial<BankAccountPayload> {
  active?: boolean;
  /** Only ever `true`: a default is replaced by making another account the default. */
  isDefault?: true;
}

/** Received from customers and paid out to suppliers over a range, for one account. */
export interface BankAccountSummaryRow {
  /** `null` is the "Not recorded" row: bank payments that name no account. */
  account: BankAccount | null;
  receivedCount: number;
  receivedTotal: string;
  paidOutCount: number;
  paidOutTotal: string;
}

export interface BankAccountRangeQuery {
  dateFrom?: string;
  dateTo?: string;
}

export interface BankAccountPaymentsQuery extends BankAccountRangeQuery {
  page?: number;
  pageSize?: number;
}

export const bankAccountsQueryKey = ['bank-accounts'] as const;

/**
 * What the bank accounts page reads: the totals per account and the payments behind
 * them. Anything that records a payment makes these stale, so it invalidates this
 * key beside `['payments']`; the accounts themselves (and the pickers' lists) are
 * under `bankAccountsQueryKey` and do not change when a payment is taken.
 */
export const bankAccountActivityQueryKey = [...bankAccountsQueryKey, 'activity'] as const;

export const fetchBankAccounts = (query: { active?: boolean } = {}, signal?: AbortSignal) =>
  apiRequest<BankAccount[]>('/bank-accounts', { signal, query: { active: query.active } });

export const createBankAccount = (payload: BankAccountPayload) =>
  apiRequest<BankAccount>('/bank-accounts', { method: 'POST', body: payload });

export const updateBankAccount = (id: string, payload: BankAccountUpdate) =>
  apiRequest<BankAccount>(`/bank-accounts/${id}`, { method: 'PATCH', body: payload });

export const fetchBankAccountSummary = (query: BankAccountRangeQuery = {}, signal?: AbortSignal) =>
  apiRequest<BankAccountSummaryRow[]>('/bank-accounts/summary', { signal, query: { ...query } });

/** `none` is the "Not recorded" bucket the summary reports. */
export const fetchBankAccountPayments = (
  id: string | 'none',
  query: BankAccountPaymentsQuery = {},
  signal?: AbortSignal,
): Promise<Paginated<Payment>> =>
  apiList<Payment>(`/bank-accounts/${id}/payments`, { signal, query: { ...query } });
