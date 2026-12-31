import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, History, Plus, Printer, RotateCcw, Save, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/cn';
import { countOf } from '@/lib/format';
import { Breakdown } from './breakdown';
import {
  DENOMINATIONS,
  cashOf,
  countedNotes,
  differenceFrom,
  differenceText,
  digitsOf,
  emptyCount,
  isEmpty,
  notesOf,
  number,
  quantityOf,
  rupees,
  toPayload,
  withEntry,
  withQuantity,
} from './cash-count';
import type { Count } from './cash-count';
import { cashCountsKey, saveCashCountDraft } from './cash-count.api';
import { EntryPanel } from './entry-panel';
import { NoteCard } from './note-card';
import type { CashNow } from './use-cash-now';

const LABEL = 'text-caption text-sidebar-ink-muted';
const FIGURE = 'mt-0.5 text-[1.125rem] font-bold leading-7 tabular';

export function CashCountDialog({
  count,
  onChange,
  now,
  addToCash,
  onAddToCashChange,
  onClose,
  onShowPast,
  onPrint,
  onDraftSaved,
  onFinalize,
}: {
  count: Count;
  onChange: (count: Count) => void;
  now: CashNow;
  addToCash: boolean;
  onAddToCashChange: (next: boolean) => void;
  onClose: () => void;
  onShowPast: () => void;
  onPrint: () => void;
  onDraftSaved: () => void;
  onFinalize: () => void;
}) {
  const queryClient = useQueryClient();
  const [entryOpen, setEntryOpen] = useState(false);
  /** What Reset cleared, for as long as nothing new has been counted. */
  const [cleared, setCleared] = useState<Count | null>(null);
  const notes = useRef<HTMLDivElement>(null);
  const bankField = useRef<HTMLInputElement>(null);
  const finalizeButton = useRef<HTMLButtonElement>(null);
  const addTile = useRef<HTMLButtonElement>(null);

  const cash = cashOf(count);
  const noteCount = notesOf(count);
  const kinds = countedNotes(count).length;
  const empty = isEmpty(count);

  const saveDraft = useMutation({
    mutationFn: () => saveCashCountDraft(count.id, toPayload(count)),
    onSuccess: () => {
      onDraftSaved();
      return queryClient.invalidateQueries({ queryKey: cashCountsKey });
    },
  });

  const focusNote = (index: number) => notes.current?.querySelectorAll('input')[index]?.focus();

  // Ready to type at once, except on a phone, where it would throw the keyboard over the screen.
  useEffect(() => {
    if (window.matchMedia?.('(min-width: 1024px)').matches) focusNote(0);
  }, []);

  const reset = () => {
    setCleared(count);
    // A new count, not an emptied draft: saving it must not overwrite the draft it came from.
    onChange(emptyCount());
    focusNote(0);
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Count cash"
      description={<span className="max-sm:hidden">Type how many notes you have. Enter moves to the next note.</span>}
      size="xl"
      className="max-sm:max-h-[94dvh] lg:h-[min(46rem,calc(100dvh-2rem))]"
      headerActions={
        <Button variant="secondary" size="sm" onClick={onShowPast}>
          <History aria-hidden className="h-4 w-4" />
          Past counts
        </Button>
      }
      footer={
        <div className="flex flex-wrap items-center gap-2">
          {empty && cleared ? (
            <Button
              variant="ghost"
              className="max-sm:flex-1 max-sm:px-2 sm:-ml-2 sm:mr-auto"
              onClick={() => {
                onChange(cleared);
                setCleared(null);
              }}
            >
              <Undo2 aria-hidden className="h-4 w-4" />
              Undo reset
            </Button>
          ) : (
            <Button
              variant="ghost"
              disabled={empty}
              onClick={reset}
              className="max-sm:flex-1 max-sm:px-2 sm:-ml-2 sm:mr-auto"
            >
              <RotateCcw aria-hidden className="h-4 w-4" />
              Reset count
            </Button>
          )}
          <Button
            variant="secondary"
            disabled={empty}
            loading={saveDraft.isPending}
            onClick={() => saveDraft.mutate()}
            className="max-sm:flex-1 max-sm:px-2"
          >
            <Save aria-hidden className="h-4 w-4" />
            Save draft
          </Button>
          <Button variant="secondary" disabled={empty} onClick={onPrint} className="max-sm:flex-1 max-sm:px-2">
            <Printer aria-hidden className="h-4 w-4" />
            <span>
              Print<span className="max-sm:hidden"> report</span>
            </span>
          </Button>
          <Button
            ref={finalizeButton}
            disabled={empty || saveDraft.isPending}
            onClick={onFinalize}
            className="max-sm:w-full"
          >
            <Check aria-hidden className="h-4 w-4" />
            Finalize cash count
          </Button>
          {saveDraft.isError && (
            <Callout tone="danger" role="alert" className="w-full">
              {saveDraft.error.message}
            </Callout>
          )}
        </div>
      }
    >
      <div className="today-panel sticky top-0 z-10 text-white" style={{ boxShadow: 'none' }}>
        <div className="grid grid-cols-2 items-center gap-x-4 gap-y-2.5 px-5 py-3.5 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,.7fr)_minmax(0,.9fr)_minmax(0,1.15fr)_minmax(0,1.3fr)]">
          <div className="min-w-0 max-lg:col-span-2 max-lg:flex max-lg:items-end max-lg:justify-between max-lg:gap-3">
            <div>
              <p className={LABEL}>Total cash</p>
              <p
                role="status"
                aria-label="Total cash"
                className="text-[2rem] font-extrabold leading-[2.5rem] tracking-[-0.035em] tabular lg:text-[2.375rem] lg:leading-[2.875rem]"
              >
                {rupees(cash)}
              </p>
            </div>
            <p className="pb-1.5 text-right text-body-sm tabular text-sidebar-ink-muted lg:hidden">
              {countOf(noteCount, 'note')}
              <br />
              {`${kinds} of ${DENOMINATIONS.length} denominations`}
            </p>
          </div>
          <SummaryFigure label="Notes">{number(noteCount)}</SummaryFigure>
          <SummaryFigure label="Denominations">{`${kinds} of ${DENOMINATIONS.length}`}</SummaryFigure>
          <div className="min-w-0 lg:border-l lg:border-white/10 lg:pl-4">
            <label htmlFor="cash-count-bank" className={LABEL}>
              Bank amount
            </label>
            <div className="relative mt-1">
              <span
                aria-hidden
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-body text-sidebar-ink-muted"
              >
                Rs
              </span>
              <input
                id="cash-count-bank"
                ref={bankField}
                inputMode="numeric"
                autoComplete="off"
                placeholder="0"
                value={count.bank ? number(count.bank) : ''}
                onChange={(event) => onChange({ ...count, bank: digitsOf(event.target.value) })}
                onFocus={(event) => event.target.select()}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter') return;
                  event.preventDefault();
                  finalizeButton.current?.focus();
                }}
                className="h-10 w-full rounded-control border border-white/20 bg-white/10 pl-9 pr-3 text-[0.9375rem] font-semibold tabular text-white placeholder:text-white/60 focus:bg-white/15"
              />
            </div>
          </div>
          <div className="min-w-0 border-l border-white/10 pl-4">
            <p className={LABEL}>
              Grand total<span className="max-sm:hidden">, cash and bank</span>
            </p>
            <p className="mt-0.5 text-[1.375rem] font-bold leading-8 tracking-tight tabular">{rupees(cash + count.bank)}</p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 px-4 py-3 sm:px-5 lg:grid-cols-[minmax(0,1fr)_24.5rem]">
        <div className="grid min-w-0 content-start gap-3">
          <div ref={notes} role="group" aria-label="Notes" className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {DENOMINATIONS.map((note, index) => (
              <NoteCard
                key={note}
                note={note}
                quantity={quantityOf(count, note)}
                onChange={(quantity) => onChange(withQuantity(count, note, quantity))}
                onMove={(step) => {
                  if (index + step === DENOMINATIONS.length) bankField.current?.focus();
                  else focusNote(index + step);
                }}
              />
            ))}
            <button
              ref={addTile}
              type="button"
              aria-expanded={entryOpen}
              onClick={() => setEntryOpen(true)}
              className="flex min-h-[4rem] items-center justify-center gap-2 rounded-xl border border-dashed border-line-strong bg-transparent px-3 text-body font-semibold text-ink-muted transition hover:bg-surface hover:text-ink"
            >
              <Plus aria-hidden className="h-4 w-4" />
              Add cash entry
            </button>
          </div>

          {entryOpen ? (
            <EntryPanel
              onAdd={(note, quantity) => onChange(withEntry(count, note, quantity))}
              onClose={() => {
                setEntryOpen(false);
                addTile.current?.focus();
              }}
            />
          ) : (
            <TodaysCash now={now} counted={cash} hasNotes={noteCount > 0} on={addToCash} onChange={onAddToCashChange} />
          )}
        </div>
        <div className="grid min-w-0 content-start gap-4">
          <Breakdown count={count} onChange={(note, quantity) => onChange(withQuantity(count, note, quantity))} />
        </div>
      </div>
    </Dialog>
  );
}

