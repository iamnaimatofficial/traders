/**
 * The one place that records "the session ended while the app was in use".
 *
 * This exists because the failure arrives outside React. A session can end at
 * any moment — the cookie expires, an administrator deactivates the account, the
 * user changes their own credentials — and the app only finds out when some
 * unrelated request comes back 401. That request could be anywhere: a dashboard
 * refetch, a save, a background window-focus poll. Handling it in each screen
 * would mean every screen guessing, which is why the app previously showed a
 * table-shaped error instead of signing the user out.
 *
 * The reason is *kept* rather than only broadcast, because the sign-in screen
 * usually mounts after the event that caused the redirect. `takeReason` reads it
 * once and clears it, so the notice appears on the next sign-in screen and never
 * again after that.
 */

export type SessionEndReason =
  /** The session was cut off: expired, revoked, or the account deactivated. */
  | 'expired'
  /** The user changed their own email or password, which ends every session. */
  | 'credentials-changed';

export interface SessionEnd {
  reason: SessionEndReason;
  /** The server's own wording where it gave one; it is more specific than ours. */
  message?: string;
}

const listeners = new Set<(end: SessionEnd) => void>();
let pending: SessionEnd | null = null;

/** Records that the session has ended and tells anyone listening. */
export function reportSessionEnded(end: SessionEnd): void {
  pending = end;
  for (const listener of listeners) listener(end);
}

export function subscribeSessionEnded(listener: (end: SessionEnd) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Reads the pending reason and clears it, so the notice is shown exactly once. */
export function takeSessionEnd(): SessionEnd | null {
  const end = pending;
  pending = null;
  return end;
}

/** Drops any pending reason — used on a successful sign-in. */
export function clearSessionEnd(): void {
  pending = null;
}

export const SESSION_END_MESSAGE: Record<SessionEndReason, string> = {
  expired: 'Your session has ended. Please sign in again.',
  'credentials-changed': 'Your sign-in details changed, so you were signed out. Please sign in again.',
};
