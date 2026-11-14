import { apiRequest } from '@/lib/api';

/** The lists whose size the settings menu shows beside their names. */
export type SummaryKey =
  | 'categories'
  | 'customerTypes'
  | 'units'
  | 'expenseCategories'
  | 'paymentMethods'
  | 'bankAccounts'
  | 'recoveryAreas'
  | 'users'
  | 'roles';

/**
 * How many records each settings list holds, inactive ones included.
 *
 * A list the signed-in user may not manage is absent rather than zero: the
 * server never reports the size of something the person cannot open.
 */
export type SettingsSummary = Partial<Record<SummaryKey, number>>;

export const settingsSummaryQueryKey = ['settings', 'summary'] as const;

export const fetchSettingsSummary = (signal?: AbortSignal) =>
  apiRequest<SettingsSummary>('/settings/summary', { signal });
