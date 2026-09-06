import { useMemo } from 'react';
import type { ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/lib/api';
import { fetchSession, logout as logoutRequest, sessionQueryKey } from './auth.api';
import { SessionContext } from './session';
import type { SessionContextValue } from './session';

/**
 * Session state.
 *
 * The signed-in user is server state, so it is owned by TanStack Query rather
 * than duplicated into a client store. This provider exposes it plus the
 * permission test that navigation and route guards need.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: sessionQueryKey,
    queryFn: ({ signal }) => fetchSession(signal),
    // A 401 is the normal "not signed in" answer, not a transient failure;
    // retrying it would delay the redirect to the login screen.
    retry: (failureCount, error) => !(error instanceof ApiError && error.isUnauthenticated) && failureCount < 2,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  });

  const signOutMutation = useMutation({
    mutationFn: logoutRequest,
    // The cache holds business data belonging to the user who just left; it is
    // cleared whether or not the request succeeded.
    onSettled: () => {
      queryClient.clear();
    },
  });

  const value = useMemo<SessionContextValue>(() => {
    const unauthenticated = query.error instanceof ApiError && query.error.isUnauthenticated;
    const user = query.data ?? null;
    const granted = new Set(user?.permissions ?? []);

    const status: SessionContextValue['status'] = query.isPending
      ? 'loading'
      : user
        ? 'authenticated'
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
  }, [query.data, query.error, query.isError, query.isPending, queryClient, signOutMutation]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
