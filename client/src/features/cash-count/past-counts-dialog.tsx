import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Printer, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { cn } from '@/lib/cn';
import { countOf, formatDateTime } from '@/lib/format';
import { differenceText, rupees } from './cash-count';
import { cashCountListKey, cashCountsKey, deleteCashCountDraft, fetchCashCounts } from './cash-count.api';
import type { CashCountRecord } from './cash-count.api';

function outcome(record: CashCountRecord): { text: string; tone: string } {
  if (record.status === 'DRAFT') return { text: 'Draft', tone: 'text-info' };
  if (record.use === 'EXTRA') return { text: "Added to today's cash", tone: 'text-ink-muted' };
  if (record.difference === null) return { text: 'Count only', tone: 'text-ink-muted' };
  const difference = Number(record.difference);
  return { text: differenceText(difference), tone: difference === 0 ? 'text-success' : 'text-warning' };
}

/** Earlier counts: a draft to carry on with, a finalized one to print. */
export function PastCountsDialog({
  openCountId,
  onContinue,
  onPrint,
  onClose,
}: {
  /** The count on the screen behind, when it has something in it. */
  openCountId: string | null;
  onContinue: (record: CashCountRecord) => void;
  onPrint: (record: CashCountRecord) => void;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [deleting, setDeleting] = useState<string | null>(null);
  const counts = useQuery({
    queryKey: cashCountListKey(page),
    queryFn: ({ signal }) => fetchCashCounts(page, signal),
    placeholderData: keepPreviousData,
  });
  const remove = useMutation({
    mutationFn: deleteCashCountDraft,
    onSettled: () => {
      setDeleting(null);
      return queryClient.invalidateQueries({ queryKey: cashCountsKey });
    },
  });
  const pageCount = counts.data?.meta.pageCount ?? 1;

  return (
    <Dialog
      open
      onClose={onClose}
      title="Past counts"
      description="Open a draft to carry on, or print a finished count."
      footer={
        pageCount > 1 ? (
          <div className="flex items-center justify-end gap-2">
            <p className="mr-auto text-body-sm text-ink-muted">{`Page ${page} of ${pageCount}`}</p>
            <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              Previous
            </Button>
            <Button variant="secondary" size="sm" disabled={page >= pageCount} onClick={() => setPage(page + 1)}>
              Next
            </Button>
          </div>
        ) : undefined
      }
    >
      {counts.isPending ? (
        <LoadingState label="Loading past counts…" />
      ) : counts.isError ? (
        <ErrorState message={counts.error.message} onRetry={() => void counts.refetch()} />
      ) : counts.data.data.length === 0 ? (
        <EmptyState title="No counts yet" description="Finalize a count, or save a draft, and it is listed here." />
      ) : (
        <>
          {remove.isError && (
            <Callout tone="danger" role="alert" className="m-4">
              {remove.error.message}
            </Callout>
          )}
          <ul className="divide-y divide-line-subtle bg-surface">
            {counts.data.data.map((record) => {
              const { text, tone } = outcome(record);
              const draft = record.status === 'DRAFT';
              const blocked = openCountId !== null && openCountId !== record.id;
              return (
                <li key={record.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5">
                  <div className="min-w-[9rem] flex-1">
                    <p className="text-body font-semibold">{formatDateTime(record.at)}</p>
                    <p className="text-caption text-ink-muted">
                      {`${record.countedByName}, ${countOf(record.noteCount, 'note')}`}
                    </p>
                    {draft && blocked && (
                      <p className="text-caption text-ink-muted">Save or reset the count you have open first.</p>
                    )}
                  </div>
                  <div className="text-right">
                    <p className="text-body font-bold tabular">{rupees(Number(record.cashTotal))}</p>
                    <p className={cn('text-caption font-medium', tone)}>{text}</p>
                  </div>
                  {draft ? (
                    <div className="flex gap-2">
                      {deleting === record.id ? (
                        <Button
                          variant="danger-soft"
                          size="sm"
                          loading={remove.isPending}
                          onClick={() => remove.mutate(record.id)}
                        >
                          Delete draft
                        </Button>
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label="Delete this draft"
                          disabled={openCountId === record.id}
                          onClick={() => setDeleting(record.id)}
                        >
                          <Trash2 aria-hidden className="h-4 w-4" />
                        </Button>
                      )}
                      <Button
                        variant="secondary"
                        size="sm"
                        className="w-24"
                        disabled={blocked}
                        onClick={() => onContinue(record)}
                      >
                        Continue
                      </Button>
                    </div>
                  ) : (
                    <Button variant="secondary" size="sm" className="w-24" onClick={() => onPrint(record)}>
                      <Printer aria-hidden className="h-4 w-4" />
                      Print
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Dialog>
  );
}
