import type { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { localDateKey, localTimeKey } from '../../utils/date-range.js';
import { decimalToString, toDecimal } from '../../utils/numeric.js';
import { getBusiness } from '../business/business.service.js';
import { getRecoverySettings } from '../recovery/recovery-settings.js';
import type { PreviewPictureName } from './messages.schema.js';
import { pictureLanguage } from './pictures/picture.js';
import { drawPicture, pictureBusiness } from './pictures/pictures.js';
import { invoiceMessage, reminderMessage, thankYouMessage } from './templates.js';
import type { MessageLanguage, TemplateGroup, Voice } from './templates.js';

/**
 * How WhatsApp is set to behave, chosen in Settings → WhatsApp.
 *
 * Everything automatic starts off. A missing row is the same as every switch off, so
 * a deployment that has never opened these settings does nothing on its own.
 */

export interface WhatsAppSettingsView {
  autoSendInvoices: boolean;
  /**
   * When automatic invoice sending was switched on. Only invoices posted after this
   * are ever sent, so turning it on does not send the whole history to everyone.
   */
  autoSendInvoicesSince: string | null;

  /** Switches the reminder ladder on or off. */
  remindersEnabled: boolean;
  /** When the ladder was switched on. Ladder steps whose day is before this are not sent. */
  remindersSince: string | null;

  autoSendThankYou: boolean;
  /** When the thank-you was switched on. Only payments recorded after this are thanked. */
  autoSendThankYouSince: string | null;

  messageLanguage: MessageLanguage;
  /** Who signs the messages. Null signs them with the shop's name alone. */
  senderName: string | null;
  /**
   * Thank-yous and reminders go as a picture, with their wording as its caption. On unless
   * switched off: it is how the messages look, not something sent on its own.
   */
  sendPictures: boolean;
}

export const DEFAULT_SETTINGS: WhatsAppSettingsView = {
  autoSendInvoices: false,
  autoSendInvoicesSince: null,
  remindersEnabled: false,
  remindersSince: null,
  autoSendThankYou: false,
  autoSendThankYouSince: null,
  messageLanguage: 'ROMAN_URDU',
  senderName: null,
  sendPictures: true,
};

export async function getSettings(): Promise<WhatsAppSettingsView> {
  const row = await prisma.whatsAppSettings.findUnique({ where: { id: 1 } });
  if (!row) return { ...DEFAULT_SETTINGS };
  return {
    autoSendInvoices: row.autoSendInvoices,
    autoSendInvoicesSince: row.autoSendInvoicesSince?.toISOString() ?? null,
    remindersEnabled: row.remindersEnabled,
    remindersSince: row.remindersSince?.toISOString() ?? null,
    autoSendThankYou: row.autoSendThankYou,
    autoSendThankYouSince: row.autoSendThankYouSince?.toISOString() ?? null,
    messageLanguage: row.messageLanguage,
    senderName: row.senderName,
    sendPictures: row.sendPictures,
  };
}

export type SettingsChanges = Partial<
  Pick<
    WhatsAppSettingsView,
    'autoSendInvoices' | 'remindersEnabled' | 'autoSendThankYou' | 'messageLanguage' | 'senderName' | 'sendPictures'
  >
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

  if (changes.remindersEnabled !== undefined) {
    data.remindersEnabled = changes.remindersEnabled;
    if (changes.remindersEnabled && !current.remindersEnabled) data.remindersSince = now;
    if (!changes.remindersEnabled) data.remindersSince = null;
  }

  if (changes.autoSendThankYou !== undefined) {
    data.autoSendThankYou = changes.autoSendThankYou;
    if (changes.autoSendThankYou && !current.autoSendThankYou) data.autoSendThankYouSince = now;
    if (!changes.autoSendThankYou) data.autoSendThankYouSince = null;
  }

  if (changes.messageLanguage !== undefined) data.messageLanguage = changes.messageLanguage;
  if (changes.senderName !== undefined) data.senderName = changes.senderName;
  if (changes.sendPictures !== undefined) data.sendPictures = changes.sendPictures;

  await prisma.whatsAppSettings.upsert({
    where: { id: 1 },
    create: { id: 1, ...(data as Prisma.WhatsAppSettingsUncheckedCreateInput) },
    update: data,
  });
  return getSettings();
}

