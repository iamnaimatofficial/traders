import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronsUpDown, Plus, Search, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Input } from './field';

/**
 * A searchable single-select.
 *
 * A native `<select>` is fine for five options and unusable for five hundred:
 * there is no way to search it, and a shopkeeper looking for a customer knows
 * the phone number rather than the position in an alphabetical list. This is the
 * same control with a filter over it, and an optional "add a new one" row so a
 * customer who is not on the list yet does not send the user to another screen
 * and lose the sale they were halfway through entering.
 *
 * Built to the ARIA 1.2 combobox pattern, and to the same keyboard rules as the
 * product picker on the sale screen, because a till is used by someone whose
 * hands do not leave the keyboard: type to filter, ↑ ↓ to move, Enter to take,
 * Esc to close. Focus never leaves the input — the highlighted row is announced
 * through `aria-activedescendant`, which is what makes that possible.
 *
 * What is deliberately *not* here: fetching. The options are passed in. Which
 * ones to load, and how to keep them fresh, is the calling screen's business,
 * and a control that fetched on its own would fetch again on every remount.
 */

export interface ComboboxOption {
  /** Stable identity. Also the value handed back by `onChange`. */
  value: string;
  /** The single line shown when this option is chosen. */
  label: string;
  /** A second line in the list — a phone number, an address, a route. */
  description?: string;
  /**
   * Everything this option can be found by, already lowercased by the caller or
   * not — the match is case-insensitive either way. Falls back to the label and
   * description, so most callers need not supply it.
   */
  keywords?: string;
  /** Right-aligned in the list: a balance, a price, a count. */
  meta?: string;
}

export interface ComboboxProps {
  /** The chosen option's value, or `''` for none. */
  value: string;
  onChange: (value: string) => void;
  options: readonly ComboboxOption[];
  /** Shown when nothing is chosen. */
  placeholder?: string;
  /** Shown while the caller's query is still in flight. */
  loading?: boolean;
  disabled?: boolean;
  /** Wording for the "nothing matched" line; `{term}` is replaced. */
  emptyMessage?: string;
  /** Offers a clear button once something is chosen. */
  allowClear?: boolean;
  /**
   * Adds a pinned row at the end of the list. It is part of the keyboard
   * sequence like any other row, and receives whatever has been typed so the
   * dialog it opens can be prefilled with it.
   */
  quickAdd?: {
    label: string;
    onSelect: (term: string) => void;
  };
  /** From `Field`'s render prop. */
  id?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
  required?: boolean;
  className?: string;
}

/** The synthetic row index used for "add a new one". */
const QUICK_ADD = -1;

function matches(option: ComboboxOption, needle: string): boolean {
  if (!needle) return true;
  const haystack = `${option.label} ${option.description ?? ''} ${option.keywords ?? ''}`.toLowerCase();
  // Every whitespace-separated word must appear somewhere, so "ali 0300" finds
  // Ali Traders by name and phone together — which is how a person searches
  // when they half-remember both.
  return needle.split(/\s+/).every((word) => haystack.includes(word));
}

