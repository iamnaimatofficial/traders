import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/lib/api';
import { forgetUser, recallUser, rememberUser } from '@/features/offline/offline-session';
import { forgetSnapshots } from '@/features/offline/snapshots';
import { fetchSession, logout as logoutRequest, sessionQueryKey } from './auth.api';
import { SessionContext } from './session';
import type { SessionContextValue } from './session';

/**
 * Session state.
 *
 * The signed-in user is server state, so it is owned by TanStack Query rather
 * than duplicated into a client store. This provider exposes it plus the
 * permission test that navigation and route guards need.
 *
 * Offline: when the server cannot be reached at all — the request is paused for
 * a browser with no network, or failed without an answer — the last user signed
 * in on this device stands in, so the sale screen can open and sell from its
 * saved copies. Any answer from the server replaces that at once.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  // Read once: what this device remembered when the app opened.
  const [remembered, setRemembered] = useState(recallUser);

  const query = useQuery({
    queryKey: sessionQueryKey,
    queryFn: ({ signal }) => fetchSession(signal),
    // A 401 is the normal "not signed in" answer, not a transient failure;
    // retrying it would delay the redirect to the login screen.
    retry: (failureCount, error) => !(error instanceof ApiError && error.isUnauthenticated) && failureCount < 2,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  });

  const unauthenticated = query.error instanceof ApiError && query.error.isUnauthenticated;

  // Keep the device's memory in step with what the server says. The in-memory
  // copy needs no update here: the fallback below never applies once the server
  // has said "signed in" (data) or "not signed in" (null, 401).
  useEffect(() => {
    if (query.data) rememberUser(query.data);
    else if (query.data === null || unauthenticated) forgetUser();
  }, [query.data, unauthenticated]);

  const signOutMutation = useMutation({
    mutationFn: logoutRequest,
    // The cache holds business data belonging to the user who just left; it is
    // cleared whether or not the request succeeded. So are the copies kept on
    // this device for selling offline.
    onSettled: () => {
      const leaving = query.data ?? remembered;
      forgetUser();
      setRemembered(null);
      if (leaving) void forgetSnapshots(leaving.id);
      queryClient.clear();
    },
  });

  const value = useMemo<SessionContextValue>(() => {
    // `failureReason` is set from the first failed attempt, while TanStack is
    // still retrying — so the app opens on the remembered user straight away
    // instead of after the retries have run out.
    const noAnswer =
      query.fetchStatus === 'paused' || (query.failureReason instanceof ApiError && query.failureReason.status === 0);
    const offlineUser = query.data === undefined && noAnswer ? remembered : null;
    const user = query.data ?? offlineUser ?? null;
    const granted = new Set(user?.permissions ?? []);

    const status: SessionContextValue['status'] = user
      ? 'authenticated'
      : query.isPending
        ? 'loading'
        : unauthenticated
          ? 'anonymous'
          : query.isError
            ? 'error'
            : 'anonymous';

    return {
      user,
      status,
      error: status === 'error' ? (query.error as Error) : null,
      // A Set because navigation asks this a few dozen times per render pass.
      can: (...permissions) => permissions.some((permission) => granted.has(permission)),
      signOut: async () => {
        await signOutMutation.mutateAsync();
      },
      refresh: () => queryClient.invalidateQueries({ queryKey: sessionQueryKey }),
    };
  }, [query.data, query.error, query.failureReason, query.fetchStatus, query.isError, query.isPending, queryClient, remembered, signOutMutation, unauthenticated]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
