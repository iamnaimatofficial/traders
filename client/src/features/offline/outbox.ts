import { ApiError } from '@/lib/api';
import { createBooking } from '@/features/bookings/bookings.api';
import type { BookingDetail, CreateBookingPayload } from '@/features/bookings/bookings.api';
import { createInvoice } from '@/features/invoices/invoices.api';
import type { CreateInvoicePayload, CreateInvoiceResult } from '@/features/invoices/invoices.api';
import { createIndexedDbStore, createMemoryStore } from './outbox-store';
import type { OutboxContent, OutboxSale, OutboxStore } from './outbox-store';

/**
 * The offline outbox: sales and booked orders made while the server could not be
 * reached, and the sync that sends them once it can.
 *
 * What makes it safe is the sale's `clientRequestId`. The server keeps one
 * invoice per id, so a sale may be sent any number of times — a retry after a
 * timeout whose response was lost, two tabs racing, a sync interrupted halfway —
 * and is posted exactly once. Nothing here has to be clever about "did that one
 * go through?"; it simply sends again until the server answers.
 *
 * What the server answers decides what happens next:
 *  - no answer, a timeout or a 5xx: the connection is the problem, so the sale
 *    waits and the sync stops until the next attempt;
 *  - 401: the session ended, so nothing more can be sent until sign-in;
 *  - any other 4xx: the sale itself was refused (not enough stock, an inactive
 *    customer). Sending it again will not change that, so it is set aside for a
 *    person to look at and the sync carries on with the next one.
 */

export type { OutboxSale, OutboxStatus } from './outbox-store';

/** How long one attempt to send a sale may take before it counts as no answer. */
export const SEND_TIMEOUT_MS = 20_000;
/** Synced sales stay in the list this long, so "where did my sale go?" has an answer. */
const KEEP_SYNCED_MS = 3 * 24 * 60 * 60_000;
const BACKOFF_MS = [5_000, 15_000, 30_000, 60_000, 120_000];

export interface QueueSaleInput {
  payload: CreateInvoicePayload;
  summary: OutboxSale['summary'];
  user: { id: string; name: string };
  now?: Date;
}

export interface QueueBookingInput {
  payload: CreateBookingPayload;
  summary: OutboxSale['summary'];
  user: { id: string; name: string };
  now?: Date;
}

export interface SyncResult {
  synced: OutboxSale[];
  attention: OutboxSale[];
  /** Still waiting because the server could not be reached. */
  waiting: number;
  /** The session has ended; sign-in is needed before the rest can go. */
  needsSignIn: boolean;
  /** An attempt got no answer: the server is not reachable from here right now. */
  unreachable: boolean;
  /** True when another tab was already syncing and this call did nothing. */
  skipped: boolean;
}

type Sender = (payload: CreateInvoicePayload, signal: AbortSignal) => Promise<CreateInvoiceResult>;
type BookingSender = (payload: CreateBookingPayload, signal: AbortSignal) => Promise<BookingDetail>;

interface OutboxDeps {
  store: OutboxStore;
  send: Sender;
  sendBooking: BookingSender;
  /** Serialises syncing across tabs. Absent in tests and old browsers. */
  locks?: Pick<LockManager, 'request'>;
  now: () => Date;
}

const listeners = new Set<() => void>();
let records: OutboxSale[] = [];
let loaded = false;
let deps: OutboxDeps = defaultDeps();
let running: Promise<SyncResult> | null = null;
let channel: BroadcastChannel | null = null;

function defaultDeps(): OutboxDeps {
  let store: OutboxStore;
  try {
    store = typeof indexedDB === 'undefined' ? createMemoryStore() : createIndexedDbStore();
  } catch {
    store = createMemoryStore();
  }
  return {
    store,
    send: (payload, signal) => createInvoice(payload, signal),
    sendBooking: (payload, signal) => createBooking(payload, signal),
    locks: typeof navigator !== 'undefined' && 'locks' in navigator ? navigator.locks : undefined,
    now: () => new Date(),
  };
}

/** For tests: a fresh outbox with its own store and sender. */
export function configureOutbox(overrides: Partial<OutboxDeps>): void {
  deps = { ...defaultDeps(), locks: undefined, ...overrides };
  records = [];
  loaded = false;
  running = null;
  emit();
}

function emit(): void {
  listeners.forEach((listener) => listener());
}

