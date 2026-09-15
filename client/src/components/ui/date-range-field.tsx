import { useEffect, useId, useRef, useState } from 'react';
import type { DateRange } from 'react-day-picker';
import { CalendarDays, X } from 'lucide-react';
import { Calendar } from './calendar';
import { Input } from './field';
import { useMediaQuery } from '@/lib/use-media-query';
import { cn } from '@/lib/cn';

/**
 * A from/to date range: two typed inputs plus a calendar for picking.
 *
 * Both halves are deliberate. The typed `<input type="date">` pair is what a
 * counter uses — it takes a keyboard entry straight, refuses a partial date, and
 * raises the numeric keypad on a phone — and it is what makes the range
 * addressable by name (`From`, `To`) rather than only by pointing. The calendar
 * is for the far more common case of choosing a range by eye, where counting
 * backwards to work out last month's closing date is busywork.
 *
 * The browser's own calendar button is hidden (`::-webkit-calendar-picker-indicator`
 * in globals.css) so there is one picker rather than two side by side.
 */

/** `Date` → `yyyy-mm-dd`, read in local time so the day is the one that was clicked. */
function toIso(date: Date | undefined): string {
  if (!date) return '';
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * `yyyy-mm-dd` → local midnight.
 *
 * `new Date('2026-06-01')` parses as UTC midnight, which in any zone behind UTC
 * is the previous day — the calendar would highlight 31 May for a range the user
 * set to 1 June. The parts are passed separately so the date stays local.
 */
function fromIso(value: string): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return undefined;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function startOfMonth(date: Date, monthsAgo = 0) {
  return new Date(date.getFullYear(), date.getMonth() - monthsAgo, 1);
}

function endOfMonth(date: Date, monthsAgo = 0) {
  return new Date(date.getFullYear(), date.getMonth() - monthsAgo + 1, 0);
}

function daysAgo(date: Date, days: number) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - days);
}

/**
 * The ranges a shop actually asks for. "Last 7 days" includes today, so it is
 * six days back rather than seven — a week's trade ending now.
 */
function presets(today: Date): { label: string; from: Date; to: Date }[] {
  return [
    { label: 'Today', from: today, to: today },
    { label: 'Last 7 days', from: daysAgo(today, 6), to: today },
    { label: 'Last 30 days', from: daysAgo(today, 29), to: today },
    { label: 'This month', from: startOfMonth(today), to: today },
    { label: 'Last month', from: startOfMonth(today, 1), to: endOfMonth(today, 1) },
    { label: 'This year', from: new Date(today.getFullYear(), 0, 1), to: today },
  ];
}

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

  const selected: DateRange | undefined = from || to ? { from: fromIso(from), to: fromIso(to) } : undefined;
  const hasRange = Boolean(from || to);

  // Dismiss on an outside pointer press or Escape. Escape returns focus to the
  // trigger; a click elsewhere deliberately does not, so focus follows where the
  // user actually pressed.
  useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      triggerRef.current?.focus();
    };

    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const today = new Date();

  const apply = (range: DateRange | undefined) => {
    onChange({ from: toIso(range?.from), to: toIso(range?.to) });
  };

  // `min`/`max` are not set from the opposite end of the range: they would stop
  // a user widening a range by editing the earlier field first, which is the
  // natural order to type one in.
  const inputs = (
    <>
      <div className="grid grid-cols-1 gap-1">
        {showLabels && (
          <label htmlFor={fromId} className="text-caption font-medium text-ink-muted">
            {fromLabel}
          </label>
        )}
        <Input
          id={fromId}
          type="date"
          aria-label={showLabels ? undefined : fromLabel}
          value={from}
          onChange={(event) => onChange({ from: event.target.value, to })}
          className="date-input h-10 w-40 text-body-sm sm:h-9"
        />
      </div>
      <div className="grid grid-cols-1 gap-1">
        {showLabels && (
          <label htmlFor={toId} className="text-caption font-medium text-ink-muted">
            {toLabel}
          </label>
        )}
        <Input
          id={toId}
          type="date"
          aria-label={showLabels ? undefined : toLabel}
          value={to}
          onChange={(event) => onChange({ from, to: event.target.value })}
          className="date-input h-10 w-40 text-body-sm sm:h-9"
        />
      </div>
    </>
  );

  return (
    <div ref={rootRef} className={cn('relative flex flex-wrap items-end gap-2', className)}>
      {inputs}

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
        <div
          role="dialog"
          aria-label="Date range"
          className="absolute left-0 top-full z-dropdown mt-2 flex flex-col overflow-hidden rounded-lg border border-line bg-surface shadow-lg sm:flex-row"
        >
          <ul className="flex shrink-0 flex-wrap gap-1 border-line p-2 sm:w-40 sm:flex-col sm:border-r">
            {presets(today).map((preset) => (
              <li key={preset.label}>
                <button
                  type="button"
                  onClick={() => {
                    apply({ from: preset.from, to: preset.to });
                    setOpen(false);
                    triggerRef.current?.focus();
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
            autoFocus
          />
        </div>
      )}
    </div>
  );
}
