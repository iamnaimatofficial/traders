import { useSyncExternalStore } from 'react';
import { outboxSnapshot, subscribeOutbox } from './outbox';
import type { OutboxSale } from './outbox';

/**
 * Small shared handles for the offline screens: the outbox as a hook, a way to
 * ask for a sync from a button that does not own it, and whether the saved-sales
 * list is open (a toast's "Review" opens it from anywhere).
 */

export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** What to call a set of saved records: sales, booked orders, or a mixture. */
export function nounFor(entries: readonly OutboxSale[]): 'sale' | 'order' | 'record' {
  const bookings = entries.filter((entry) => entry.kind === 'booking').length;
  if (bookings === 0) return 'sale';
  return bookings === entries.length ? 'order' : 'record';
}

export function useOutbox(): OutboxSale[] {
  return useSyncExternalStore(subscribeOutbox, outboxSnapshot, outboxSnapshot);
}

// "Sync now" and "Review" live in components that do not own the sync; they
// reach it through these two small module-level handles.
type SyncHandler = (force: boolean) => Promise<void>;
let syncHandler: SyncHandler | null = null;
export function requestSync(force = true): Promise<void> {
  return syncHandler ? syncHandler(force) : Promise.resolve();
}
/** Registered by `OfflineSync`; returns the unregister. */
export function registerSyncHandler(handler: SyncHandler): () => void {
  syncHandler = handler;
  return () => {
    if (syncHandler === handler) syncHandler = null;
  };
}

let panelOpen = false;
const panelListeners = new Set<() => void>();
export function setOutboxPanelOpen(open: boolean): void {
  panelOpen = open;
  panelListeners.forEach((listener) => listener());
}
export function useOutboxPanelOpen(): boolean {
  return useSyncExternalStore(
    (listener) => {
      panelListeners.add(listener);
      return () => panelListeners.delete(listener);
    },
    () => panelOpen,
    () => panelOpen,
  );
}
