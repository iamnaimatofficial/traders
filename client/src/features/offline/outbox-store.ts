import type { CreateBookingPayload } from '@/features/bookings/bookings.api';
import type { CreateInvoicePayload } from '@/features/invoices/invoices.api';

/**
 * Where sales made without a connection wait.
 *
 * IndexedDB rather than localStorage: it survives a refresh, a closed tab and a
 * restarted browser, it is not capped at a few megabytes, and a write either
 * lands or throws — it never half-saves a sale. Kept behind a small interface so
 * the sync logic can be tested against an in-memory copy.
 */

export type OutboxStatus =
  /** Saved on this device; will be sent the next time the server can be reached. */
  | 'waiting'
  /** Being sent right now. Treated as `waiting` if the app closes mid-send. */
  | 'sending'
  /** The server accepted it and issued an invoice number. */
  | 'synced'
  /** The server refused it for a reason that retrying will not fix. */
  | 'attention';

/**
 * What is waiting to be sent: a sale rung up at the counter, or an order a booker
 * took. A record saved before orders existed has no `kind` and is a sale.
 */
export type OutboxContent =
  /** Exactly what the sale screen would have posted. */
  | { kind?: 'sale'; payload: CreateInvoicePayload }
  /** Exactly what the order page would have posted. */
  | { kind: 'booking'; payload: CreateBookingPayload };

export type OutboxSale = OutboxContent & OutboxFields;

export interface OutboxFields {
  /** The idempotency key — what lets it be sent any number of times and saved once. */
  clientRequestId: string;
  /** Shown on the receipt and in the list until the real number exists: `OFF-0007`. */
  localNumber: string;
  /** For the list, so it can be read without decoding the payload. */
  summary: { customerName: string; total: string; lines: number };
  /** Who made it. Only that person's session sends it. */
  userId: string;
  userName: string;
  /** ISO time the sale was made at the counter; also the invoice date sent to the server. */
  createdAt: string;
  status: OutboxStatus;
  attempts: number;
  /** ISO; the sync waits until then after a failed attempt. */
  nextAttemptAt: string | null;
  lastError: string | null;
  /** The server's id and number once sent: an invoice's, or for an order the booking's. */
  invoiceId: string | null;
  invoiceNumber: string | null;
  syncedAt: string | null;
}

export interface OutboxStore {
  all(): Promise<OutboxSale[]>;
  get(clientRequestId: string): Promise<OutboxSale | undefined>;
  put(sale: OutboxSale): Promise<void>;
  delete(clientRequestId: string): Promise<void>;
  /** The next local number, issued in the same write that reserves it. */
  nextLocalSequence(): Promise<number>;
}

const DB_NAME = 'naimat-offline';
const DB_VERSION = 2;
const SALES = 'sales';
const META = 'meta';
/** Copies of what the sale screen needs (customers, products…), for selling offline. */
const SNAPSHOTS = 'snapshots';

/** Opened once per tab and shared by the outbox and the snapshots. */
let opening: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('This browser cannot store data offline.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(SALES)) database.createObjectStore(SALES, { keyPath: 'clientRequestId' });
      if (!database.objectStoreNames.contains(META)) database.createObjectStore(META);
      if (!database.objectStoreNames.contains(SNAPSHOTS)) database.createObjectStore(SNAPSHOTS);
    };
    // Another tab still on the old version would block an upgrade; it closes its
    // connection when asked so this one can proceed.
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => {
        database.close();
        opening = null;
      };
      resolve(database);
    };
    request.onerror = () => reject(request.error ?? new Error('Could not open offline storage.'));
  }).catch((error: unknown) => {
    // Let a later call try again — private mode can refuse once and allow after.
    opening = null;
    throw error;
  });
  return opening;
}

function promised<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed.'));
  });
}

function completed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction was aborted.'));
  });
}

