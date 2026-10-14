import { apiRequest } from '@/lib/api';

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
