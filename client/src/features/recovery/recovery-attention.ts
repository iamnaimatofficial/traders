import { useQuery } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api';

export const recoveryAttentionQueryKey = ['recovery', 'attention'] as const;

export const fetchRecoveryAttention = (signal?: AbortSignal) =>
  apiRequest<{ count: number }>('/recovery/attention', { signal });

/**
 * How many customers need a visit or a warning, for the sidebar's Recovery badge.
 *
 * Undefined while unknown or unavailable: a badge that cannot load is left off
 * rather than retried in a loop or allowed to disturb the navigation. The status
 * cache behind it refreshes every five minutes, so asking more often than that
 * would only re-read the same number.
 */
export function useRecoveryAttention(enabled: boolean): number | undefined {
  const query = useQuery({
    queryKey: recoveryAttentionQueryKey,
    queryFn: ({ signal }) => fetchRecoveryAttention(signal),
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
  });
  return query.data?.count;
}
