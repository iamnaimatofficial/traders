import { cn } from '@/lib/cn';
import { NOTE_COLOURS, number } from './cash-count';
import type { Denomination } from './cash-count';

/** A note, drawn as a small coloured tile with its value. */
export function NoteChip({ note, className }: { note: Denomination; className?: string }) {
  return (
    <span
      style={{ background: NOTE_COLOURS[note] }}
      className={cn(
        'grid h-9 w-[4.25rem] shrink-0 place-items-center rounded-[6px] text-body font-bold tabular text-white',
        'shadow-[inset_0_0_0_2px_rgb(255_255_255/0.16),inset_0_0_0_3px_rgb(0_0_0/0.10)]',
        className,
      )}
    >
      <span>
        <span className="sr-only">Rs </span>
        {number(note)}
      </span>
    </span>
  );
}
