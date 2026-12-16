import { DayPicker } from 'react-day-picker';
import type { DayPickerProps } from 'react-day-picker';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/cn';

/**
 * The calendar surface, `react-day-picker` dressed in the app's tokens.
 *
 * The library is used for the parts that are genuinely hard to get right —
 * month arithmetic, range selection with a hovered preview, and the roving
 * `grid`/`gridcell` keyboard model with arrow keys, Home/End and PageUp/PageDown
 * — while every colour, radius and border here comes from the same token set as
 * the rest of the app, so it does not read as a bolted-on widget.
 *
 * Styling goes through `classNames` rather than the library's stylesheet: the
 * stylesheet would need its own colour definitions, which is exactly the
 * off-system drift the redesign removed elsewhere.
 */
export function Calendar({ className, classNames, showOutsideDays = true, ...props }: DayPickerProps) {
  return (
    <DayPicker
      showOutsideDays={showOutsideDays}
      // `relative`: the month arrows are placed against this box, not against whatever
      // positioned ancestor is nearest — in a popover with a preset list beside the
      // calendar, that put the previous-month arrow on top of the presets.
      className={cn('relative p-3', className)}
      classNames={{
        months: 'flex flex-col gap-4 sm:flex-row',
        month: 'grid gap-3',
        month_caption: 'flex h-8 items-center justify-center',
        caption_label: 'text-body-sm font-semibold text-ink',
        nav: 'flex items-center gap-1',
        // The two arrows are absolutely placed against the caption row so a
        // two-month view keeps one pair of arrows rather than one per month.
        button_previous: cn(
          'absolute left-3 top-3 z-10 grid h-8 w-8 place-items-center rounded-md border border-line',
          'text-ink-muted transition-colors hover:bg-surface-sunken hover:text-ink',
          'disabled:pointer-events-none disabled:opacity-40',
        ),
        button_next: cn(
          'absolute right-3 top-3 z-10 grid h-8 w-8 place-items-center rounded-md border border-line',
          'text-ink-muted transition-colors hover:bg-surface-sunken hover:text-ink',
          'disabled:pointer-events-none disabled:opacity-40',
        ),
        month_grid: 'w-full border-collapse',
        weekdays: 'flex',
        weekday: 'w-9 text-caption font-medium text-ink-subtle',
        week: 'mt-1 flex w-full',
        day: 'p-0',
        day_button: cn(
          'grid h-9 w-9 place-items-center rounded-md text-body-sm tabular text-ink',
          'transition-colors hover:bg-surface-sunken',
          'disabled:pointer-events-none disabled:text-ink-subtle disabled:hover:bg-transparent',
        ),
        // The middle of a range is a flat tint so the two ends stay legible as
        // the selection's boundaries.
        range_middle: 'bg-brand-surface [&>button]:rounded-none [&>button]:hover:bg-brand-surface',
        range_start: '[&>button]:rounded-r-none',
        range_end: '[&>button]:rounded-l-none',
        selected: '[&>button]:bg-brand [&>button]:text-brand-ink [&>button]:hover:bg-brand-hover',
        today: '[&>button]:font-semibold [&>button]:underline [&>button]:decoration-2 [&>button]:underline-offset-4',
        outside: '[&>button]:text-ink-subtle',
        disabled: '[&>button]:text-ink-subtle',
        hidden: 'invisible',
        ...classNames,
      }}
      components={{
        Chevron: ({ orientation }) =>
          orientation === 'left' ? (
            <ChevronLeft aria-hidden className="h-4 w-4" />
          ) : (
            <ChevronRight aria-hidden className="h-4 w-4" />
          ),
      }}
      {...props}
    />
  );
}
