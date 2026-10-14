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
}

export const whatsAppStatusQueryKey = ['whatsapp', 'status'] as const;

export const fetchWhatsAppStatus = (signal?: AbortSignal) =>
  apiRequest<WhatsAppStatus>('/whatsapp/status', { signal });

export const startWhatsAppLink = () => apiRequest<WhatsAppStatus>('/whatsapp/link', { method: 'POST' });

export const disconnectWhatsApp = () => apiRequest<void>('/whatsapp/disconnect', { method: 'POST' });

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
export type ReminderFrequency = 'DAILY' | 'WEEKLY' | 'MONTHLY';

export interface WhatsAppSettings {
  autoSendInvoices: boolean;
  /** When automatic sending was switched on. Only invoices posted after this are sent. */
  autoSendInvoicesSince: string | null;

  remindersEnabled: boolean;
  reminderFrequency: ReminderFrequency;
  /** 0 = Sunday … 6 = Saturday. Used when weekly. */
  reminderWeekday: number;
  /** 1–28. Used when monthly. */
  reminderMonthDay: number;
  /** When the reminder schedule was switched on or last changed. */
  remindersSince: string | null;
}

export type WhatsAppSettingsChanges = Partial<
  Pick<
    WhatsAppSettings,
    'autoSendInvoices' | 'remindersEnabled' | 'reminderFrequency' | 'reminderWeekday' | 'reminderMonthDay'
  >
>;

export const whatsAppSettingsQueryKey = ['whatsapp', 'settings'] as const;

export const fetchWhatsAppSettings = (signal?: AbortSignal) =>
  apiRequest<WhatsAppSettings>('/whatsapp/settings', { signal });

export const updateWhatsAppSettings = (changes: WhatsAppSettingsChanges) =>
  apiRequest<WhatsAppSettings>('/whatsapp/settings', { method: 'PUT', body: changes });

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
