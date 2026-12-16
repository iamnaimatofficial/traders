import { forwardRef, useCallback, useRef, useState } from 'react';
import type { InputHTMLAttributes, Ref } from 'react';
import { CalendarDays } from 'lucide-react';
import { DayPanel } from './calendar-panel';
import { Input } from './field';
import { PickerPopover } from './picker-popover';
import { formatDateInput, isWithin, parseDateInput } from '@/lib/date-input';
import { cn } from '@/lib/cn';

/**
 * The date box, in two parts that are used apart and together.
 *
 * - **`DateTextField`** is the typed half: a text field that shows the date day
 *   first (`15-12-2026`) and reads back what was typed, leniently. It reports a
 *   date once it is *finished* — on Enter or when the field is left — rather than
 *   on every key, so a list behind it does not refetch for `1`, `15`, `15-1`. What
 *   is not a real day, or lies outside `min`/`max`, is not taken: the field goes
 *   back to the date it had, because a wrong date saved quietly is worse than one
 *   more look at the screen.
 * - **`DatePicker`** adds the calendar: a button beside the field that opens a
 *   month of days with jumps to any month or year.
 *
 * Replaces the browser's own `<input type="date">`, whose picker differs on every
 * browser and cannot be styled, and whose three-part field is hard to correct.
 * The value is still the `yyyy-mm-dd` string the rest of the app passes around.
 */

type NativeInput = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'value' | 'defaultValue' | 'onChange' | 'type' | 'min' | 'max'
>;

export interface DateTextFieldProps extends NativeInput {
  /** `yyyy-mm-dd`, or empty. */
  value: string;
  onChange: (value: string) => void;
  /** `yyyy-mm-dd`. A typed date before it is not taken. */
  min?: string;
  max?: string;
  /** The down arrow asks for the calendar, as in a native picker. */
  onArrowDown?: () => void;
}

export const DateTextField = forwardRef<HTMLInputElement, DateTextFieldProps>(function DateTextField(
  { value, onChange, min, max, onArrowDown, onBlur, onKeyDown, placeholder = 'dd-mm-yyyy', ...props },
  ref,
) {
  // What is being typed, or null while the field simply shows the value.
  const [draft, setDraft] = useState<string | null>(null);
  // True between a click that focused the field and its mouse-up. A browser puts the
  // caret down on mouse-up, which would undo the select-all done on focus.
  const justFocused = useRef(false);

  const commit = useCallback(() => {
    if (draft === null) return;
    setDraft(null);

    const text = draft.trim();
    if (text === '') {
      if (value !== '') onChange('');
      return;
    }
    const parsed = parseDateInput(text);
    if (parsed && isWithin(parsed, min, max) && parsed !== value) onChange(parsed);
    // Otherwise the draft is dropped and the field shows the value it had.
  }, [draft, value, min, max, onChange]);

  return (
    <Input
      {...props}
      ref={ref}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      spellCheck={false}
      placeholder={placeholder}
      value={draft ?? formatDateInput(value)}
      onChange={(event) => setDraft(event.target.value)}
      // Entering the field selects the date, so typing replaces it as it does in a
      // native date box instead of being added on the end of it.
      onFocus={(event) => {
        justFocused.current = true;
        event.currentTarget.select();
        props.onFocus?.(event);
      }}
      onMouseUp={(event) => {
        if (justFocused.current) event.preventDefault();
        justFocused.current = false;
        props.onMouseUp?.(event);
      }}
      onBlur={(event) => {
        commit();
        onBlur?.(event);
      }}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (event.defaultPrevented) return;
        if (event.key === 'Enter') commit();
        if (event.key === 'ArrowDown' && onArrowDown) {
          event.preventDefault();
          commit();
          onArrowDown();
        }
      }}
    />
  );
});

export interface DatePickerProps extends DateTextFieldProps {
  /** Offers Clear in the calendar, for a date that may be taken away. */
  clearable?: boolean;
  /** Classes for the box around the field and its calendar button. */
  wrapperClassName?: string;
}

function setRef<T>(ref: Ref<T> | undefined, node: T | null) {
  if (typeof ref === 'function') ref(node);
  else if (ref) (ref as { current: T | null }).current = node;
}

export const DatePicker = forwardRef<HTMLInputElement, DatePickerProps>(function DatePicker(
  { value, onChange, min, max, clearable, disabled, className, wrapperClassName, 'aria-label': ariaLabel, ...props },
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

  // Focus returns to the field after a pick or Escape, so the keyboard carries on
  // from where it was. A press elsewhere leaves focus with whatever was pressed.
  const close = useCallback((reason: 'escape' | 'outside' | 'picked' = 'picked') => {
    setOpen(false);
    if (reason !== 'outside') inputRef.current?.focus();
  }, []);

  const pick = (iso: string) => {
    onChange(iso);
    close('picked');
  };

  return (
    <div ref={wrapperRef} className={cn('relative', wrapperClassName)}>
      <DateTextField
        {...props}
        ref={attachInput}
        aria-label={ariaLabel}
        value={value}
        onChange={onChange}
        min={min}
        max={max}
        disabled={disabled}
        onArrowDown={() => setOpen(true)}
        className={cn('pr-10', className)}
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
        <PickerPopover anchorRef={wrapperRef} label="Choose a date" onClose={close}>
          <DayPanel
            value={value}
            min={min}
            max={max}
            onPick={pick}
            onClear={clearable ? () => pick('') : undefined}
          />
        </PickerPopover>
      )}
    </div>
  );
});
