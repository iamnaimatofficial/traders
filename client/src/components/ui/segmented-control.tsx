import { cn } from '@/lib/cn';

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
}

/**
 * One choice out of a few, as a row of joined buttons: All, Active, Inactive, or
 * 7, 30, 90 days.
 *
 * Each button says whether it is the current choice through `aria-pressed`, in a
 * group named by `label`, so a screen reader hears "Filter by status, group" and
 * then "Active, toggle button, not pressed". The chosen segment is raised out of
 * a sunken track, the same depth language as the inputs beside it.
 */
export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
  size = 'sm',
  className,
}: {
  label: string;
  value: T;
  options: SegmentOption<T>[];
  onChange: (value: T) => void;
  size?: 'sm' | 'md';
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn('inline-flex shrink-0 gap-0.5 rounded-control border border-line bg-surface-sunken p-0.5 shadow-sunken', className)}
    >
      {options.map((option) => {
        const chosen = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={chosen}
            onClick={() => onChange(option.value)}
            className={cn(
              'whitespace-nowrap rounded-[0.5rem] font-semibold transition-colors',
              size === 'sm' ? 'px-3 py-1 text-caption' : 'px-3.5 py-1.5 text-body-sm',
              chosen ? 'bg-surface text-ink shadow-xs ring-1 ring-inset ring-line' : 'text-ink-muted hover:text-ink',
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
