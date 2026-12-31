import { flushSync } from 'react-dom';
import type { KeyboardEvent } from 'react';
import { Minus, Plus } from 'lucide-react';
import { cn } from '@/lib/cn';
import { MAX_QUANTITY, digitsOf, number, rupees } from './cash-count';
import type { Denomination } from './cash-count';
import { NoteChip } from './note-chip';

const STEP = 'grid h-11 place-items-center text-ink-muted transition hover:bg-line-subtle hover:text-ink';

/** One note: how many there are, by typing or by the buttons, and what they come to. */
export function NoteCard({
  note,
  quantity,
  onChange,
  onMove,
}: {
  note: Denomination;
  quantity: number;
  onChange: (quantity: number) => void;
  /** Enter and the arrows go from note to note: 1 for the next, -1 for the one before. */
  onMove: (step: 1 | -1) => void;
}) {
  const total = note * quantity;

  const handleKey = (event: KeyboardEvent<HTMLInputElement>) => {
    const field = event.currentTarget;
    const step = (by: 1 | -1) => {
      flushSync(() => onChange(quantity + by));
      // Selected again, so the next figure typed replaces this one.
      field.select();
    };
    if (event.key === 'Enter' || event.key === 'ArrowDown') onMove(1);
    else if (event.key === 'ArrowUp') onMove(-1);
    else if (event.key === '+' || event.key === '=') step(1);
    else if (event.key === '-') step(-1);
    else return;
    event.preventDefault();
  };

  return (
    <div className="flex items-center gap-2.5 rounded-xl border border-line bg-surface p-2.5 shadow-xs transition focus-within:border-focus">
      <NoteChip note={note} />
      <div className="grid shrink-0 grid-cols-[2.75rem_3.5rem_2.75rem] overflow-hidden rounded-control border border-input bg-surface-sunken">
        <button
          type="button"
          tabIndex={-1}
          aria-label={`One less Rs ${number(note)} note`}
          disabled={quantity === 0}
          onClick={() => onChange(quantity - 1)}
          className={cn(STEP, 'disabled:opacity-40')}
        >
          <Minus aria-hidden className="h-4 w-4" />
        </button>
        <input
          data-note={note}
          inputMode="numeric"
          autoComplete="off"
          placeholder="0"
          aria-label={`Number of Rs ${number(note)} notes`}
          value={quantity || ''}
          onChange={(event) => onChange(digitsOf(event.target.value, 5))}
          onFocus={(event) => event.target.select()}
          onKeyDown={handleKey}
          className="focus-inset h-11 w-full border-x border-line bg-surface text-center text-[1.0625rem] font-bold tabular text-ink placeholder:font-medium placeholder:text-ink-subtle"
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label={`One more Rs ${number(note)} note`}
          disabled={quantity >= MAX_QUANTITY}
          onClick={() => onChange(quantity + 1)}
          className={cn(STEP, 'disabled:opacity-40')}
        >
          <Plus aria-hidden className="h-4 w-4" />
        </button>
      </div>
      <div className="min-w-0 flex-1 text-right">
        <p className={cn('truncate text-[0.9375rem] font-bold tabular', quantity === 0 && 'text-ink-subtle')}>
          {/* Past a million the card is too narrow for the "Rs" as well. */}
          {total >= 1_000_000 ? number(total) : rupees(total)}
        </p>
        <button
          type="button"
          tabIndex={-1}
          aria-label={`Clear Rs ${number(note)}`}
          onClick={() => onChange(0)}
          className={cn(
            '-mb-1 -mr-1 rounded px-1 py-1 text-caption text-ink-muted underline-offset-2 hover:text-danger hover:underline',
            quantity === 0 && 'invisible',
          )}
        >
          Clear
        </button>
      </div>
    </div>
  );
}
