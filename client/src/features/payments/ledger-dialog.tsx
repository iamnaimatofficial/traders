import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { TriangleAlert } from 'lucide-react';
import { Badge } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { LoadingState } from '@/components/ui/states';
import { cn } from '@/lib/cn';
import { formatDateTime, formatMoney } from '@/lib/format';
import { LEDGER_ENTRY_LABELS, fetchLedger, ledgerQueryKey } from './payments.api';
import type { LedgerEntry, OutstandingRow, PartyType } from './payments.api';

const PAGE_SIZE = 15;

/**
 * A party's ledger.
 *
 * The running balance shown against each entry is computed by the database over
 * the whole history, so it stays correct on page two — summing only the visible
 * rows would not.
 */
export function LedgerDialog({
  open,
  onClose,
  partyType,
  party,
  currency,
}: {
  open: boolean;
  onClose: () => void;
  partyType: PartyType;
  party: OutstandingRow | null;
  currency: string;
}) {
  const [page, setPage] = useState(1);

  useEffect(() => {
    if (open) setPage(1);
  }, [open, party?.partyId]);

  const ledger = useQuery({
    queryKey: ledgerQueryKey(partyType, party?.partyId ?? '', page),
    queryFn: ({ signal }) => fetchLedger(partyType, party?.partyId as string, page, signal),
    enabled: open && party !== null,
    placeholderData: keepPreviousData,
  });

  const isCustomer = partyType === 'CUSTOMER';

  const columns: Column<LedgerEntry>[] = [
    {
      key: 'entry',
      header: 'Entry',
      render: (row) => (
        <>
          <span className="block font-medium">
            {LEDGER_ENTRY_LABELS[row.type]}
            {row.invoiceNumber && (
              <Link
                to={`/sales-invoices/${row.referenceId ?? ''}`}
                className="ml-2 font-mono text-xs underline-offset-2 hover:underline"
              >
                {row.invoiceNumber}
              </Link>
            )}
          </span>
          {row.notes && <span className="block text-xs text-muted-foreground">{row.notes}</span>}
        </>
      ),
    },
    {
      key: 'amount',
      header: 'Change',
      align: 'right',
      className: 'tabular',
      // Positive increases what is owed; negative reduces it.
      render: (row) => (
        <span className={cn('font-medium', Number(row.amount) < 0 ? 'text-success' : 'text-foreground')}>
          {Number(row.amount) > 0 ? '+' : ''}
          {formatMoney(row.amount, currency)}
        </span>
      ),
    },
    {
      key: 'runningBalance',
      header: 'Balance',
      align: 'right',
      className: 'tabular',
      render: (row) => formatMoney(row.runningBalance, currency),
    },
    {
      key: 'createdAt',
      header: 'Recorded',
      render: (row) => (
        <>
          <span className="block whitespace-nowrap">{formatDateTime(row.createdAt)}</span>
          <span className="block text-xs text-muted-foreground">{row.createdByName}</span>
        </>
      ),
    },
  ];

  const data = ledger.data;
  const balance = Number(data?.balance ?? '0');

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Ledger — ${party?.name ?? ''}`}
      description={
        isCustomer
          ? 'Every entry that makes up this customer’s balance, newest first.'
          : 'Every entry that makes up this supplier’s balance, newest first.'
      }
    >
      {ledger.isPending ? (
        <LoadingState label="Loading ledger…" />
      ) : data ? (
        <div className="flex flex-wrap items-center gap-x-8 gap-y-3 border-b border-border bg-muted/40 px-5 py-4 text-sm">
          <span>
            <span className="block text-xs text-muted-foreground">
              {balance < 0 ? 'Advance held' : isCustomer ? 'Owes' : 'Owed'}
            </span>
            <span className="tabular text-lg font-semibold">
              {formatMoney(String(Math.abs(balance)), currency)}
            </span>
          </span>
          <span>
            <span className="block text-xs text-muted-foreground">Opening balance</span>
            <span className="tabular text-lg font-semibold">{formatMoney(data.storedOpeningBalance, currency)}</span>
          </span>
          {data.creditLimit && (
            <span>
              <span className="block text-xs text-muted-foreground">Credit limit</span>
              <span className="tabular text-lg font-semibold">{formatMoney(data.creditLimit, currency)}</span>
            </span>
          )}

          {/* Surfaced, not hidden: the transactions are the record, so a stored
              opening balance that disagrees with them is worth reporting. */}
          {data.reconciles ? (
            <Badge tone="success">Reconciled</Badge>
          ) : (
            <span className="flex items-center gap-2 rounded-md bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">
              <TriangleAlert aria-hidden className="h-4 w-4 shrink-0" />
              The stored opening balance does not match this history.
            </span>
          )}
        </div>
      ) : null}

      <DataTable
        columns={columns}
        rows={data?.entries}
        rowKey={(row) => row.id}
        isPending={ledger.isPending}
        isError={ledger.isError}
        error={ledger.error}
        onRetry={() => void ledger.refetch()}
        loadingLabel="Loading ledger…"
        unit="entries"
        meta={
          data
            ? {
                total: data.entryCount,
                page,
                pageSize: PAGE_SIZE,
                pageCount: Math.max(1, Math.ceil(data.entryCount / PAGE_SIZE)),
              }
            : undefined
        }
        onPageChange={setPage}
        empty={{
          title: 'No ledger entries yet',
          description: isCustomer
            ? 'This customer has no opening balance, invoices or payments recorded.'
            : 'This supplier has no opening balance, charges or payments recorded.',
        }}
      />
    </Dialog>
  );
}
