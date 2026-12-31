import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Plus, TriangleAlert, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { cn } from '@/lib/cn';
import { DENOMINATIONS, checkEntry, digitsOf, number, rupees } from './cash-count';
import type { Denomination } from './cash-count';
import { NoteChip } from './note-chip';

/** Adds a bundle: a note, then its quantity or its amount, each working out the other. */
export function EntryPanel({
  onAdd,
  onClose,
}: {
  onAdd: (note: Denomination, quantity: number) => void;
  onClose: () => void;
}) {
  const [note, setNote] = useState<Denomination>(500);
  const [typed, setTyped] = useState<{ by: 'quantity' | 'amount'; value: number }>({ by: 'quantity', value: 0 });
  const [added, setAdded] = useState<string | null>(null);
  const panel = useRef<HTMLElement>(null);
  const quantityField = useRef<HTMLInputElement>(null);
  const amountField = useRef<HTMLInputElement>(null);

  const check = checkEntry(note, typed.by, typed.value);
  const quantity = typed.by === 'quantity' ? typed.value : check.state === 'ready' ? check.quantity : 0;
  const amount = typed.by === 'amount' ? typed.value : check.state === 'ready' ? check.amount : 0;
  const uneven = check.state === 'uneven';

  useEffect(() => {
    quantityField.current?.focus();
  }, []);
  // The message makes the panel taller, which can put it under the footer.
  useEffect(() => {
    panel.current?.scrollIntoView({ block: 'nearest' });
  }, [uneven]);

  const add = () => {
    if (check.state !== 'ready') return;
    onAdd(note, check.quantity);
    setAdded(`Added ${number(check.quantity)} × ${rupees(note)} = ${rupees(check.amount)}.`);
    setTyped({ by: 'quantity', value: 0 });
    quantityField.current?.focus();
  };
  const addOnEnter = (event: KeyboardEvent) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    add();
  };
  const pickByArrow = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = (DENOMINATIONS.indexOf(note) + step + DENOMINATIONS.length) % DENOMINATIONS.length;
    setNote(DENOMINATIONS[next]!);
    (event.currentTarget.children[next] as HTMLElement).focus();
  };

  return (
    <section
      ref={panel}
      aria-label="Add cash entry"
      className="grid gap-3 rounded-panel border border-focus/60 bg-surface p-4 shadow-md"
    >
      <div className="flex items-start gap-3">
        <div
          role="radiogroup"
          aria-label="Denomination"
          onKeyDown={pickByArrow}
          className="grid flex-1 grid-cols-4 gap-1.5 sm:grid-cols-7"
        >
          {DENOMINATIONS.map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={value === note}
              tabIndex={value === note ? 0 : -1}
              onClick={() => {
                setNote(value);
                (typed.by === 'quantity' ? quantityField : amountField).current?.focus();
              }}
              className={cn(
                'grid h-11 place-items-center rounded-control border-2 p-[3px] transition',
                value === note ? 'border-focus' : 'border-transparent hover:border-line-strong',
              )}
            >
              <NoteChip note={value} className="h-full w-full text-body-sm" />
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close entry"
          className="grid h-11 w-9 shrink-0 place-items-center rounded-md text-ink-muted hover:bg-surface-sunken hover:text-ink"
        >
          <X aria-hidden className="h-4 w-4" />
        </button>
      </div>

      <div className="grid grid-cols-[minmax(0,.8fr)_auto_minmax(0,1.2fr)] items-end gap-2 sm:grid-cols-[minmax(0,.8fr)_auto_minmax(0,1.2fr)_auto]">
        <div className="grid gap-1.5">
          <label htmlFor="cash-entry-quantity" className="text-sm font-medium">
            Quantity
          </label>
          <Input
            id="cash-entry-quantity"
            ref={quantityField}
            inputMode="numeric"
            autoComplete="off"
            placeholder="0"
            value={quantity || ''}
            onChange={(event) => setTyped({ by: 'quantity', value: digitsOf(event.target.value, 5) })}
            onKeyDown={addOnEnter}
            className="text-[1.0625rem] font-bold tabular"
          />
        </div>
        <span aria-hidden className="pb-2.5 text-ink-muted">
          =
        </span>
        <div className="grid gap-1.5">
          <label htmlFor="cash-entry-amount" className="text-sm font-medium">
            Amount
          </label>
          <div className="relative">
            <span aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-body text-ink-muted">
              Rs
            </span>
            <Input
              id="cash-entry-amount"
              ref={amountField}
              inputMode="numeric"
              autoComplete="off"
              placeholder="0"
              aria-describedby="cash-entry-message"
              aria-invalid={uneven || undefined}
              value={amount ? number(amount) : ''}
              onChange={(event) => setTyped({ by: 'amount', value: digitsOf(event.target.value) })}
              onKeyDown={addOnEnter}
              className="pl-9 text-[1.0625rem] font-bold tabular"
            />
          </div>
        </div>
        <Button disabled={check.state !== 'ready'} onClick={add} className="max-sm:col-span-3">
          <Plus aria-hidden className="h-4 w-4" />
          Add entry
        </Button>
      </div>

      <div id="cash-entry-message" role="status">
        {check.state === 'uneven' ? (
          <div className="flex flex-wrap items-center gap-2 rounded-md bg-warning-surface px-3 py-2 text-body-sm text-warning">
            <TriangleAlert aria-hidden className="h-4 w-4 shrink-0" />
            <p className="mr-auto font-medium">
              {`${rupees(check.amount)} can't be made from ${rupees(note)} notes.`}
            </p>
            {check.options.map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => {
                  setTyped({ by: 'amount', value: option });
                  amountField.current?.focus();
                }}
                className="h-9 rounded-control border border-warning-line bg-surface px-3 font-semibold tabular text-ink hover:bg-surface-sunken"
              >
                {`Use ${rupees(option)}`}
              </button>
            ))}
          </div>
        ) : (
          <p className={cn('text-body-sm tabular', added && check.state === 'empty' ? 'font-medium text-success' : 'text-ink-muted')}>
            {check.state === 'ready'
              ? `${number(check.quantity)} × ${rupees(note)} = ${rupees(check.amount)}`
              : (added ?? 'Type the quantity or the amount. The other fills in by itself.')}
          </p>
        )}
      </div>
    </section>
  );
}
