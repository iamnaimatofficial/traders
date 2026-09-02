import type { ReactNode } from 'react';
import { Search } from 'lucide-react';
import { Input } from './field';

/**
 * Search-and-filter strip shared by the list screens.
 *
 * The search input is controlled by the caller so the value can be debounced
 * before it becomes a request — typing must not fire one call per keystroke.
 */
export function ListToolbar({
  search,
  onSearchChange,
  searchLabel,
  placeholder,
  children,
}: {
  search: string;
  onSearchChange: (value: string) => void;
  /** Accessible name for the search box, e.g. "Search customers". */
  searchLabel: string;
  placeholder: string;
  /** Filter controls rendered beside the search box. */
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-border px-5 py-3">
      <div className="relative min-w-56 flex-1">
        <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
          className="h-9 pl-9 text-sm"
          placeholder={placeholder}
          aria-label={searchLabel}
          type="search"
        />
      </div>
      {children}
    </div>
  );
}
