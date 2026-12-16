import { useId, useRef, useState } from 'react';
import type { DateRange } from 'react-day-picker';
import { CalendarDays, X } from 'lucide-react';
import { Calendar } from './calendar';
import { DateTextField } from './date-picker';
import { PickerPopover } from './picker-popover';
import { useMediaQuery } from '@/lib/use-media-query';
import { fromIsoDate, rangePresets, toIsoDate } from '@/lib/date-ranges';
import { cn } from '@/lib/cn';

/**
 * A from/to date range: two typed fields plus a calendar for picking.
 *
 * Both halves are deliberate. The typed pair is what a counter uses — a date goes
 * straight in from the keyboard, an impossible one is refused, and the range is
 * addressable by name (`From`, `To`) rather than only by pointing. The calendar is
 * for the far more common case of choosing a range by eye, where counting
 * backwards to work out last month's closing date is busywork: it has the named
 * periods a shop asks for (this month, last month, …) and two months side by side.
 *
 * The two fields carry no calendar button of their own — one calendar serves both
 * ends of the range, opened from the single button beside them.
 */

export interface DateRangeFieldProps {
  from: string;
  to: string;
  onChange: (next: { from: string; to: string }) => void;
  /** Accessible name of the start input. Also the visible label when `showLabels` is set. */
  fromLabel?: string;
  toLabel?: string;
  /** Renders the labels above the inputs, for a toolbar that labels its controls visibly. */
  showLabels?: boolean;
  className?: string;
}

export function DateRangeField({
  from,
  to,
  onChange,
  fromLabel = 'From',
  toLabel = 'To',
  showLabels = false,
  className,
}: DateRangeFieldProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wide = useMediaQuery('(min-width: 640px)');
  const fromId = useId();
  const toId = useId();

  const selected: DateRange | undefined = from || to ? { from: fromIsoDate(from), to: fromIsoDate(to) } : undefined;
  const hasRange = Boolean(from || to);
  const today = new Date();

  const apply = (range: DateRange | undefined) => {
    onChange({ from: toIsoDate(range?.from), to: toIsoDate(range?.to) });
  };

  // Escape goes back to the button that opened the calendar; a press elsewhere
  // leaves focus where the user actually pressed.
  const close = (reason: 'escape' | 'outside' | 'picked' = 'picked') => {
    setOpen(false);
    if (reason !== 'outside') triggerRef.current?.focus();
  };

  // `min`/`max` are not set from the opposite end of the range: they would stop
  // a user widening a range by editing the earlier field first, which is the
  // natural order to type one in.
  return (
    <div ref={rootRef} className={cn('relative flex flex-wrap items-end gap-2', className)}>
      <div className="grid grid-cols-1 gap-1">
        {showLabels && (
          <label htmlFor={fromId} className="text-caption font-medium text-ink-muted">
            {fromLabel}
          </label>
        )}
        <DateTextField
          id={fromId}
          aria-label={showLabels ? undefined : fromLabel}
          value={from}
          onChange={(next) => onChange({ from: next, to })}
          className="h-10 w-32 text-body-sm sm:h-9"
        />
      </div>
      <div className="grid grid-cols-1 gap-1">
        {showLabels && (
          <label htmlFor={toId} className="text-caption font-medium text-ink-muted">
            {toLabel}
          </label>
        )}
        <DateTextField
          id={toId}
          aria-label={showLabels ? undefined : toLabel}
          value={to}
          onChange={(next) => onChange({ from, to: next })}
          className="h-10 w-32 text-body-sm sm:h-9"
        />
      </div>

      <button
        ref={triggerRef}
        type="button"
        aria-label="Choose a date range"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((current) => !current)}
        className={cn(
          'grid h-10 w-10 shrink-0 place-items-center rounded-md border border-line bg-surface text-ink-muted sm:h-9 sm:w-9',
          'transition-colors hover:bg-surface-sunken hover:text-ink',
          open && 'border-focus text-ink',
        )}
      >
        <CalendarDays aria-hidden className="h-4 w-4" />
      </button>

      {hasRange && (
        <button
          type="button"
          aria-label="Clear the date range"
          onClick={() => onChange({ from: '', to: '' })}
          className={cn(
            'grid h-10 w-10 shrink-0 place-items-center rounded-md border border-line bg-surface text-ink-muted sm:h-9 sm:w-9',
            'transition-colors hover:bg-surface-sunken hover:text-ink',
          )}
        >
          <X aria-hidden className="h-4 w-4" />
        </button>
      )}

      {open && (
        <PickerPopover anchorRef={rootRef} label="Date range" onClose={close} className="overflow-hidden">
          <div className="flex max-h-[80dvh] flex-col overflow-y-auto sm:max-h-none sm:flex-row sm:overflow-visible">
            <ul className="flex shrink-0 flex-wrap gap-1 border-line p-2 sm:w-40 sm:flex-col sm:border-r">
              {rangePresets(today).map((preset) => (
                <li key={preset.label}>
                  <button
                    type="button"
                    onClick={() => {
                      apply({ from: preset.from, to: preset.to });
                      close('picked');
                    }}
                    className="w-full rounded-md px-3 py-1.5 text-left text-body-sm text-ink transition-colors hover:bg-surface-sunken"
                  >
                    {preset.label}
                  </button>
                </li>
              ))}
            </ul>

            {/* Two months where there is room: a range that crosses a month
                boundary is the common case, and one month forces a navigation
                step mid-selection. The count is a render decision, not a style,
                so it cannot be expressed in CSS. */}
            <Calendar
              mode="range"
              numberOfMonths={wide ? 2 : 1}
              defaultMonth={selected?.from ?? today}
              selected={selected}
              onSelect={apply}
              weekStartsOn={1}
              autoFocus
            />
          </div>
        </PickerPopover>
      )}
    </div>
  );
}
