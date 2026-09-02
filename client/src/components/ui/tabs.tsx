import { useRef } from 'react';
import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/cn';

/**
 * Tab strip.
 *
 * Replaces two byte-identical hand-rolled strips. Both had the right ARIA roles
 * but no keyboard handling at all — there was, in fact, no `onKeyDown` anywhere
 * in the codebase. A tablist that only responds to clicks is a tablist a
 * keyboard user cannot operate: Tab moves *out* of it, not along it.
 *
 * This follows the APG automatic-activation pattern: one tab stop for the whole
 * strip (roving `tabIndex`), arrow keys move and select, Home and End jump to
 * the ends. The panel is focusable so a scrollable panel body can be reached
 * and scrolled from the keyboard.
 */

export interface TabItem<T extends string> {
  id: T;
  label: string;
  icon?: LucideIcon;
  /** Optional count shown beside the label. */
  count?: number;
}

export interface TabsProps<T extends string> {
  /** Accessible name for the tablist, e.g. "Settings sections". */
  label: string;
  tabs: TabItem<T>[];
  value: T;
  onChange: (id: T) => void;
  /** Kept configurable so existing id conventions can be preserved verbatim. */
  idPrefix?: string;
  children: ReactNode;
  className?: string;
}

export function Tabs<T extends string>({
  label,
  tabs,
  value,
  onChange,
  idPrefix = 'tab',
  children,
  className,
}: TabsProps<T>) {
  const listRef = useRef<HTMLDivElement>(null);

  const move = (delta: number) => {
    const index = tabs.findIndex((tab) => tab.id === value);
    if (index === -1 || tabs.length === 0) return;
    const next = tabs[(index + delta + tabs.length) % tabs.length];
    if (!next) return;
    onChange(next.id);
    // Focus follows selection, which is what makes automatic activation usable:
    // the newly selected tab must be the one holding the single tab stop.
    listRef.current?.querySelector<HTMLButtonElement>(`#${CSS.escape(`${idPrefix}-${next.id}`)}`)?.focus();
  };

  const jump = (position: 'first' | 'last') => {
    const next = position === 'first' ? tabs[0] : tabs[tabs.length - 1];
    if (!next) return;
    onChange(next.id);
    listRef.current?.querySelector<HTMLButtonElement>(`#${CSS.escape(`${idPrefix}-${next.id}`)}`)?.focus();
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    switch (event.key) {
      case 'ArrowRight':
        event.preventDefault();
        move(1);
        break;
      case 'ArrowLeft':
        event.preventDefault();
        move(-1);
        break;
      case 'Home':
        event.preventDefault();
        jump('first');
        break;
      case 'End':
        event.preventDefault();
        jump('last');
        break;
      default:
        break;
    }
  };

  return (
    <div className={className}>
      <div
        ref={listRef}
        role="tablist"
        aria-label={label}
        onKeyDown={onKeyDown}
        className="mb-6 flex gap-1 overflow-x-auto border-b border-line"
      >
        {tabs.map((tab) => {
          const selected = tab.id === value;
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              id={`${idPrefix}-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`panel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(tab.id)}
              className={cn(
                '-mb-px flex shrink-0 items-center gap-2 border-b-2 px-4 py-2.5 text-body font-medium transition',
                selected
                  ? 'border-brand text-ink'
                  : 'border-transparent text-ink-muted hover:border-line-strong hover:text-ink',
              )}
            >
              {Icon && <Icon aria-hidden className="h-4 w-4" />}
              {tab.label}
              {tab.count !== undefined && (
                <span
                  className={cn(
                    'rounded-full px-1.5 py-0.5 text-overline',
                    selected ? 'bg-brand text-brand-ink' : 'bg-surface-sunken text-ink-muted',
                  )}
                >
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div id={`panel-${value}`} role="tabpanel" aria-labelledby={`${idPrefix}-${value}`} tabIndex={0}>
        {children}
      </div>
    </div>
  );
}
