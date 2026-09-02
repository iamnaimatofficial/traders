import { useCallback, useMemo, useState } from 'react';
import { useDebouncedValue } from './use-debounced-value';

/**
 * Filter state for a paginated list screen.
 *
 * Owns the search term, the page, and any number of named filters, and resets
 * the page whenever a filter or the search term changes — otherwise a user on
 * page 3 who narrows the results lands on an empty page.
 */
export function useListFilters<F extends Record<string, string>>(initialFilters: F) {
  const [search, setSearchValue] = useState('');
  const [filters, setFilters] = useState<F>(initialFilters);
  const [page, setPage] = useState(1);

  const debouncedSearch = useDebouncedValue(search, 300);

  const setSearch = useCallback((value: string) => {
    setSearchValue(value);
    setPage(1);
  }, []);

  const setFilter = useCallback(<K extends keyof F>(key: K, value: F[K]) => {
    setFilters((current) => ({ ...current, [key]: value }));
    setPage(1);
  }, []);

  /** True when the user has narrowed the list, so "no results" can be worded correctly. */
  const isFiltered = useMemo(
    () => debouncedSearch !== '' || (Object.keys(filters) as (keyof F)[]).some((key) => filters[key] !== initialFilters[key]),
    // `initialFilters` is a literal at every call site; comparing its values is
    // what matters, not its identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [debouncedSearch, filters],
  );

  return { search, setSearch, debouncedSearch, filters, setFilter, page, setPage, isFiltered };
}
