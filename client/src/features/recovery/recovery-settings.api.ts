import { apiRequest } from '@/lib/api';

/**
 * The recovery rules: when a customer counts as late, when each reminder goes out,
 * and when the account becomes a warning. Read by anyone signed in, changed by
 * whoever manages the business.
 */
export interface RecoverySettings {
  /** Days after an invoice before the customer counts as late. */
  agreedDays: number;
  /** The day the second reminder goes out. */
  reminder2Day: number;
  /** Days between reminders after the second. */
  repeatEveryDays: number;
  /** The most reminders for one overdue amount. */
  maxReminders: number;
  /** The day the account is shown as a warning. */
  warningDay: number;
  /** Null until the rules have been saved once: the defaults apply until then. */
  updatedAt: string | null;
  updatedByName: string | null;
}

export type RecoverySettingsPayload = Pick<
  RecoverySettings,
  'agreedDays' | 'reminder2Day' | 'repeatEveryDays' | 'maxReminders' | 'warningDay'
>;

export const recoverySettingsQueryKey = ['recovery-settings'] as const;

export const fetchRecoverySettings = (signal?: AbortSignal) =>
  apiRequest<RecoverySettings>('/recovery-settings', { signal });

export const updateRecoverySettings = (payload: Partial<RecoverySettingsPayload>) =>
  apiRequest<RecoverySettings>('/recovery-settings', { method: 'PUT', body: payload });
