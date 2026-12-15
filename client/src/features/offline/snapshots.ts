import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { ApiError } from '@/lib/api';
import { createIndexedDbSnapshots, createMemorySnapshots } from './outbox-store';
import type { Snapshot, SnapshotStore } from './outbox-store';

/**
 * Copies, kept on this device, of what the sale screen needs to work without a
 * connection: the customers, the products with their units, prices and stock,
 * the business settings, the order bookers.
 *
 * Each is written whenever it is fetched successfully, so the copy is as fresh
 * as the last time the screen was opened online. When the app opens they are put
 * straight into the query cache, which does two things: the sale screen draws at
 * once instead of waiting on the network, and with no network at all it still
 * has something to sell from. A fresh fetch still follows whenever the server
 * can be reached, and replaces the copy.
 *
 * Copies belong to the person who was signed in when they were made — an order
 * booker sees only the customers on their own rounds, and another user on the
 * same device must not inherit that list — and they are removed on sign-out.
 */

export const SNAPSHOT_KEYS = [
  'customers',
  'products',
  'business',
  'bookers',
  'paymentMethods',
  'bankAccounts',
  'areas',
] as const;
export type SnapshotName = (typeof SNAPSHOT_KEYS)[number];

let store: SnapshotStore = defaultStore();
let owner: string | null = null;
const memory = new Map<string, Snapshot>();

function defaultStore(): SnapshotStore {
  return typeof indexedDB === 'undefined' ? createMemorySnapshots() : createIndexedDbSnapshots();
}

/** For tests. */
export function configureSnapshots(next: SnapshotStore = createMemorySnapshots()): void {
  store = next;
  owner = null;
  memory.clear();
}

const keyFor = (userId: string, name: SnapshotName) => `${userId}:${name}`;

/**
 * Whose copies are being written. Set as soon as the signed-in user is known —
 * before any screen fetches — so the first successful fetch is already kept.
 */
export function setSnapshotOwner(userId: string | null): void {
  if (owner !== userId) memory.clear();
  owner = userId;
}

/**
 * Reads this user's copies and puts each into the query cache under its key —
 * unless the cache already holds something newer, which is always the better answer.
 */
export async function loadSnapshots(
  userId: string,
  queryClient: QueryClient,
  keys: Partial<Record<SnapshotName, QueryKey>>,
): Promise<void> {
  setSnapshotOwner(userId);
  const rows = await store.load(`${userId}:`);
  if (owner !== userId) return;
  // A fetch that landed while the copies were loading is newer; keep it.
  rows.forEach((value, key) => {
    const current = memory.get(key);
    if (!current || current.savedAt < value.savedAt) memory.set(key, value);
  });

  for (const [name, queryKey] of Object.entries(keys) as [SnapshotName, QueryKey][]) {
    const snapshot = memory.get(keyFor(userId, name));
    if (!snapshot) continue;
    const existing = queryClient.getQueryState(queryKey);
    if (existing?.data !== undefined && existing.dataUpdatedAt >= snapshot.savedAt) continue;
    queryClient.setQueryData(queryKey, snapshot.data, { updatedAt: snapshot.savedAt });
  }
}

export function snapshotSavedAt(name: SnapshotName): number | null {
  if (!owner) return null;
  return memory.get(keyFor(owner, name))?.savedAt ?? null;
}

/**
 * Wraps a fetch so a success refreshes the device copy, and a failure to reach
 * the server falls back to the copy instead of an error screen. A real refusal
 * (403, 500) still surfaces: a copy must not hide that something is wrong.
 */
export async function withOfflineCopy<T>(name: SnapshotName, fetcher: () => Promise<T>): Promise<T> {
  try {
    const data = await fetcher();
    if (owner) {
      const snapshot: Snapshot = { savedAt: Date.now(), data };
      memory.set(keyFor(owner, name), snapshot);
      // Not awaited: a full disk must not turn a successful fetch into a failure.
      void store.save(keyFor(owner, name), snapshot).catch(() => undefined);
    }
    return data;
  } catch (error) {
    const unreachable = error instanceof ApiError && error.status === 0;
    const copy = owner ? memory.get(keyFor(owner, name)) : undefined;
    if (unreachable && copy) return copy.data as T;
    throw error;
  }
}

/** On sign-out: this user's copies leave the device with them. */
export async function forgetSnapshots(userId: string): Promise<void> {
  memory.clear();
  if (owner === userId) owner = null;
  await store.remove(`${userId}:`).catch(() => undefined);
}
