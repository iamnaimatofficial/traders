import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { ApiError } from '@/lib/api';
import { sessionQueryKey } from '@/features/auth/auth.api';
import { reportSessionEnded } from '@/features/auth/session-expiry';
import { settingsSummaryQueryKey } from '@/features/settings/settings.api';

/**
 * TanStack Query owns all server state. These defaults encode two rules the
 * whole app depends on:
 *  - a 4xx is a definitive answer, so it is never retried;
 *  - financial and stock data must never be shown stale after a mutation, which
 *    is why `staleTime` is short and mutations invalidate their queries.
 *
 * The caches also carry the app's single response to a lost session. Any request
 * can be the one that discovers it, so the check belongs here rather than in the
 * screens: without it a 401 surfaced as whatever error state that particular
 * screen happened to render, leaving a signed-out user looking at a broken page
 * with no way to understand it.
 */
export function createQueryClient(): QueryClient {
  /**
   * Decides whether a failure means the session is gone.
   *
   * Only 401s count, and only while the app believes it is signed in — the
   * session endpoint answers 401 for an anonymous visitor and the sign-in form
   * answers 401 for a wrong password, and neither is an expiry. Reading the
   * cached session is what separates them: on the sign-in screen there is no
   * user in the cache, so nothing is reported.
   */
  const handleFailure = (error: unknown): void => {
    if (!(error instanceof ApiError) || !error.isUnauthenticated) return;
    if (!client.getQueryData(sessionQueryKey)) return;

    // Drop the cached user first: the route guards read it, so this is what
    // actually moves the user to the sign-in screen.
    client.setQueryData(sessionQueryKey, null);
    reportSessionEnded({ reason: 'expired', message: error.message });
  };

  // `handleFailure` closes over `client` before it is initialised. That is safe
  // because the cache only calls it once a request has failed, which cannot
  // happen until after the constructor has returned.
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({ onError: handleFailure }),
    mutationCache: new MutationCache({
      onError: handleFailure,
      // Any change can alter how many categories, units or users there are, so
      // the settings menu's counts are marked stale after every successful write.
      // They refetch only while Settings is on screen; elsewhere this costs nothing.
      onSuccess: () => client.invalidateQueries({ queryKey: settingsSummaryQueryKey }),
    }),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        refetchOnWindowFocus: true,
        retry: (failureCount, error) => {
          // Client errors (validation, auth, not found) will not change on retry.
          if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false;
          return failureCount < 2;
        },
      },
      mutations: {
        // A failed write must surface to the user, not silently repeat — a
        // retried invoice or payment could post twice.
        retry: false,
      },
    },
  });

  return client;
}
