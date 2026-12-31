import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { DENOMINATIONS, cashOf, digitsOf, notesOf, number, quantityOf, rupees } from './cash-count';
import type { Count, Denomination } from './cash-count';
import { NoteChip } from './note-chip';

/** What has been counted so far, row by row, each quantity open to correction. */
export function Breakdown({
  count,
  onChange,
}: {
  count: Count;
  onChange: (note: Denomination, quantity: number) => void;
}) {
  // The row being typed in stays while its field is empty on the way to a new figure.
  const [editing, setEditing] = useState<Denomination | null>(null);
  const rows = DENOMINATIONS.filter((note) => note === editing || quantityOf(count, note) > 0);

  return (
    <section aria-label="Cash breakdown" className="overflow-hidden rounded-panel border border-line bg-surface shadow-xs">
      <div className="border-b border-line-subtle px-4 py-3">
        <h3 className="text-[0.9375rem] font-bold tracking-tight">Cash breakdown</h3>
      </div>
      {rows.length === 0 ? (
        <p className="px-4 py-8 text-center text-body-sm text-ink-muted">
          No notes counted yet. Type a quantity, or add a cash entry.
        </p>
      ) : (
        <table className="w-full text-body-sm">
          <thead>
            <tr className="text-caption text-ink-muted">
              <th scope="col" className="py-2 pl-4 text-left font-medium">
                Denomination
              </th>
              <th scope="col" className="px-2 py-2 text-right font-medium">
                Quantity
              </th>
              <th scope="col" className="px-2 py-2 text-right font-medium">
                Total
              </th>
              <th scope="col" className="w-11">
                <span className="sr-only">Remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((note) => {
              const parts = count.parts[note] ?? [];
              const quantity = quantityOf(count, note);
              return (
                <tr key={note} className="border-t border-line-subtle">
                  <td className="py-1.5 pl-4">
                    <div className="flex items-center gap-2">
                      <NoteChip note={note} className="h-7 w-[3.25rem] text-body-sm" />
                      <span className="text-caption tabular text-ink-muted">
                        {parts.length > 1 && parts.map(number).join(' + ')}
                      </span>
                    </div>
                  </td>
                  <td className="px-2 py-1.5">
                    <input
                      inputMode="numeric"
                      autoComplete="off"
                      aria-label={`Quantity of Rs ${number(note)}`}
                      value={quantity || ''}
                      onChange={(event) => onChange(note, digitsOf(event.target.value, 5))}
                      onFocus={(event) => {
                        setEditing(note);
                        event.target.select();
                      }}
                      onBlur={() => setEditing(null)}
                      onKeyDown={(event) => {
                        if (event.key !== 'Enter') return;
                        event.preventDefault();
                        event.currentTarget.blur();
                      }}
                      className="ml-auto block h-8 w-16 rounded-md border border-transparent bg-transparent px-2 text-right font-semibold tabular transition hover:border-line hover:bg-surface-sunken focus:border-input focus:bg-surface"
                    />
                  </td>
                  <td className="px-2 py-1.5 text-right font-semibold tabular">{number(note * quantity)}</td>
                  <td className="pr-2">
                    <button
                      type="button"
                      aria-label={`Remove Rs ${number(note)}`}
                      onClick={() => onChange(note, 0)}
                      className="grid h-8 w-8 place-items-center rounded-md text-ink-muted transition hover:bg-danger-surface hover:text-danger"
                    >
                      <Trash2 aria-hidden className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t border-line bg-surface-sunken">
              <th scope="row" className="py-3 pl-4 text-left font-semibold">
                Total cash
              </th>
              <td className="px-2 py-3 pr-4 text-right font-semibold tabular">{number(notesOf(count))}</td>
              <td className="whitespace-nowrap px-2 py-3 text-right text-body font-bold tabular">{rupees(cashOf(count))}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      )}
    </section>
  );
}