// ---------------------------------------------------------------------------------------------
// Preview
// ---------------------------------------------------------------------------------------------

export interface MessagePreview {
  group: TemplateGroup;
  label: string;
  text: string;
}

/** The example customer every preview message is written to. */
const EXAMPLE = { addressAs: 'Ahmed bhai', amount: '12500', booker: 'Imran', invoiceNumber: 'INV-000123', daysLate: 10 };
/** What the example customer still owes after paying, in the thank-you preview. */
const EXAMPLE_BALANCE = '4500';

/** The date key `days` after another, by calendar maths in UTC so it never shifts with DST. */
function addDays(dateKey: string, days: number): string {
  const [year = 0, month = 1, day = 1] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/**
 * Each message a customer can receive, filled in with an example customer, so the shop can
 * read what it is about to send before it switches anything on. The first version of each
 * group is shown; the shop name, currency and sender are the real ones.
 */
export async function previewMessages(language: MessageLanguage, now = new Date()): Promise<MessagePreview[]> {
  const [business, settings, recovery] = await Promise.all([getBusiness(), getSettings(), getRecoverySettings()]);
  const voice: Voice = { language, sender: settings.senderName, shop: business.name, currency: business.currency };
  const dueDate = addDays(localDateKey(now, business.timezone), recovery.agreedDays);

  const reminder = { addressAs: EXAMPLE.addressAs, amount: EXAMPLE.amount, dueDate, daysLate: EXAMPLE.daysLate, booker: EXAMPLE.booker };
  const thanks = { addressAs: EXAMPLE.addressAs, amount: EXAMPLE.amount };
  const invoice = { addressAs: EXAMPLE.addressAs, invoiceNumber: EXAMPLE.invoiceNumber, dueDate };

  return [
    { label: 'Reminder 1', message: reminderMessage(1, reminder, voice, 0) },
    { label: 'Reminder 2', message: reminderMessage(2, reminder, voice, 0) },
    { label: 'Short reminder (3 to 6)', message: reminderMessage(3, reminder, voice, 0) },
    { label: 'Thank-you', message: thankYouMessage({ ...thanks, balance: EXAMPLE_BALANCE }, voice, 0) },
    { label: 'Thank-you (account clear)', message: thankYouMessage({ ...thanks, balance: '0' }, voice, 0) },
    { label: 'New invoice', message: invoiceMessage({ ...invoice, total: '18000', paid: '5000', balance: '25500' }, voice, 0) },
    { label: 'New invoice (paid in full)', message: invoiceMessage({ ...invoice, total: '18000', paid: '18000', balance: '0' }, voice, 0) },
  ].map(({ label, message }) => ({ group: message.group, label, text: message.text }));
}

/**
 * A picture as a customer would receive it, drawn for the example customer with the shop's own
 * name and logo, so the shop sees exactly what goes out. Roman Urdu messages carry the English
 * picture and Urdu messages the Urdu one, as they do when sent.
 *
 * Throws PictureUnavailable when pictures cannot be drawn on this server.
 */
export async function previewPicture(picture: PreviewPictureName, language: MessageLanguage, now = new Date()): Promise<Buffer> {
  const business = await pictureBusiness();
  const today = localDateKey(now, business.timezone);
  const shared = { language: pictureLanguage(language), business, customer: EXAMPLE.addressAs };

  if (picture === 'reminder') {
    return drawPicture({
      ...shared,
      kind: 'reminder',
      today,
      amount: EXAMPLE.amount,
      due: { date: addDays(today, -EXAMPLE.daysLate), daysLate: EXAMPLE.daysLate },
      booker: EXAMPLE.booker,
    });
  }

  const balance = picture === 'clear' ? '0' : EXAMPLE_BALANCE;
  return drawPicture({
    ...shared,
    kind: 'thanks',
    paidOn: today,
    paidAt: localTimeKey(now, business.timezone),
    method: 'Cash',
    cash: true,
    amount: EXAMPLE.amount,
    balance,
    before: decimalToString(toDecimal(balance).plus(EXAMPLE.amount)),
    receivedBy: EXAMPLE.booker,
  });
}
