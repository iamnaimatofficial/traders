import { useSyncExternalStore } from 'react';

/**
 * Toasts: short notices that something happened somewhere other than where the
 * user is looking — a sale saved on this device, three sales sent to the server.
 *
 * The store lives at module level rather than in a React context because the
 * code that has news is not always a component: the offline outbox syncs from a
 * timer, and must be able to say so whatever screen is open. `<Toaster />` (components/ui/toaster.tsx) is
 * mounted once, by the app providers, and draws whatever is in the store.
 *
 * Only for confirmations and background events. A failure the user must act on
 * belongs next to the thing that failed (a `FormAlert`, an `ErrorState`), where
 * it stays until it is dealt with; a toast that disappears is the wrong place
 * for it.
 */

export type ToastTone = 'success' | 'info' | 'warning' | 'danger' | 'offline';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastInput {
  tone?: ToastTone;
  title: string;
  description?: string;
  action?: ToastAction;
  /** Milliseconds on screen. `null` keeps it until dismissed. */
  duration?: number | null;
  /**
   * A toast with the same id replaces the previous one instead of stacking —
   * "syncing 3 sales…" becomes "3 sales synced" in place.
   */
  id?: string;
}

export interface ToastItem extends Required<Pick<ToastInput, 'tone' | 'title'>> {
  id: string;
  description?: string;
  action?: ToastAction;
  duration: number | null;
}

const DEFAULT_DURATION = 5_000;
/** More than this and the oldest go: a wall of toasts is noise, not news. */
const MAX_VISIBLE = 4;

let items: ToastItem[] = [];
const listeners = new Set<() => void>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
let sequence = 0;

function emit(): void {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function snapshot(): ToastItem[] {
  return items;
}

export function dismissToast(id: string): void {
  const timer = timers.get(id);
  if (timer) clearTimeout(timer);
  timers.delete(id);
  const next = items.filter((item) => item.id !== id);
  if (next.length !== items.length) {
    items = next;
    emit();
  }
}

/** Shows a toast and returns its id, so a caller can replace or dismiss it later. */
export function toast(input: ToastInput): string {
  sequence += 1;
  const id = input.id ?? `toast-${sequence}`;
  const item: ToastItem = {
    id,
    tone: input.tone ?? 'info',
    title: input.title,
    description: input.description,
    action: input.action,
    duration: input.duration === undefined ? DEFAULT_DURATION : input.duration,
  };

  const existing = timers.get(id);
  if (existing) clearTimeout(existing);
  timers.delete(id);

  const replaced = items.some((current) => current.id === id);
  items = replaced ? items.map((current) => (current.id === id ? item : current)) : [...items, item].slice(-MAX_VISIBLE);

  if (item.duration !== null) {
    timers.set(
      id,
      setTimeout(() => dismissToast(id), item.duration),
    );
  }
  emit();
  return id;
}

/** For tests: start from an empty screen. */
export function clearToasts(): void {
  timers.forEach((timer) => clearTimeout(timer));
  timers.clear();
  items = [];
  emit();
}

export function useToasts(): ToastItem[] {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
