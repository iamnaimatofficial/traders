import { useQuery } from '@tanstack/react-query';
import { fetchPendingBookingCount, pendingBookingsQueryKey } from './bookings.api';

/** How many booked orders are waiting, for the sidebar. Undefined until it can be said. */
export function usePendingBookings(enabled: boolean): number | undefined {
  const query = useQuery({
    queryKey: pendingBookingsQueryKey,
    queryFn: ({ signal }) => fetchPendingBookingCount(signal),
    enabled,
    // Orders arrive while the office is working on something else.
    refetchInterval: 60_000,
  });
  return query.data?.count;
}