function SummaryFigure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="hidden border-l border-white/10 pl-4 lg:block">
      <p className={LABEL}>{label}</p>
      <p className={FIGURE}>{children}</p>
    </div>
  );
}

/** The app's figure beside the counted one, and whether finalizing may change it. */
function TodaysCash({
  now,
  counted,
  hasNotes,
  on,
  onChange,
}: {
  now: CashNow;
  counted: number;
  hasNotes: boolean;
  on: boolean;
  onChange: (next: boolean) => void;
}) {
  const difference = now.data && hasNotes ? differenceFrom(counted, now.data.inHand) : null;

  return (
    <section aria-label="Today's cash" className="rounded-panel border border-line bg-surface shadow-xs">
      <dl className="grid grid-cols-3 gap-3 px-4 py-3.5">
        <Compared label="Today's cash in the app">
          {now.data ? rupees(Number(now.data.inHand)) : now.isError ? 'Not available' : '…'}
        </Compared>
        <Compared label="You counted">{rupees(counted)}</Compared>
        <Compared
          label="Difference"
          className={difference === null ? 'text-ink-muted' : difference === 0 ? 'text-success' : 'text-warning'}
        >
          {difference === null ? (hasNotes ? '…' : 'Not counted') : differenceText(difference)}
        </Compared>
      </dl>
      {now.isError && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line-subtle px-4 py-3">
          <p role="alert" className="mr-auto text-body-sm text-warning">
            Today's cash could not be loaded. Your count is kept on this device.
          </p>
          <Button variant="secondary" size="sm" loading={now.isFetching} onClick={() => void now.refetch()}>
            Try again
          </Button>
        </div>
      )}
      <div className="flex items-center gap-3 border-t border-line-subtle px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="text-body font-semibold">Add to today's cash</p>
          <p className="text-caption text-ink-muted">
            {on ? 'Cash in hand is updated when you finalize.' : 'The count is saved, and cash in hand stays as it is.'}
          </p>
        </div>
        <Switch checked={on} onChange={onChange} label="Add to today's cash" />
      </div>
    </section>
  );
}

function Compared({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-caption text-ink-muted">{label}</dt>
      <dd className={cn('mt-0.5 text-[1.0625rem] font-bold leading-6 tabular', className)}>{children}</dd>
    </div>
  );
}
