import { apiList, apiRequest } from '@/lib/api';

/**
 * The shop's WhatsApp connection, as the server reports it.
 *
 * The server owns the connection and everything about it; this is only a window
 * onto its state. `enabled: false` means the feature is switched off on this
 * server — the normal state on the hosted copy — and every WhatsApp control
 * should stay out of sight.
 */
export type WhatsAppState =
  | 'DISABLED'
  | 'STANDBY'
  | 'NOT_LINKED'
  | 'WAITING_FOR_SCAN'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'RECONNECTING'
  | 'LOGGED_OUT'
  | 'REPLACED'
  | 'REJECTED'
  | 'ERROR';

export interface WhatsAppStatus {
  enabled: boolean;
  state: WhatsAppState;
  /** A PNG data URL. Present only while waiting for a scan, and only for a manager. */
  qr: string | null;
  /** The linked number with all but the last four digits hidden. */
  phone: string | null;
  connectedAt: string | null;
  /** A sentence explaining the state, when there is something to explain. */
  message: string | null;
  retryInSeconds: number | null;
  /** Which try this is, while it keeps failing to reconnect; null otherwise. */
  attempts: number | null;
}

export const whatsAppStatusQueryKey = ['whatsapp', 'status'] as const;

export const fetchWhatsAppStatus = (signal?: AbortSignal) =>
  apiRequest<WhatsAppStatus>('/whatsapp/status', { signal });

export const startWhatsAppLink = () => apiRequest<WhatsAppStatus>('/whatsapp/link', { method: 'POST' });

export const disconnectWhatsApp = () => apiRequest<void>('/whatsapp/disconnect', { method: 'POST' });

/** Forgets the saved login, working or not, and starts a new link with a fresh QR code. */
export const relinkWhatsApp = () => apiRequest<WhatsAppStatus>('/whatsapp/relink', { method: 'POST' });

/** Tries the saved login again now instead of waiting out the delay. */
export const reconnectWhatsAppNow = () => apiRequest<WhatsAppStatus>('/whatsapp/reconnect', { method: 'POST' });

/** States in which something is in motion, so the page should keep asking. */
const MOVING: ReadonlySet<WhatsAppState> = new Set(['WAITING_FOR_SCAN', 'CONNECTING', 'RECONNECTING', 'STANDBY']);

/**
 * How often to ask again.
 *
 * Quickly while the QR code is on screen — it rotates every twenty seconds or so
 * and a stale one is a scan that fails — and slowly otherwise, just enough to
 * notice the phone unlinking or the connection dropping.
 */
export function statusRefetchInterval(status: WhatsAppStatus | undefined): number | false {
  if (!status || !status.enabled) return false;
  return MOVING.has(status.state) ? 2_000 : 15_000;
}

// --- Messages ---------------------------------------------------------------

export type MessageStatus = 'QUEUED' | 'SENDING' | 'SENT' | 'FAILED' | 'SKIPPED' | 'CANCELLED';

/** One row of the delivery log. */
export type MessageKind = 'TEXT' | 'INVOICE' | 'STATEMENT' | 'REMINDER';

export interface WhatsAppMessage {
  id: string;
  kind: MessageKind;
  /** One line saying what the message is: the text, or the document being sent. */
  summary: string;
  status: MessageStatus;
  recipientName: string | null;
  customerId: string | null;
  phone: string;
  body: string | null;
  attempts: number;
  /** Queued by a rule rather than a person. */
  automatic: boolean;
  /** Why it failed or was skipped, in a sentence. */
  reason: string | null;
  /** Which step of the reminder ladder this was; null for anything else. The summary already says so. */
  reminderStep: number | null;
  createdByName: string | null;
  createdAt: string;
  sentAt: string | null;
  /** When a waiting message is next due. */
  nextAttemptAt: string | null;
}

export interface MessagesQuery {
  status: 'all' | MessageStatus;
  search: string;
  page: number;
  pageSize: number;
}

export interface MessagesSummary {
  sentToday: number;
  queued: number;
  failed: number;
  dailyCap: number;
  windowOpen: boolean;
  windowStartHour: number;
  windowEndHour: number;
  timezone: string;
  /** Present while the sending window is closed. */
  nextWindowOpensAt: string | null;
}

export const messagesQueryKey = (query?: Partial<MessagesQuery>) => ['whatsapp', 'messages', query ?? {}] as const;
export const messagesSummaryQueryKey = ['whatsapp', 'summary'] as const;

export const fetchMessages = (query: MessagesQuery, signal?: AbortSignal) =>
  apiList<WhatsAppMessage>('/whatsapp/messages', { signal, query: { ...query } });

export const fetchMessagesSummary = (signal?: AbortSignal) =>
  apiRequest<MessagesSummary>('/whatsapp/messages/summary', { signal });

export const sendWhatsAppMessage = (payload: {
  phone: string;
  body: string;
  customerId?: string;
  recipientName?: string;
}) => apiRequest<WhatsAppMessage>('/whatsapp/messages', { method: 'POST', body: payload });

export const retryWhatsAppMessage = (id: string) =>
  apiRequest<WhatsAppMessage>(`/whatsapp/messages/${id}/retry`, { method: 'POST' });

export const cancelWhatsAppMessage = (id: string) =>
  apiRequest<WhatsAppMessage>(`/whatsapp/messages/${id}/cancel`, { method: 'POST' });

/** What queuing a document answers with: the row, and whether it was already waiting. */
export type QueuedMessage = WhatsAppMessage & { alreadyQueued: boolean };