export function createIndexedDbStore(): OutboxStore {
  const db = openDatabase;

  return {
    async all() {
      const database = await db();
      return promised(database.transaction(SALES, 'readonly').objectStore(SALES).getAll() as IDBRequest<OutboxSale[]>);
    },
    async get(clientRequestId) {
      const database = await db();
      return promised(database.transaction(SALES, 'readonly').objectStore(SALES).get(clientRequestId) as IDBRequest<OutboxSale | undefined>);
    },
    async put(sale) {
      const database = await db();
      const transaction = database.transaction(SALES, 'readwrite');
      transaction.objectStore(SALES).put(sale);
      await completed(transaction);
    },
    async delete(clientRequestId) {
      const database = await db();
      const transaction = database.transaction(SALES, 'readwrite');
      transaction.objectStore(SALES).delete(clientRequestId);
      await completed(transaction);
    },
    async nextLocalSequence() {
      const database = await db();
      const transaction = database.transaction(META, 'readwrite');
      const meta = transaction.objectStore(META);
      const current = ((await promised(meta.get('localSequence') as IDBRequest<number | undefined>)) ?? 0) + 1;
      meta.put(current, 'localSequence');
      await completed(transaction);
      return current;
    },
  };
}

/** For tests, and the fallback when the browser has no IndexedDB at all. */
export function createMemoryStore(initial: OutboxSale[] = []): OutboxStore {
  const rows = new Map(initial.map((sale) => [sale.clientRequestId, structuredClone(sale)]));
  let sequence = 0;
  return {
    async all() {
      return [...rows.values()].map((sale) => structuredClone(sale));
    },
    async get(clientRequestId) {
      const sale = rows.get(clientRequestId);
      return sale ? structuredClone(sale) : undefined;
    },
    async put(sale) {
      rows.set(sale.clientRequestId, structuredClone(sale));
    },
    async delete(clientRequestId) {
      rows.delete(clientRequestId);
    },
    async nextLocalSequence() {
      sequence += 1;
      return sequence;
    },
  };
}

export interface Snapshot<T = unknown> {
  savedAt: number;
  data: T;
}

export interface SnapshotStore {
  /** Every snapshot whose key starts with the prefix — one user's copies. */
  load(prefix: string): Promise<Map<string, Snapshot>>;
  save(key: string, snapshot: Snapshot): Promise<void>;
  remove(prefix: string): Promise<void>;
}

export function createIndexedDbSnapshots(): SnapshotStore {
  return {
    async load(prefix) {
      const database = await openDatabase();
      const store = database.transaction(SNAPSHOTS, 'readonly').objectStore(SNAPSHOTS);
      const range = IDBKeyRange.bound(prefix, `${prefix}￿`);
      const [keys, values] = await Promise.all([
        promised(store.getAllKeys(range) as IDBRequest<IDBValidKey[]>),
        promised(store.getAll(range) as IDBRequest<Snapshot[]>),
      ]);
      return new Map(keys.map((key, index) => [String(key), values[index] as Snapshot]));
    },
    async save(key, snapshot) {
      const database = await openDatabase();
      const transaction = database.transaction(SNAPSHOTS, 'readwrite');
      transaction.objectStore(SNAPSHOTS).put(snapshot, key);
      await completed(transaction);
    },
    async remove(prefix) {
      const database = await openDatabase();
      const transaction = database.transaction(SNAPSHOTS, 'readwrite');
      transaction.objectStore(SNAPSHOTS).delete(IDBKeyRange.bound(prefix, `${prefix}￿`));
      await completed(transaction);
    },
  };
}

export function createMemorySnapshots(): SnapshotStore {
  const rows = new Map<string, Snapshot>();
  return {
    async load(prefix) {
      return new Map([...rows].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => [key, structuredClone(value)]));
    },
    async save(key, snapshot) {
      rows.set(key, structuredClone(snapshot));
    },
    async remove(prefix) {
      for (const key of [...rows.keys()]) if (key.startsWith(prefix)) rows.delete(key);
    },
  };
}