export function subscribeOutbox(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function outboxSnapshot(): OutboxSale[] {
  return records;
}

/** Another tab changed the outbox: read it again. */
function connectTabs(): void {
  if (channel || typeof BroadcastChannel === 'undefined') return;
  channel = new BroadcastChannel('naimat-outbox');
  channel.onmessage = () => void refreshOutbox({ broadcast: false });
}

export async function refreshOutbox({ broadcast = true } = {}): Promise<OutboxSale[]> {
  connectTabs();
  const rows = await deps.store.all();
  records = rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  loaded = true;
  emit();
  if (broadcast) channel?.postMessage('changed');
  return records;
}

/**
 * Housekeeping when the app starts: a sale caught mid-send by a closed tab goes
 * back to waiting (sending it again is harmless), and synced sales older than a
 * few days are dropped from the device — the server has them.
 */
export async function loadOutbox(): Promise<OutboxSale[]> {
  const now = deps.now().getTime();
  for (const sale of await deps.store.all()) {
    if (sale.status === 'sending') await deps.store.put({ ...sale, status: 'waiting' });
    if (sale.status === 'synced' && sale.syncedAt && now - Date.parse(sale.syncedAt) > KEEP_SYNCED_MS) {
      await deps.store.delete(sale.clientRequestId);
    }
  }
  return refreshOutbox();
}

export function isOutboxLoaded(): boolean {
  return loaded;
}

/** Saves a sale on this device. It is sent by the next sync. */
export async function queueSale({ payload, summary, user, now = deps.now() }: QueueSaleInput): Promise<OutboxSale> {
  if (!payload.clientRequestId) throw new Error('A sale cannot be saved offline without its request id.');
  // The moment of sale, not the moment it reached the server: a sale rung up
  // at four and synced at six belongs to four o'clock in every report.
  const content = { kind: 'sale' as const, payload: { ...payload, date: now.toISOString() } };
  return queue(payload.clientRequestId, content, summary, user, now);
}

/** Saves a booked order on this device. It is sent by the next sync. */
export async function queueBooking({ payload, summary, user, now = deps.now() }: QueueBookingInput): Promise<OutboxSale> {
  const content = { kind: 'booking' as const, payload: { ...payload, bookedAt: payload.bookedAt ?? now.toISOString() } };
  return queue(payload.clientRequestId, content, summary, user, now);
}

async function queue(
  clientRequestId: string,
  content: OutboxContent,
  summary: OutboxSale['summary'],
  user: { id: string; name: string },
  now: Date,
): Promise<OutboxSale> {
  const sequence = await deps.store.nextLocalSequence();
  const sale: OutboxSale = {
    ...content,
    clientRequestId,
    localNumber: `OFF-${String(sequence).padStart(4, '0')}`,
    summary,
    userId: user.id,
    userName: user.name,
    createdAt: now.toISOString(),
    status: 'waiting',
    attempts: 0,
    nextAttemptAt: null,
    lastError: null,
    invoiceId: null,
    invoiceNumber: null,
    syncedAt: null,
  };
  await deps.store.put(sale);
  await refreshOutbox();
  return sale;
}

/** Puts a set-aside sale back in the queue, for after its problem has been fixed. */
export async function retrySale(clientRequestId: string): Promise<void> {
  const sale = await deps.store.get(clientRequestId);
  if (!sale || sale.status === 'synced') return;
  await deps.store.put({ ...sale, status: 'waiting', nextAttemptAt: null, lastError: null });
  await refreshOutbox();
}

/** Removes a sale that will never be sent. Refused for a synced one: that is a real invoice. */
export async function discardSale(clientRequestId: string): Promise<void> {
  const sale = await deps.store.get(clientRequestId);
  if (!sale || sale.status === 'synced') return;
  await deps.store.delete(clientRequestId);
  await refreshOutbox();
}

/** Clears synced sales from the list on this device. */
export async function clearSynced(): Promise<void> {
  for (const sale of await deps.store.all()) {
    if (sale.status === 'synced') await deps.store.delete(sale.clientRequestId);
  }
  await refreshOutbox();
}

type Outcome = 'synced' | 'attention' | 'offline' | 'signed-out';

/** No answer, a timeout or a server fault: worth sending again. A refusal is not. */
export function isConnectionFailure(error: unknown): boolean {
  if (!(error instanceof ApiError)) return true;
  return error.status === 0 || error.status === 408 || error.status === 429 || error.status >= 500;
}

function describeRefusal(error: unknown): string {
  if (!(error instanceof ApiError)) return 'The sale could not be sent.';
  const fieldMessages = Object.values(error.fieldErrors).flat();
  return fieldMessages.length > 0 ? `${error.message} ${fieldMessages.join(' ')}`.trim() : error.message;
}

/** A device clock running fast can make the sale's own time look like the future. */
function refusedForFutureDate(error: unknown): boolean {
  return error instanceof ApiError && error.status < 500 && Boolean(error.fieldErrors.date?.length);
}

async function sendOne(sale: OutboxSale): Promise<{ outcome: Outcome; sale: OutboxSale }> {
  const sending: OutboxSale = { ...sale, status: 'sending', attempts: sale.attempts + 1 };
  await deps.store.put(sending);
  await refreshOutbox();

  const withTimeout = async <T,>(send: (signal: AbortSignal) => Promise<T>): Promise<T> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new DOMException('Timed out', 'TimeoutError')), SEND_TIMEOUT_MS);
    try {
      return await send(controller.signal);
    } finally {
      clearTimeout(timer);
    }
  };

  /** Sends it, and says what the server called it. */
  const deliver = async (): Promise<{ id: string; number: string }> => {
    if (sending.kind === 'booking') {
      const booking = await withTimeout((signal) => deps.sendBooking(sending.payload, signal));
      return { id: booking.id, number: booking.number };
    }
    const attempt = (payload: CreateInvoicePayload) => withTimeout((signal) => deps.send(payload, signal));
    let result: CreateInvoiceResult;
    try {
      result = await attempt(sending.payload);
    } catch (error) {
      if (!refusedForFutureDate(error)) throw error;
      // Send it again dated by the server's clock instead: a few minutes out is
      // a better record than a sale that can never be sent.
      const { date: _ignored, ...undated } = sending.payload;
      result = await attempt(undated);
    }
    return { id: result.invoice.id, number: result.invoice.invoiceNumber };
  };

  try {
    const saved = await deliver();
    const synced: OutboxSale = {
      ...sending,
      status: 'synced',
      invoiceId: saved.id,
      invoiceNumber: saved.number,
      syncedAt: deps.now().toISOString(),
      lastError: null,
      nextAttemptAt: null,
    };
    await deps.store.put(synced);
    return { outcome: 'synced', sale: synced };
  } catch (error) {
    if (error instanceof ApiError && error.isUnauthenticated) {
      const waiting: OutboxSale = { ...sending, status: 'waiting', attempts: sale.attempts, lastError: 'Sign in again to send this sale.' };
      await deps.store.put(waiting);
      return { outcome: 'signed-out', sale: waiting };
    }
    if (isConnectionFailure(error)) {
      const delay = BACKOFF_MS[Math.min(sending.attempts - 1, BACKOFF_MS.length - 1)] ?? 60_000;
      const waiting: OutboxSale = {
        ...sending,
        status: 'waiting',
        lastError: 'The server could not be reached.',
        nextAttemptAt: new Date(deps.now().getTime() + delay).toISOString(),
      };
      await deps.store.put(waiting);
      return { outcome: 'offline', sale: waiting };
    }
    const refused: OutboxSale = { ...sending, status: 'attention', lastError: describeRefusal(error), nextAttemptAt: null };
    await deps.store.put(refused);
    return { outcome: 'attention', sale: refused };
  }
}

