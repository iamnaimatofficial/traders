import { useSyncExternalStore } from 'react';

/**
 * Whether the server can be reached, as far as this tab knows.
 *
 * Two signals, because neither is enough alone. `navigator.onLine` is instant
 * but only knows about the device's own network: a shop Wi-Fi whose internet
 * line is down still reports "online". The other signal is the app's own
 * experience — a request that got no answer marks the server unreachable, and
 * the next one that does answer (or a health check) clears it.
 */

export type ConnectionState = 'online' | 'offline' | 'unreachable';

let browserOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
let serverUnreachable = false;
let current: ConnectionState = compute();
const listeners = new Set<() => void>();
let listening = false;

function compute(): ConnectionState {
  if (!browserOnline) return 'offline';
  return serverUnreachable ? 'unreachable' : 'online';
}

function update(): void {
  const next = compute();
  if (next === current) return;
  current = next;
  listeners.forEach((listener) => listener());
}

function listen(): void {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  window.addEventListener('online', () => {
    browserOnline = true;
    // A network that has just come back has not yet been proven to reach the
    // server, but it is the moment to try; the next request settles it.
    serverUnreachable = false;
    update();
  });
  window.addEventListener('offline', () => {
    browserOnline = false;
    update();
  });
}

export function subscribeConnection(listener: () => void): () => void {
  listen();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function connectionState(): ConnectionState {
  listen();
  return current;
}

/** A request got no answer. */
export function markUnreachable(): void {
  serverUnreachable = true;
  update();
}

/** A request was answered — whatever the answer, the server is there. */
export function markReachable(): void {
  serverUnreachable = false;
  update();
}

/** For tests. */
export function resetConnection(online = true): void {
  browserOnline = online;
  serverUnreachable = false;
  update();
}

export function useConnection(): ConnectionState {
  return useSyncExternalStore(subscribeConnection, connectionState, connectionState);
}

/** Asks the server whether it is up. Unauthenticated and outside the rate limiter. */
export async function pingServer(timeoutMs = 5_000): Promise<boolean> {
  const base = import.meta.env.VITE_API_BASE_URL ?? '/api';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${base}/health/live`, { signal: controller.signal, cache: 'no-store' });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
