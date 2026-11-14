import { prisma } from '../../config/prisma.js';
import { unprocessable } from '../../utils/app-error.js';
import { RECOVERY_SETTINGS_COPY, type UpdateRecoverySettingsInput } from './recovery-settings.schema.js';
import { recoveryCacheRefresher } from './status-cache.js';

/**
 * The recovery rules, chosen in Settings → Recovery: when a customer counts as late,
 * when the second reminder goes out, how often after that, how many in all, and when
 * the account becomes a warning.
 *
 * These apply with WhatsApp off, because the status shown in the app comes from them
 * too. A missing row is the defaults, so a shop that has never opened the page works.
 */

export interface RecoverySettingsView {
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
  updatedAt: string | null;
  updatedByName: string | null;
}

export const DEFAULT_RECOVERY_SETTINGS: RecoverySettingsView = {
  agreedDays: 7,
  reminder2Day: 15,
  repeatEveryDays: 4,
  maxReminders: 6,
  warningDay: 21,
  updatedAt: null,
  updatedByName: null,
};

export async function getRecoverySettings(): Promise<RecoverySettingsView> {
  const row = await prisma.recoverySettings.findUnique({ where: { id: 1 } });
  if (!row) return { ...DEFAULT_RECOVERY_SETTINGS };
  return {
    agreedDays: row.agreedDays,
    reminder2Day: row.reminder2Day,
    repeatEveryDays: row.repeatEveryDays,
    maxReminders: row.maxReminders,
    warningDay: row.warningDay,
    updatedAt: row.updatedAt.toISOString(),
    updatedByName: row.updatedByName,
  };
}

export async function updateRecoverySettings(
  changes: UpdateRecoverySettingsInput,
  actor: { name: string },
): Promise<RecoverySettingsView> {
  const current = await getRecoverySettings();
  // Judged on what the settings will be, not on what was sent: raising only
  // `agreedDays` can leave a stored Reminder 2 or warning on the wrong side of it.
  const merged = { ...current, ...definedOnly(changes) };

  const fieldErrors: Record<string, string[]> = {};
  if (merged.reminder2Day < merged.agreedDays + 2 || merged.reminder2Day > 90) {
    fieldErrors.reminder2Day = [RECOVERY_SETTINGS_COPY.reminder2Day];
  }
  if (merged.warningDay <= merged.agreedDays || merged.warningDay > 120) {
    fieldErrors.warningDay = [RECOVERY_SETTINGS_COPY.warningDay];
  }
  if (Object.keys(fieldErrors).length > 0) {
    throw unprocessable('Please correct the highlighted fields.', { fieldErrors });
  }

  const data = {
    agreedDays: merged.agreedDays,
    reminder2Day: merged.reminder2Day,
    repeatEveryDays: merged.repeatEveryDays,
    maxReminders: merged.maxReminders,
    warningDay: merged.warningDay,
    updatedByName: actor.name,
  };
  await prisma.recoverySettings.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data });
  // Every status depends on these rules, so the cached statuses are rebuilt before
  // answering. The refresher never rejects: a failed rebuild is logged, and the
  // 5-minute rebuild catches up.
  await recoveryCacheRefresher.tick();
  return getRecoverySettings();
}

/** `{ a: undefined }` must not overwrite a stored value when spread over it. */
function definedOnly(changes: UpdateRecoverySettingsInput): UpdateRecoverySettingsInput {
  return Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined));
}