async function runSync(userId: string, force: boolean): Promise<SyncResult> {
  const result: SyncResult = { synced: [], attention: [], waiting: 0, needsSignIn: false, unreachable: false, skipped: false };
  const now = deps.now().getTime();
  const queue = (await deps.store.all())
    .filter((sale) => sale.userId === userId && (sale.status === 'waiting' || sale.status === 'sending'))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  for (const [index, sale] of queue.entries()) {
    if (!force && sale.nextAttemptAt && Date.parse(sale.nextAttemptAt) > now) {
      result.waiting = queue.length - index;
      break;
    }
    const { outcome, sale: after } = await sendOne(sale);
    if (outcome === 'synced') result.synced.push(after);
    if (outcome === 'attention') result.attention.push(after);
    if (outcome === 'offline' || outcome === 'signed-out') {
      // One unanswered request says the connection is down; hammering the rest
      // at it would only multiply the wait.
      result.waiting = queue.length - index;
      result.needsSignIn = outcome === 'signed-out';
      result.unreachable = outcome === 'offline';
      break;
    }
  }
  await refreshOutbox();
  return result;
}

/**
 * Sends this user's waiting sales, oldest first.
 *
 * One sync at a time per browser: across tabs through the Web Locks API, within
 * a tab by sharing the run in progress. A second caller gets the first one's
 * result rather than starting a parallel send of the same sales.
 *
 * `force` ignores the back-off — for the moment the browser reports it is back
 * online, or the user presses "Sync now".
 */
export function syncOutbox(userId: string, { force = false } = {}): Promise<SyncResult> {
  if (running) return running;
  const execute = deps.locks
    ? (deps.locks.request('naimat-outbox-sync', { ifAvailable: true }, async (lock) => {
        if (!lock) return { synced: [], attention: [], waiting: 0, needsSignIn: false, unreachable: false, skipped: true } satisfies SyncResult;
        return runSync(userId, force);
      }) as Promise<SyncResult>)
    : runSync(userId, force);
  running = execute.finally(() => {
    running = null;
  });
  return running;
}

export function pendingCount(sales: OutboxSale[], userId?: string): number {
  return sales.filter((sale) => (sale.status === 'waiting' || sale.status === 'sending') && (!userId || sale.userId === userId)).length;
}
