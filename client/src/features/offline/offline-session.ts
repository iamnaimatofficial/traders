import type { AuthenticatedUser } from '@/features/auth/auth.api';

/**
 * The last signed-in user, remembered on this device so the app can open when
 * the server cannot be reached.
 *
 * This is not a sign-in. The session itself is the HTTP-only cookie, which this
 * cannot read or extend, and every request the app makes is still checked by the
 * server. What it allows is opening the app — to the sale screen, which works
 * from the device's own copies — while offline, as the person who was last signed
 * in here. The moment the server answers, its view of the session wins: a 401
 * forgets this and goes to the sign-in screen.
 *
 * Forgotten on sign-out and on any 401.
 */

const KEY = 'nt.offline.user';

export function rememberUser(user: AuthenticatedUser): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(user));
  } catch {
    // Storage blocked: the app simply cannot open offline.
  }
}

export function recallUser(): AuthenticatedUser | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthenticatedUser;
    return parsed && typeof parsed.id === 'string' && Array.isArray(parsed.permissions) ? parsed : null;
  } catch {
    return null;
  }
}

export function forgetUser(): void {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    /* nothing stored */
  }
}
