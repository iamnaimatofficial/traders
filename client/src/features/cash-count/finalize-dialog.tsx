import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/field';
import { cn } from '@/lib/cn';
import { countOf } from '@/lib/format';
import { cashOf, differenceFrom, differenceText, notesOf, rupees, toPayload } from './cash-count';
import type { Count } from './cash-count';
import { cashCountsKey, cashNowKey, finalizeCashCount } from './cash-count.api';
import type { CashCountRecord, CashCountUse } from './cash-count.api';

/** The last look before a count is locked: what the cash is, and what today's cash becomes. */
export function FinalizeDialog({
  count,
  addToCash,
  inHand,
  onClose,
  onDone,
}: {
  count: Count;
  /** Off when only the count is to be kept. */
  addToCash: boolean;
  /** Today's cash as the server last gave it; undefined while it is not known. */
  inHand: string | undefined;
  onClose: () => void;
  onDone: (record: CashCountRecord) => void;
}) {
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<'DRAWER' | 'EXTRA'>('DRAWER');
  const [note, setNote] = useState('');

  const use: CashCountUse = addToCash ? kind : 'NONE';
  const cash = cashOf(count);
  const known = inHand !== undefined;
  const difference = known ? differenceFrom(cash, inHand) : 0;

  const finalize = useMutation({
    mutationFn: () =>
      finalizeCashCount(count.id, {
        ...toPayload(count),
        use,
        ...(use === 'DRAWER' ? { expectedCash: inHand } : {}),
        note: use === 'NONE' ? null : note.trim() || null,
      }),
    onSuccess: async (record) => {
      onDone(record);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: cashCountsKey }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['reports'] }),
      ]);
    },
    // Most often today's cash has moved, so the figures here are brought up to date.
    onError: () => queryClient.invalidateQueries({ queryKey: cashNowKey }),
  });

  // Not the Finalize button: a second Enter must not lock a count by accident.
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    body.current?.querySelector<HTMLInputElement>('input:checked')?.focus();
  }, []);

  return (
    <Dialog
      open
      onClose={() => !finalize.isPending && onClose()}
      title="Finalize cash count?"
      description="A finalized count is locked. It can be viewed and printed, not changed."
      className="w-[min(34rem,calc(100vw-2rem))]"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" disabled={finalize.isPending} onClick={onClose}>
            Back
          </Button>
          <Button
            loading={finalize.isPending}
            disabled={use !== 'NONE' && !known}
            onClick={() => finalize.mutate()}
          >
            <Check aria-hidden className="h-4 w-4" />
            Finalize
          </Button>
        </div>
      }
    >
      <div ref={body} className="relative grid gap-4 p-5">
        <div className="flex items-end justify-between gap-3">
          <div>
            <p className="text-caption text-ink-muted">Total cash</p>
            <p className="text-[1.75rem] font-extrabold leading-9 tracking-[-0.03em] tabular">{rupees(cash)}</p>
          </div>
          <p className="pb-1 text-right text-body-sm tabular text-ink-muted">
            {countOf(notesOf(count), 'note')}
            <br />
            Bank {rupees(count.bank)}
          </p>
        </div>

        {use === 'NONE' ? (
          <Callout tone="info">
            {known ? `Only the count is saved. Today's cash stays at ${rupees(Number(inHand))}.` : 'Only the count is saved.'}
          </Callout>
        ) : (
          <>
            <fieldset className="grid gap-2">
              <legend className="mb-2 text-sm font-medium">What is this cash?</legend>
              <KindOption
                checked={kind === 'DRAWER'}
                onChoose={() => setKind('DRAWER')}
                title="All the cash in the drawer"
              >
                Today's cash becomes the amount you counted.
              </KindOption>
              <KindOption
                checked={kind === 'EXTRA'}
                onChoose={() => setKind('EXTRA')}
                title="Extra cash put into the drawer"
              >
                The amount goes on top of today's cash. For money not already in the app.
              </KindOption>
            </fieldset>

            {known && (
              <div className="rounded-lg border border-line bg-surface-sunken px-4 py-3">
                <p className="text-caption text-ink-muted">Today's cash</p>
                <p className="mt-0.5 flex flex-wrap items-baseline gap-x-2.5 text-body tabular">
                  <span className="text-ink-muted">{rupees(Number(inHand))} becomes</span>
                  <b className="text-[1.25rem] font-bold leading-7">
                    {rupees(kind === 'DRAWER' ? cash : Number(inHand) + cash)}
                  </b>
                </p>
              </div>
            )}

            {kind === 'EXTRA' ? (
              <Callout tone="warning">
                Don't use this for cash from sales or payments. Today's cash already has it, so it would be counted twice.
              </Callout>
            ) : !known ? null : difference === 0 ? (
              <Callout tone="success">The count matches the app.</Callout>
            ) : (
              <Callout tone="warning">
                {`${differenceText(difference)}. The difference is saved with this count, with your name and the time.`}
              </Callout>
            )}

            {(kind === 'EXTRA' || difference !== 0) && (
              <Field label={kind === 'EXTRA' ? 'Where it came from' : 'Reason for the difference'}>
                {(controlProps) => (
                  <Input
                    {...controlProps}
                    maxLength={200}
                    autoComplete="off"
                    placeholder={kind === 'EXTRA' ? 'For example: owner, bank withdrawal' : 'Optional'}
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                  />
                )}
              </Field>
            )}
          </>
        )}

        {count.bank > 0 && (
          <p className="text-caption text-ink-muted">
            The bank amount is noted on this count only. It doesn't change your bank accounts or today's cash.
          </p>
        )}
        {finalize.isError && (
          <Callout tone="danger" role="alert">
            {finalize.error.message}
          </Callout>
        )}
      </div>
    </Dialog>
  );
}

function KindOption({
  checked,
  onChoose,
  title,
  children,
}: {
  checked: boolean;
  onChoose: () => void;
  title: string;
  children: ReactNode;
}) {
  return (
    <label
      className={cn(
        'flex cursor-pointer items-start gap-3 rounded-lg border bg-surface p-3.5 transition',
        checked ? 'border-focus ring-1 ring-focus' : 'border-line hover:border-line-strong',
      )}
    >
      <input
        type="radio"
        name="cash-count-use"
        checked={checked}
        onChange={onChoose}
        className="mt-1 h-4 w-4 accent-[hsl(var(--focus))]"
      />
      <span>
        <span className="block text-body font-semibold">{title}</span>
        <span className="block text-body-sm text-ink-muted">{children}</span>
      </span>
    </label>
  );
}
