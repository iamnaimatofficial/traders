import { createContext, useContext } from 'react';
import type { AuthenticatedUser } from './auth.api';
import type { Permission } from './permissions';

/**
 * Session context and hooks.
 *
 * Kept apart from the provider component so consuming a session never pulls a
 * component module into the import graph — which also keeps Fast Refresh
 * working correctly during development.
 */
export interface SessionContextValue {
  user: AuthenticatedUser | null;
  status: 'loading' | 'authenticated' | 'anonymous' | 'error';
  /** Non-auth failure (network, server) — distinct from simply being signed out. */
  error: Error | null;
  /**
   * True when the user holds *any* of the given permissions.
   *
   * This replaced an `isAdmin` flag. A flag could only ever ask "is this person
   * the one role we shipped", which stops being a meaningful question the
   * moment a business defines its own roles. Asking what someone may do keeps
   * every screen correct no matter how the roles are arranged.
   *
   * Signed out is false, not an error: guards render before the redirect lands.
   */
  can: (...permissions: Permission[]) => boolean;
  signOut: () => Promise<void>;
  refresh: () => Promise<unknown>;
}

export const SessionContext = createContext<SessionContextValue | null>(null);

export function useSession(): SessionContextValue {
  const context = useContext(SessionContext);
  if (!context) throw new Error('useSession must be used inside a SessionProvider.');
  return context;
}

/**
 * The signed-in user, for components rendered behind `RequireAuth`. Throwing
 * rather than returning null keeps every protected screen free of null checks
 * that can never be true.
 */
export function useCurrentUser(): AuthenticatedUser {
  const { user } = useSession();
  if (!user) throw new Error('useCurrentUser was called outside an authenticated route.');
  return user;
}
