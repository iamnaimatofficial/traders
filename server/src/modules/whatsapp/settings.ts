import type { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';

/**
 * How WhatsApp is set to behave, chosen in Settings → WhatsApp.
 *
 * Everything automatic starts off. A missing row is the same as every switch off, so
 * a deployment that has never opened these settings does nothing on its own.
 */

export type ReminderFrequency = 'DAILY' | 'WEEKLY' | 'MONTHLY';

export interface WhatsAppSettingsView {
  autoSendInvoices: boolean;
  /**
   * When automatic invoice sending was switched on. Only invoices posted after this
   * are ever sent, so turning it on does not send the whole history to everyone.
   */
  autoSendInvoicesSince: string | null;

  remindersEnabled: boolean;
  reminderFrequency: ReminderFrequency;
  /** 0 = Sunday … 6 = Saturday. Used when the frequency is weekly. */
  reminderWeekday: number;
  /** 1–28. Used when the frequency is monthly. */
  reminderMonthDay: number;
  /** When the reminder schedule was switched on or last changed. */
  remindersSince: string | null;
}

export const DEFAULT_SETTINGS: WhatsAppSettingsView = {
  autoSendInvoices: false,
  autoSendInvoicesSince: null,
  remindersEnabled: false,
  reminderFrequency: 'WEEKLY',
  reminderWeekday: 6,
  reminderMonthDay: 1,
  remindersSince: null,
};

export async function getSettings(): Promise<WhatsAppSettingsView> {
  const row = await prisma.whatsAppSettings.findUnique({ where: { id: 1 } });
  if (!row) return { ...DEFAULT_SETTINGS };
  return {
    autoSendInvoices: row.autoSendInvoices,
    autoSendInvoicesSince: row.autoSendInvoicesSince?.toISOString() ?? null,
    remindersEnabled: row.remindersEnabled,
    reminderFrequency: row.reminderFrequency,
    reminderWeekday: row.reminderWeekday,
    reminderMonthDay: row.reminderMonthDay,
    remindersSince: row.remindersSince?.toISOString() ?? null,
  };
}

export type SettingsChanges = Partial<
  Pick<WhatsAppSettingsView, 'autoSendInvoices' | 'remindersEnabled' | 'reminderFrequency' | 'reminderWeekday' | 'reminderMonthDay'>
>;

export async function updateSettings(
  changes: SettingsChanges,
  actor: { name: string },
  now = new Date(),
): Promise<WhatsAppSettingsView> {
  const current = await getSettings();
  const data: Prisma.WhatsAppSettingsUncheckedUpdateInput = { updatedByName: actor.name };

  if (changes.autoSendInvoices !== undefined) {
    data.autoSendInvoices = changes.autoSendInvoices;
    // Switching on starts the clock; switching off clears it. Saving "on" when it is
    // already on must not move the start — that would drop invoices already waiting.
    if (changes.autoSendInvoices && !current.autoSendInvoices) data.autoSendInvoicesSince = now;
    if (!changes.autoSendInvoices) data.autoSendInvoicesSince = null;
  }

  const scheduleChanged =
    (changes.reminderFrequency !== undefined && changes.reminderFrequency !== current.reminderFrequency) ||
    (changes.reminderWeekday !== undefined && changes.reminderWeekday !== current.reminderWeekday) ||
    (changes.reminderMonthDay !== undefined && changes.reminderMonthDay !== current.reminderMonthDay);

  if (changes.reminderFrequency !== undefined) data.reminderFrequency = changes.reminderFrequency;
  if (changes.reminderWeekday !== undefined) data.reminderWeekday = changes.reminderWeekday;
  if (changes.reminderMonthDay !== undefined) data.reminderMonthDay = changes.reminderMonthDay;

  if (changes.remindersEnabled !== undefined) {
    data.remindersEnabled = changes.remindersEnabled;
    if (!changes.remindersEnabled) data.remindersSince = null;
    else if (!current.remindersEnabled) data.remindersSince = now;
  }
  // A changed schedule starts afresh from now: reminders are only ever for days that
  // have not happened yet, so moving "weekly on Saturday" to "daily" mid-week does not
  // reach back and remind everyone about days that already passed.
  const willBeEnabled = changes.remindersEnabled ?? current.remindersEnabled;
  if (scheduleChanged && willBeEnabled) data.remindersSince = now;

  await prisma.whatsAppSettings.upsert({
    where: { id: 1 },
    create: { id: 1, ...(data as Prisma.WhatsAppSettingsUncheckedCreateInput) },
    update: data,
  });
  return getSettings();
}
