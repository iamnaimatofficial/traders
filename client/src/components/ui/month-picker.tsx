import { forwardRef, useCallback, useRef, useState } from 'react';
import type { InputHTMLAttributes, Ref } from 'react';
import { CalendarDays } from 'lucide-react';
import { MonthPanel } from './calendar-panel';
import { Input } from './field';
import { PickerPopover } from './picker-popover';
import { cn } from '@/lib/cn';

/**
 * A month, for work that is done a month at a time: payroll, month-end reports.
 *
 * There is no day to type, so unlike {@link DatePicker} the field is not typed
 * into: it names the month in words (`October 2026`), and pressing it opens twelve
 * months and a year. The year in the panel opens a block of years, so a month long
 * ago is not a long paging job.
 *
 * The value is the `yyyy-mm` string the payroll screens already pass around.
 */

const monthName = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' });

/** `2026-10` → `October 2026`. Empty for anything that is not a month. */
function describeMonth(value: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(value);
  if (!match) return '';
  const month = Number(match[2]);
  if (month < 1 || month > 12) return '';
  return monthName.format(new Date(Number(match[1]), month - 1, 1));
}

export interface MonthPickerProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'defaultValue' | 'onChange' | 'type' | 'min' | 'max' | 'readOnly'> {
  /** `yyyy-mm`, or empty. */
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  wrapperClassName?: string;
}

function setRef<T>(ref: Ref<T> | undefined, node: T | null) {
  if (typeof ref === 'function') ref(node);
  else if (ref) (ref as { current: T | null }).current = node;
}

export const MonthPicker = forwardRef<HTMLInputElement, MonthPickerProps>(function MonthPicker(
  {
    value,
    onChange,
    min,
    max,
    disabled,
    className,
    wrapperClassName,
    placeholder = 'Choose a month',
    'aria-label': ariaLabel,
    onKeyDown,
    ...props
  },
  ref,
) {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const attachInput = useCallback(
    (node: HTMLInputElement | null) => {
      inputRef.current = node;
      setRef(ref, node);
    },
    [ref],
  );

  const close = useCallback((reason: 'escape' | 'outside' | 'picked' = 'picked') => {
    setOpen(false);
    if (reason !== 'outside') inputRef.current?.focus();
  }, []);

  return (
    <div ref={wrapperRef} className={cn('relative', wrapperClassName)}>
      <Input
        {...props}
        ref={attachInput}
        type="text"
        readOnly
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        placeholder={placeholder}
        value={describeMonth(value)}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (event.defaultPrevented) return;
          if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown') {
            event.preventDefault();
            setOpen(true);
          }
        }}
        className={cn('cursor-pointer pr-10', className)}
      />
      <button
        type="button"
        aria-label={ariaLabel ? `Open calendar, ${ariaLabel}` : 'Open calendar'}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        className={cn(
          'absolute right-1 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-md text-ink-muted transition-colors',
          'hover:bg-surface-sunken hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          'disabled:pointer-events-none disabled:opacity-50',
          open && 'bg-surface-sunken text-ink',
        )}
      >
        <CalendarDays aria-hidden className="h-4 w-4" />
      </button>

      {open && (
        <PickerPopover anchorRef={wrapperRef} label="Choose a month" onClose={close}>
          <MonthPanel
            value={value}
            min={min}
            max={max}
            onPick={(month) => {
              onChange(month);
              close('picked');
            }}
          />
        </PickerPopover>
      )}
    </div>
  );
});
