import { useQuery } from '@tanstack/react-query';
import { cashNowKey, fetchCashNow } from './cash-count.api';

/** Today's cash as the server has it, asked for afresh each time the counter opens. */
export function useCashNow(enabled: boolean) {
  return useQuery({
    queryKey: cashNowKey,
    queryFn: ({ signal }) => fetchCashNow(signal),
    enabled,
    staleTime: 0,
    gcTime: 0,
  });
}

export type CashNow = ReturnType<typeof useCashNow>;
