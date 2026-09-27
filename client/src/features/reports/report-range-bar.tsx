import { useMemo } from 'react';
import { RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DateRangeField } from '@/components/ui/date-range-field';
import { rangePresets, toIsoDate } from '@/lib/date-ranges';
import { cn } from '@/lib/cn';

/**
 * The period every report on the screen is read over.
 *
 * Two ways of saying the same thing, because two different people ask for a
 * period two different ways: a row of the ranges a shop asks for by name, and
 * the from/to pair for everything else. The chips are not a shortcut layer over
 * a different model — each one simply fills in the same two dates, so a chip and
 * a hand-typed range are indistinguishable to everything downstream.
 *
 * The chip labels come from the date picker's own preset list, so "This month"
 * cannot come to mean one thing here and another inside the calendar.
 */

/** The five a counter reaches for. The rest stay in the calendar's own list. */
const CHIP_LABELS = ['Today', 'Yesterday', 'This week', 'This month', 'Last month'];

export interface ReportRangeBarProps {
  from: string;
  to: string;
  onChange: (next: { from: string; to: string }) => void;
  /** Shown at the end of the row — the server's own words for the period in force. */
  rangeLabel?: string;
  className?: string;
}

export function ReportRangeBar({ from, to, onChange, rangeLabel, className }: ReportRangeBarProps) {
  // Keyed on the day rather than the instant, so the chips are rebuilt when the
  // date rolls over and not once per render.
  const todayIso = toIsoDate(new Date());
  const chips = useMemo(() => {
    const [year, month, day] = todayIso.split('-').map(Number);
    return rangePresets(new Date(year!, month! - 1, day!))
      .filter((preset) => CHIP_LABELS.includes(preset.label))
      .map((preset) => ({ label: preset.label, from: toIsoDate(preset.from), to: toIsoDate(preset.to) }));
  }, [todayIso]);

  const isActive = (chip: { from: string; to: string }) => chip.from === from && chip.to === to;
  const hasRange = Boolean(from || to);

  return (
    <div className={cn('flex flex-wrap items-end gap-x-3 gap-y-2', className)}>
      {/* A group rather than a list of buttons: it is one control with several
          settings, and `aria-pressed` says which setting is in force. */}
      <div role="group" aria-label="Quick date ranges" className="flex flex-wrap gap-1">
        {chips.map((chip) => {
          const active = isActive(chip);
          return (
            <button
              key={chip.label}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(active ? { from: '', to: '' } : { from: chip.from, to: chip.to })}
              className={cn(
                'rounded-full border px-3 py-1.5 text-caption font-medium transition-colors',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
                active
                  ? 'border-transparent bg-brand text-brand-ink'
                  : 'border-line bg-surface text-ink-muted hover:bg-surface-sunken hover:text-ink',
              )}
            >
              {chip.label}
            </button>
          );
        })}
      </div>

      <DateRangeField from={from} to={to} onChange={onChange} />

      {hasRange && (
        <Button size="sm" variant="ghost" onClick={() => onChange({ from: '', to: '' })}>
          <RotateCcw aria-hidden className="h-4 w-4" />
          All time
        </Button>
      )}

      {rangeLabel && (
        // `status`, not a plain paragraph: the period changes under the user's
        // hands and the figures change with it, so the words for it are worth
        // announcing.
        <p role="status" className="ml-auto self-center text-caption text-ink-muted">
          Showing <span className="font-medium text-ink">{rangeLabel}</span>
        </p>
      )}
    </div>
  );
}
