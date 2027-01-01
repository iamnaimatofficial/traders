import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { Dialog } from '@/components/ui/dialog';
import { FormAlert, Input } from '@/components/ui/field';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { formatDate, formatMoney } from '@/lib/format';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { fetchReturnableBill, fetchReturnableBills, returnableBillsKey } from './returns.api';
import type { ReturnableBill } from './returns.api';

/** Brings a bill's items into the return. Optional: anything can be returned without one. */
export function ReturnBillDialog({
  customer,
  currency,
  onPick,
  onClose,
}: {
  /** Shows only their bills. Null shows everyone's, and picking one chooses its customer. */
  customer: { id: string; name: string } | null;
  currency: string;
  onPick: (bill: ReturnableBill) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState('');
  const term = useDebouncedValue(search.trim(), 250);
  const customerId = customer?.id ?? '';
  const bills = useQuery({
    queryKey: returnableBillsKey(customerId, term),
    queryFn: ({ signal }) => fetchReturnableBills(customerId, term, signal),
    // What is left on a bill changes with every return.
    staleTime: 0,
    placeholderData: (previous) => previous,
  });
  const pick = useMutation({ mutationFn: (id: string) => fetchReturnableBill(id), onSuccess: onPick });

  return (
    <Dialog
      open
      onClose={onClose}
      title="Add from a bill"
      description={customer ? `Bills of ${customer.name}. Pick one to bring in its items.` : 'Pick a bill to bring in its customer and items.'}
    >
      <div className="grid gap-3 border-b border-line bg-surface px-5 py-3.5">
        <div className="relative">
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
          <Input
            autoFocus
            type="search"
            className="pl-9"
            aria-label="Search bills"
            placeholder="Bill number, customer or product"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        {pick.isError && <FormAlert>{pick.error.message}</FormAlert>}
      </div>

      {bills.isPending && <LoadingState label="Loading bills…" />}
      {bills.isError && <ErrorState message={bills.error.message} onRetry={() => void bills.refetch()} />}
      {bills.data?.length === 0 && (
        <div className="px-5 py-12 text-center">
          <p className="font-semibold text-ink">No bill found</p>
          <p className="mt-1 text-body-sm text-ink-muted">Only goods sold to this customer can be returned. Check the customer, or search for something else.</p>
        </div>
      )}
      {bills.data && bills.data.length > 0 && (
        <ul aria-label="Bills" className="min-h-64 divide-y divide-line-subtle bg-surface">
          {bills.data.map((bill) => (
            <li key={bill.id}>
              <button
                type="button"
                disabled={!bill.returnable || pick.isPending}
                onClick={() => pick.mutate(bill.id)}
                className="flex w-full items-center gap-4 px-5 py-3.5 text-left transition enabled:hover:bg-surface-sunken disabled:opacity-60"
              >
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold tabular text-ink">{bill.invoiceNumber}</span>
                  <span className="block truncate text-body-sm text-ink-muted">{bill.products.join(', ')}</span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block font-semibold tabular text-ink">{formatMoney(bill.total, currency)}</span>
                  <span className="block text-caption tabular text-ink-muted">
                    {bill.returnable ? `${customer ? '' : `${bill.customerName}, `}${formatDate(bill.date)}` : 'Already fully returned'}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
