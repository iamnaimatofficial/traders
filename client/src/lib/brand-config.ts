/**
 * The shop's name and the two short texts that sit beside it, read from the
 * environment this build was made in.
 *
 * Pure on purpose: no `import.meta`, no browser. `vite.config.ts` calls it to
 * write the page title, and `brand.ts` calls it for the screens, so the tab and
 * the app can never disagree about which shop this is.
 *
 * Settings → Business holds the shop's own name once someone has signed in. What
 * is read here covers what cannot ask the database: the tab title, the sign-in
 * and first-run screens, and the moment before the Business name has loaded.
 */

export interface Brand {
  /** `VITE_APP_NAME`. */
  name: string;
  /** `VITE_APP_SHORT_NAME`: the letters in the sidebar tile. */
  shortName: string;
  /** `VITE_APP_TAGLINE`: the line under the name on the sign-in screen. */
  tagline: string;
}

export const DEFAULT_BRAND_NAME = 'Naimat Traders';
export const DEFAULT_BRAND_TAGLINE = 'Store management';

const NAME_MAX = 60;
const SHORT_NAME_MAX = 4;
const TAGLINE_MAX = 60;

/** Trimmed text, or the fallback when the value is missing or blank. */
function text(value: unknown, fallback: string, max: number): string {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.replace(/\s+/g, ' ').trim();
  return cleaned ? cleaned.slice(0, max) : fallback;
}

/**
 * The letters for a tile: the first letter of each of the first two words, or
 * the first two letters of a single word ("Naimat Traders" → "NT", "Hassan" → "HA").
 */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';
  const letters = words.length > 1 ? words.slice(0, 2).map((word) => word.charAt(0)) : Array.from(words[0]!).slice(0, 2);
  return letters.join('').toUpperCase();
}

/** Reads the three `VITE_APP_*` values from `source` (`import.meta.env`, or a map loaded by Vite). */
export function resolveBrand(source: Record<string, unknown>): Brand {
  const name = text(source.VITE_APP_NAME, DEFAULT_BRAND_NAME, NAME_MAX);
  return {
    name,
    shortName: text(source.VITE_APP_SHORT_NAME, initialsOf(name), SHORT_NAME_MAX),
    tagline: text(source.VITE_APP_TAGLINE, DEFAULT_BRAND_TAGLINE, TAGLINE_MAX),
  };
}
