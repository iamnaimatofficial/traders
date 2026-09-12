import { useSyncExternalStore } from 'react';

/**
 * The theme store.
 *
 * Three preferences, two outcomes: `light` and `dark` pin the answer, `system`
 * defers to the OS and keeps following it for as long as it stays selected.
 * `system` is the default, so a fresh install behaves exactly as Tailwind's
 * `media` strategy would — the class strategy only adds the ability to
 * disagree with the OS, which is the whole point on a shop machine that is used
 * in daylight and at night by people who do not administer it.
 *
 * Deliberately a module-level store read through `useSyncExternalStore` rather
 * than a context provider:
 *
 *  - The value is genuinely global and lives on `document.documentElement`.
 *    A provider would be a second copy of state that can disagree with the DOM.
 *  - The class must be applied before React mounts (see the boot script in
 *    `index.html`), so the DOM is already the source of truth by the time any
 *    component renders. This store reads it rather than racing it.
 *  - Nothing writes state from an effect, which is what the React Compiler's
 *    `set-state-in-effect` rule flags — the same reason `use-media-query.ts` is
 *    built this way.
 *
 * The one thing that is NOT handled here is Recharts: it writes colour into SVG
 * presentation attributes, where `var()` is not honoured, so those values are
 * resolved in JS. `useChartTheme` subscribes to this store so a theme change
 * re-reads them; see `features/dashboard/chart-theme.ts`.
 */

export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

/** Matches the `nt.` namespace the sidebar rail preference already uses. */
export const THEME_STORAGE_KEY = 'nt.theme';

const DARK_QUERY = '(prefers-color-scheme: dark)';

function isPreference(value: unknown): value is ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system';
}

/**
 * Storage throws in private mode and when site data is blocked, so every access
 * is guarded and simply falls back to following the OS. A stored preference is
 * a convenience, never a requirement.
 */
export function readStoredPreference(): ThemePreference {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isPreference(stored) ? stored : 'system';
  } catch {
    return 'system';
  }
}

function writeStoredPreference(preference: ThemePreference): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Ignored on purpose: the theme still applies for this session.
  }
}

function systemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia(DARK_QUERY).matches;
}

export function resolveTheme(preference: ThemePreference): ResolvedTheme {
  if (preference === 'system') return systemPrefersDark() ? 'dark' : 'light';
  return preference;
}

/**
 * Writes the resolved theme to the document.
 *
 * Two things change, and both matter. The class is what selects the `.dark`
 * token block and every Tailwind `dark:` variant. The `color-scheme` meta is
 * what tells the browser to paint its *own* surfaces — form controls, the
 * scrollbar, the spellcheck underline — to match; without it the scrollbar
 * stays light grey against a near-black canvas, which is the usual tell of a
 * dark theme that was only applied to the application's own pixels.
 *
 * `color-scheme` is also declared in CSS on `:root` and `.dark`. The meta tag
 * is updated as well because it applies before the stylesheet has parsed.
 */
function applyToDocument(resolved: ResolvedTheme): void {
  if (typeof document === 'undefined') return;

  document.documentElement.classList.toggle('dark', resolved === 'dark');

  const meta = document.head.querySelector('meta[name="color-scheme"]');
  if (meta) meta.setAttribute('content', resolved);
}

/**
 * The snapshot handed to React.
 *
 * Cached rather than rebuilt per call: `useSyncExternalStore` compares
 * snapshots by identity and a fresh object every read is an infinite loop.
 */
interface ThemeSnapshot {
  preference: ThemePreference;
  resolved: ResolvedTheme;
}

let snapshot: ThemeSnapshot = { preference: 'system', resolved: 'light' };
let initialised = false;

const listeners = new Set<() => void>();

function emit(next: ThemeSnapshot): void {
  if (next.preference === snapshot.preference && next.resolved === snapshot.resolved) return;
  snapshot = next;
  for (const listener of listeners) listener();
}

/**
 * Brings the store in line with storage and the OS, and applies the result.
 *
 * Called once lazily and again whenever the OS preference or another tab moves.
 * Idempotent, so calling it when nothing has changed emits nothing.
 */
function sync(): void {
  const preference = typeof window === 'undefined' ? 'system' : readStoredPreference();
  const resolved = resolveTheme(preference);
  applyToDocument(resolved);
  emit({ preference, resolved });
}

function ensureInitialised(): void {
  if (initialised || typeof window === 'undefined') return;
  initialised = true;
  sync();
}

export function setThemePreference(preference: ThemePreference): void {
  writeStoredPreference(preference);
  const resolved = resolveTheme(preference);
  applyToDocument(resolved);
  emit({ preference, resolved });
}

function subscribe(onStoreChange: () => void): () => void {
  ensureInitialised();
  listeners.add(onStoreChange);

  const media =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(DARK_QUERY) : null;

  // The OS preference is followed only while `system` is selected, but the
  // listener is always attached: the user can switch back to `system` at any
  // time, and `sync` is a no-op when the resolved value has not moved.
  const onMediaChange = () => sync();
  media?.addEventListener('change', onMediaChange);

  // A second tab is a second copy of this app pointed at the same shop. Without
  // this the two disagree until one is reloaded.
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === THEME_STORAGE_KEY) sync();
  };
  window.addEventListener('storage', onStorage);

  // Re-read once now that the listeners are attached. Between the render that
  // took the snapshot and this subscription — and, more to the point, across an
  // unmount/remount, where nothing was listening at all — the OS or another tab
  // can have moved. Without this the store keeps the value it had when it was
  // last watched, and only corrects on the *next* change.
  sync();

  return () => {
    listeners.delete(onStoreChange);
    media?.removeEventListener('change', onMediaChange);
    window.removeEventListener('storage', onStorage);
  };
}

function getSnapshot(): ThemeSnapshot {
  ensureInitialised();
  return snapshot;
}

/** Light is the safer thing to assume before a document is known. */
const SERVER_SNAPSHOT: ThemeSnapshot = { preference: 'system', resolved: 'light' };
const getServerSnapshot = () => SERVER_SNAPSHOT;

export interface ThemeState extends ThemeSnapshot {
  setPreference: (preference: ThemePreference) => void;
}

export function useTheme(): ThemeState {
  const current = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return { ...current, setPreference: setThemePreference };
}

/**
 * Resets the module between tests. Not used by the application — the store is
 * process-wide by design, which is precisely what a test file needs to undo.
 */
export function resetThemeStoreForTests(): void {
  initialised = false;
  listeners.clear();
  snapshot = { preference: 'system', resolved: 'light' };
}
