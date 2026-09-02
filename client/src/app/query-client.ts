import { QueryClient } from '@tanstack/react-query';
import { ApiError } from '@/lib/api';

/**
 * TanStack Query owns all server state. These defaults encode two rules the
 * whole app depends on:
 *  - a 4xx is a definitive answer, so it is never retried;
 *  - financial and stock data must never be shown stale after a mutation, which
 *    is why `staleTime` is short and mutations invalidate their queries.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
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
}