export function Combobox({
  value,
  onChange,
  options,
  placeholder = 'Search…',
  loading = false,
  disabled = false,
  emptyMessage = 'Nothing matches “{term}”.',
  allowClear = false,
  quickAdd,
  id,
  'aria-describedby': describedBy,
  'aria-invalid': invalid,
  required,
  className,
}: ComboboxProps) {
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState('');
  const [highlight, setHighlight] = useState(0);

  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const generatedId = useId();
  const listId = `${generatedId}-list`;

  const selected = useMemo(() => options.find((option) => option.value === value) ?? null, [options, value]);

  const results = useMemo(() => {
    const needle = term.trim().toLowerCase();
    return options.filter((option) => matches(option, needle));
  }, [options, term]);

  // Closing on an outside press rather than on blur: blur fires before the
  // click that caused it is dispatched, so a mouse-down on a row would close
  // the list and the click would land on whatever moved into its place.
  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  const activeId =
    highlight === QUICK_ADD
      ? `${listId}-quick-add`
      : results[highlight]
        ? `${listId}-${results[highlight].value}`
        : undefined;

  const openList = () => {
    if (disabled) return;
    setOpen(true);
    setTerm('');
    setHighlight(0);
  };

  const close = () => {
    setOpen(false);
    setTerm('');
  };

  const take = (option: ComboboxOption) => {
    onChange(option.value);
    close();
    inputRef.current?.focus();
  };

  const runQuickAdd = () => {
    close();
    quickAdd?.onSelect(term.trim());
  };

  /** The rows the arrow keys walk, quick-add last. */
  const sequence = quickAdd ? [...results.map((_, index) => index), QUICK_ADD] : results.map((_, index) => index);

  const move = (delta: number) => {
    if (sequence.length === 0) return;
    const current = sequence.indexOf(highlight);
    // An unknown highlight (the list just changed underneath it) steps in from
    // the end the user is travelling towards rather than jumping to the middle.
    const next = current === -1 ? (delta > 0 ? 0 : sequence.length - 1) : current + delta;
    const clamped = Math.max(0, Math.min(next, sequence.length - 1));
    setHighlight(sequence[clamped] as number);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        if (!open) openList();
        else move(1);
        break;
      case 'ArrowUp':
        event.preventDefault();
        if (open) move(-1);
        break;
      case 'Home':
        if (open) {
          event.preventDefault();
          setHighlight(sequence[0] ?? 0);
        }
        break;
      case 'End':
        if (open) {
          event.preventDefault();
          setHighlight((sequence[sequence.length - 1] as number | undefined) ?? 0);
        }
        break;
      case 'Enter': {
        if (!open) break;
        event.preventDefault();
        if (highlight === QUICK_ADD) runQuickAdd();
        else {
          const option = results[highlight];
          if (option) take(option);
        }
        break;
      }
      case 'Escape':
        if (open) {
          // Stopped here so Esc closes the list rather than the dialog the
          // combobox is sitting in — which would throw away a half-typed form.
          event.preventDefault();
          event.stopPropagation();
          close();
        }
        break;
      case 'Tab':
        if (open) close();
        break;
      default:
        break;
    }
  };

  return (
    <div ref={rootRef} className={cn('relative', className)}>
      <div className="relative">
        <Search
          aria-hidden
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          ref={inputRef}
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={open ? activeId : undefined}
          aria-autocomplete="list"
          aria-describedby={describedBy}
          aria-invalid={invalid}
          required={required}
          autoComplete="off"
          disabled={disabled}
          className={cn('pl-9', allowClear && selected ? 'pr-16' : 'pr-9')}
          // Closed, the input is a label for what is chosen. Open, it is a
          // search box whose placeholder reminds you what you are replacing —
          // so choosing again never means deleting the old value first.
          value={open ? term : (selected?.label ?? '')}
          placeholder={open ? (selected?.label ?? placeholder) : placeholder}
          onChange={(event) => {
            setTerm(event.target.value);
            setHighlight(0);
            if (!open) setOpen(true);
          }}
          onFocus={openList}
          onClick={openList}
          onKeyDown={onKeyDown}
        />

        <div className="absolute right-1 top-1/2 flex -translate-y-1/2 items-center">
          {allowClear && selected && !disabled && (
            <button
              type="button"
              // Not in the tab order: the input already clears with a keystroke,
              // and a second stop between every pair of fields is a tax on the
              // people who never use the mouse.
              tabIndex={-1}
              aria-label="Clear selection"
              className="grid grid-cols-1 h-7 w-7 place-items-center rounded text-muted-foreground hover:text-foreground"
              onClick={() => {
                onChange('');
                close();
                inputRef.current?.focus();
              }}
            >
              <X aria-hidden className="h-4 w-4" />
            </button>
          )}
          <ChevronsUpDown aria-hidden className="mr-2 h-4 w-4 shrink-0 text-muted-foreground" />
        </div>
      </div>

      {/* Always rendered so assistive technology can find what `aria-controls`
          points at; emptied when closed so nothing is announced or clickable. */}
      <ul
        id={listId}
        role="listbox"
        aria-label={placeholder}
        className={cn(
          'absolute z-50 mt-1 max-h-72 w-full overflow-y-auto rounded-md border border-border bg-card p-1 shadow-lg',
          !open && 'hidden',
        )}
      >
        {open && loading && <li className="px-3 py-6 text-center text-sm text-muted-foreground">Loading…</li>}

        {open && !loading && results.length === 0 && (
          <li className="px-3 py-6 text-center text-sm text-muted-foreground">
            {emptyMessage.replace('{term}', term.trim())}
          </li>
        )}

        {open &&
          !loading &&
          results.map((option, index) => (
            <li
              key={option.value}
              id={`${listId}-${option.value}`}
              role="option"
              aria-selected={option.value === value}
              className={cn(
                'flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-sm',
                index === highlight ? 'bg-primary text-primary-foreground' : 'hover:bg-muted',
              )}
              onMouseEnter={() => setHighlight(index)}
              // `onPointerDown` rather than `onClick`: the outside-press handler
              // runs on pointerdown, and a click would arrive after this row had
              // already been hidden.
              onPointerDown={(event) => {
                event.preventDefault();
                take(option);
              }}
            >
              <Check
                aria-hidden
                className={cn('h-4 w-4 shrink-0', option.value === value ? 'opacity-100' : 'opacity-0')}
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{option.label}</span>
                {option.description && (
                  <span
                    className={cn(
                      'block truncate text-caption',
                      index === highlight ? 'opacity-90' : 'text-muted-foreground',
                    )}
                  >
                    {option.description}
                  </span>
                )}
              </span>
              {option.meta && <span className="tabular shrink-0 text-right text-caption">{option.meta}</span>}
            </li>
          ))}

        {open && quickAdd && (
          <li
            id={`${listId}-quick-add`}
            role="option"
            aria-selected={false}
            className={cn(
              'mt-1 flex cursor-pointer items-center gap-2 rounded-md border-t border-border px-3 py-2 text-sm font-medium',
              highlight === QUICK_ADD ? 'bg-primary text-primary-foreground' : 'text-primary hover:bg-muted',
            )}
            onMouseEnter={() => setHighlight(QUICK_ADD)}
            onPointerDown={(event) => {
              event.preventDefault();
              runQuickAdd();
            }}
          >
            <Plus aria-hidden className="h-4 w-4 shrink-0" />
            <span className="truncate">{term.trim() ? `${quickAdd.label} “${term.trim()}”` : quickAdd.label}</span>
          </li>
        )}
      </ul>
    </div>
  );
}
