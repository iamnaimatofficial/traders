/**
 * Reads a design token off the document root and returns a real colour string.
 *
 * Recharts writes several of its colour props straight into SVG presentation
 * attributes, where `var(--token)` is not honoured, so those values have to be
 * resolved in JavaScript rather than in CSS. Everything else in the app should
 * use a Tailwind class and never call this.
 *
 * Modern SVG accepts CSS Color 4 syntax, so the stored HSL triplet can be
 * wrapped directly — no hex conversion and no colour maths.
 *
 * `fallback` is not defensive padding. Vitest runs with `css: false`, so no
 * stylesheet is applied and `getComputedStyle` returns an empty string; the
 * fallback is what keeps the dashboard tests rendering a real colour.
 */
export function readToken(name: string, fallback: string, alpha?: number): string {
  const triplet =
    typeof document === 'undefined'
      ? ''
      : getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  const value = triplet || fallback;
  return alpha === undefined ? `hsl(${value})` : `hsl(${value} / ${alpha})`;
}
