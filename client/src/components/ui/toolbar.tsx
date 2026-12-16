import { forwardRef, useId } from 'react';
import type { ReactNode, SelectHTMLAttributes } from 'react';
import { Search } from 'lucide-react';
import { cn } from '@/lib/cn';
import { DatePicker } from './date-picker';
import type { DatePickerProps } from './date-picker';
import { Input, Select } from './field';

/**
 * Toolbar controls for list and report screens.
 *
 * Eighteen filter dropdowns across the app were each hand-typed as
 * `<Select className="h-9 w-auto text-sm">` with a hand-written `aria-label`.
 * Sizing now lives in one place, and `label` is a required prop rather than an
 * optional attribute — an unlabelled filter is invisible to a screen reader,
 * and making it required means it cannot be forgotten.
 *
 * Two labelling styles are supported because the app legitimately uses both:
 * list screens hide the label (the control's own options make it obvious in
 * context), while the reports screen shows it above the control.
 */

export interface FilterSelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'aria-label'> {
  /** The accessible name. Required — a filter with no name is unusable. */
  label: string;
  width?: 'auto' | 'sm' | 'md';
}

const WIDTHS = { auto: 'w-auto', sm: 'w-36', md: 'w-48' } as const;

export const FilterSelect = forwardRef<HTMLSelectElement, FilterSelectProps>(function FilterSelect(
  { label, width = 'auto', className, ...props },
  ref,
) {
  return (
    <Select
      ref={ref}
      aria-label={label}
      // `h-10` below `sm` keeps the touch target at 40px on a phone, where these
      // are tapped; 36px is under the usual 44px guidance and these controls sit
      // close together.
      className={cn('h-10 text-body-sm sm:h-9', WIDTHS[width], className)}
      {...props}
    />
  );
});

export interface FilterDateProps extends Omit<DatePickerProps, 'aria-label'> {
  label: string;
}

/**
 * A date filter: a typed field with a calendar. It reports a date once it is
 * finished (Enter, or leaving the field), and can be cleared from the calendar, as
 * a filter is narrowing something that has no date until it is given one.
 */
export const FilterDate = forwardRef<HTMLInputElement, FilterDateProps>(function FilterDate(
  { label, className, wrapperClassName, ...props },
  ref,
) {
  return (
    <DatePicker
      ref={ref}
      aria-label={label}
      clearable
      wrapperClassName={cn('w-40', wrapperClassName)}
      // `h-10` below `sm` keeps the touch target at 40px on a phone.
      className={cn('h-10 text-body-sm sm:h-9', className)}
      {...props}
    />
  );
});

/**
 * A toolbar control with a visible label above it.
 *
 * Uses an explicit `htmlFor`/`id` pair rather than wrapping the control, so the
 * association survives any future markup change. The accessible name is the
 * label text either way.
 */
export function ToolbarField({
  label,
  grow,
  children,
  className,
}: {
  label: string;
  grow?: boolean;
  children: (control: { id: string }) => ReactNode;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={cn('flex flex-col gap-1', grow && 'min-w-52 flex-1', className)}>
      <label htmlFor={id} className="text-caption font-medium text-ink-muted">
        {label}
      </label>
      {children({ id })}
    </div>
  );
}

/** Search box with the magnifier, for a toolbar that labels its controls. */
export function ToolbarSearch({
  label = 'Search',
  value,
  onChange,
  placeholder,
}: {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <ToolbarField label={label} grow>
      {({ id }) => (
        <div className="relative">
          <Search
            aria-hidden
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle"
          />
          <Input
            id={id}
            type="search"
            value={value}
            onChange={(event) => onChange(event.target.value)}
            placeholder={placeholder}
            className="h-10 pl-9 text-body-sm sm:h-9"
          />
        </div>
      )}
    </ToolbarField>
  );
}

/** Right-aligned action cluster at the end of a toolbar. */
export function ToolbarActions({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('flex flex-wrap items-end gap-2 sm:ml-auto', className)}>{children}</div>;
}