/** `phone` overrides the number on file; leave it out to use the customer's own. */
export const sendInvoiceOnWhatsApp = (invoiceId: string, payload: { phone?: string }) =>
  apiRequest<QueuedMessage>(`/whatsapp/invoices/${invoiceId}/send`, { method: 'POST', body: payload });

export const sendStatementOnWhatsApp = (
  customerId: string,
  payload: { phone?: string; dateFrom?: string; dateTo?: string },
) => apiRequest<QueuedMessage>(`/whatsapp/customers/${customerId}/statement`, { method: 'POST', body: payload });

export const sendReminderOnWhatsApp = (customerId: string, payload: { phone?: string }) =>
  apiRequest<QueuedMessage>(`/whatsapp/customers/${customerId}/reminder`, { method: 'POST', body: payload });

// --- Settings ---------------------------------------------------------------

/** What WhatsApp does on its own, as chosen in Settings. Everything starts off. */
export type MessageLanguage = 'ROMAN_URDU' | 'URDU';

/** How each language is named in a picker: the Urdu one in its own script, so it can be found by a reader of it. */
export const MESSAGE_LANGUAGE_LABELS: Record<MessageLanguage, string> = {
  ROMAN_URDU: 'Roman Urdu',
  URDU: 'اردو (Urdu)',
};

export interface WhatsAppSettings {
  autoSendInvoices: boolean;
  /** When automatic sending was switched on. Only invoices posted after this are sent. */
  autoSendInvoicesSince: string | null;

  /** Switches the reminder ladder on. Its days are set in Settings → Recovery. */
  remindersEnabled: boolean;
  /** When the ladder was switched on. Ladder days before this are never sent. */
  remindersSince: string | null;

  autoSendThankYou: boolean;
  /** When the thank-you was switched on. Only payments recorded after this are thanked. */
  autoSendThankYouSince: string | null;

  messageLanguage: MessageLanguage;
  /** Who signs the messages. Null signs them with the shop's name alone. */
  senderName: string | null;
  /** Thank-yous and reminders go as a picture with the message as its caption. On unless switched off. */
  sendPictures: boolean;
}

export type WhatsAppSettingsChanges = Partial<
  Pick<
    WhatsAppSettings,
    'autoSendInvoices' | 'remindersEnabled' | 'autoSendThankYou' | 'messageLanguage' | 'senderName' | 'sendPictures'
  >
>;

export const whatsAppSettingsQueryKey = ['whatsapp', 'settings'] as const;

export const fetchWhatsAppSettings = (signal?: AbortSignal) =>
  apiRequest<WhatsAppSettings>('/whatsapp/settings', { signal });

export const updateWhatsAppSettings = (changes: WhatsAppSettingsChanges) =>
  apiRequest<WhatsAppSettings>('/whatsapp/settings', { method: 'PUT', body: changes });

/** One message a customer can receive, written to an example customer. */
export interface MessagePreviewItem {
  group: string;
  label: string;
  text: string;
}

/** Under the settings key. Leave the language out to address every language at once. */
export const messagePreviewQueryKey = (language?: MessageLanguage) =>
  [...whatsAppSettingsQueryKey, 'preview', ...(language ? [language] : [])] as const;

export const fetchMessagePreview = (language: MessageLanguage, signal?: AbortSignal) =>
  apiRequest<MessagePreviewItem[]>('/whatsapp/settings/preview', { signal, query: { language } });

/** The pictures thank-yous and reminders go as. */
export type PreviewPicture = 'thanks' | 'clear' | 'reminder';

export const PREVIEW_PICTURES: readonly { picture: PreviewPicture; label: string }[] = [
  { picture: 'thanks', label: 'Thank-you' },
  { picture: 'clear', label: 'Account clear' },
  { picture: 'reminder', label: 'Reminder' },
];

/** Not under the settings key: a picture changes with the shop's name and logo, not with these settings. */
export const messagePictureQueryKey = (picture: PreviewPicture, language: MessageLanguage) =>
  ['whatsapp', 'pictures', picture, language] as const;

/** A picture as the server sends it: base64 inside JSON, so no download manager mistakes it for a file. */
interface EncodedPicture {
  contentType: string;
  data: string;
}

/** A picture drawn for the example customer, as a data URL for an `<img>`. */
export async function fetchMessagePicture(picture: PreviewPicture, language: MessageLanguage, signal?: AbortSignal): Promise<string> {
  const encoded = await apiRequest<EncodedPicture>(`/whatsapp/settings/pictures/${picture}`, {
    signal,
    query: { language, encoding: 'base64' },
  });
  if (!encoded?.data) throw new Error('The picture came back empty.');
  return `data:${encoded.contentType};base64,${encoded.data}`;
}

// --- Bulk reminders ---------------------------------------------------------

/** The Customer credits filters, as they decide who is reminded. */
export interface BulkReminderFilter {
  search: string;
  status: 'active' | 'inactive' | 'all';
  /** A route id, `all`, or `none` for customers on no route. */
  areaId: string;
}

export interface BulkReminderResult {
  /** True for a preview: nothing was queued. */
  dryRun: boolean;
  /** Customers who owe money within the filters, up to the limit. */
  matched: number;
  /** Will be reminded (preview) or were queued. */
  queued: number;
  /** Already have a reminder waiting, so were not queued again. */
  alreadyWaiting: number;
  skipped: { customerId: string; name: string; reason: string }[];
  /** More customers matched than one press allows; the rest were left out. */
  truncated: boolean;
}

export const sendBulkReminders = (payload: { filter: BulkReminderFilter; withStatement: boolean; dryRun: boolean }) =>
  apiRequest<BulkReminderResult>('/whatsapp/reminders/bulk', { method: 'POST', body: payload });
