import { useQuery } from '@tanstack/react-query';
import { fetchWhatsAppStatus, statusRefetchInterval, whatsAppStatusQueryKey } from './whatsapp.api';

/**
 * The connection's status, kept fresh.
 *
 * Polling stops by itself when the feature is off or the tab is in the
 * background, so a switched-off server is asked once and left alone.
 */
export function useWhatsAppStatus(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: whatsAppStatusQueryKey,
    queryFn: ({ signal }) => fetchWhatsAppStatus(signal),
    enabled: options.enabled ?? true,
    refetchInterval: (query) => statusRefetchInterval(query.state.data),
    // A failed status check is not worth three retries; the next poll is.
    retry: false,
  });
}
