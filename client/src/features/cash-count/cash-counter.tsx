import { useEffect, useState } from 'react';
import { Banknote } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button-variants';
import { toast } from '@/lib/toast';
import { emptyCount, fromRecord, isEmpty, loadCount, notesOf, storeCount } from './cash-count';
import type { Count } from './cash-count';
import type { CashCountRecord } from './cash-count.api';
import { CashCountDialog } from './cash-count-dialog';
import { reportOf } from './count-report';
import type { CountReport } from './count-report';
import { CountReportDialog } from './count-report-dialog';
import { FinalizeDialog } from './finalize-dialog';
import { PastCountsDialog } from './past-counts-dialog';
import { useCashNow } from './use-cash-now';

/**
 * The header's Count cash button and everything it opens.
 *
 * The count lives here, above the dialog, so closing the window keeps it.
 */
export function CashCounter({ user, shopName }: { user: { id: string; name: string }; shopName: string }) {
  const [count, setCount] = useState<Count>(() => loadCount(user.id));
  const [open, setOpen] = useState(false);
  const [pastOpen, setPastOpen] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [addToCash, setAddToCash] = useState(true);
  const [report, setReport] = useState<CountReport | null>(null);
  const now = useCashNow(open);

  useEffect(() => storeCount(user.id, count), [user.id, count]);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.code !== 'KeyC') return;
      // Never over another window: it may hold a half-made payment.
      if (document.querySelector('dialog[open]')) return;
      event.preventDefault();
      setOpen(true);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  const startAfresh = () => {
    setCount(emptyCount());
    setAddToCash(true);
    setOpen(false);
  };

  const close = () => {
    setOpen(false);
    if (!isEmpty(count)) toast({ title: 'Your count is kept', description: 'Open Count cash to carry on.' });
  };

  const finalized = (record: CashCountRecord) => {
    setFinalizing(false);
    startAfresh();
    toast({
      tone: 'success',
      title: 'Cash count finalized',
      description: record.use === 'NONE' ? 'Only the count was saved.' : "Today's cash is updated.",
      action: { label: 'Print', onClick: () => setReport(reportOf(record)) },
      duration: 8_000,
    });
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Count cash"
        aria-keyshortcuts="Alt+C"
        title="Count cash (Alt+C)"
        className={buttonVariants({ variant: 'secondary', size: 'sm', className: 'h-9 max-sm:w-9 max-sm:px-0 text-body-sm' })}
      >
        <Banknote aria-hidden className="h-4 w-4" />
        <span className="hidden sm:inline">Count cash</span>
      </button>

      {open && (
        <CashCountDialog
          count={count}
          onChange={setCount}
          now={now}
          addToCash={addToCash}
          onAddToCashChange={setAddToCash}
          onClose={close}
          onShowPast={() => setPastOpen(true)}
          onPrint={() =>
            setReport({ count, at: new Date(), by: user.name, finalized: false, difference: null, note: null })
          }
          onDraftSaved={() => {
            startAfresh();
            toast({
              tone: 'success',
              title: 'Draft saved',
              action: { label: 'View past counts', onClick: () => setPastOpen(true) },
            });
          }}
          onFinalize={() => {
            void now.refetch();
            setFinalizing(true);
          }}
        />
      )}
      {finalizing && (
        <FinalizeDialog
          count={count}
          addToCash={addToCash && notesOf(count) > 0}
          inHand={now.data?.inHand}
          onClose={() => setFinalizing(false)}
          onDone={finalized}
        />
      )}
      {pastOpen && (
        <PastCountsDialog
          openCountId={isEmpty(count) ? null : count.id}
          onClose={() => setPastOpen(false)}
          onPrint={(record) => setReport(reportOf(record))}
          onContinue={(record) => {
            if (isEmpty(count)) setCount(fromRecord(record));
            setPastOpen(false);
            setOpen(true);
          }}
        />
      )}
      {report && <CountReportDialog report={report} shopName={shopName} onClose={() => setReport(null)} />}
    </>
  );
}
