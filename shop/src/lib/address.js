import { readFilters, writeFilters } from './filters';

/**
 * Changes the filters in the page's address, without asking the server. The list follows the address.
 * It starts from the address and not from what the page shows: on a slow phone the page can be one change behind.
 */
export function changeFilters(change) {
  const now = readFilters(new URLSearchParams(window.location.search));
  const query = writeFilters({ ...now, ...(typeof change === 'function' ? change(now) : change) });
  window.history.replaceState(null, '', query ? `?${query}` : window.location.pathname);
}
