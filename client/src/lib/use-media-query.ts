import { useCallback, useSyncExternalStore } from 'react';

/**
 * Tracks a CSS media query from JavaScript.
 *
 * Only for behaviour that cannot be expressed in CSS — a component that must
 * render a different *number* of things at a breakpoint, rather than style the
 * same things differently. Anything CSS can do stays in CSS, where it costs no
 * render and cannot disagree with the stylesheet.
 *
 * Built on `useSyncExternalStore` rather than `useState` + an effect. The
 * matched value is read during render, so the first paint is already correct
 * where an effect would render the small-screen layout and then swap it — and
 * there is no state written from an effect, which is what React's compiler rules
 * flag as a source of tearing.
 */
export function useMediaQuery(query: string): boolean {
  const supported = typeof window !== 'undefined' && typeof window.matchMedia === 'function';

  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (!supported) return () => {};
      const list = window.matchMedia(query);
      list.addEventListener('change', onStoreChange);
      return () => list.removeEventListener('change', onStoreChange);
    },
    [query, supported],
  );

  const getSnapshot = useCallback(() => (supported ? window.matchMedia(query).matches : false), [query, supported]);

  // The server snapshot is the narrow layout: it is the safer thing to render
  // before a viewport is known.
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}
