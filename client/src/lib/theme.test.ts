import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  THEME_STORAGE_KEY,
  readStoredPreference,
  resetThemeStoreForTests,
  resolveTheme,
  setThemePreference,
  useTheme,
} from './theme';

/**
 * A controllable `prefers-color-scheme` stub.
 *
 * The global setup stubs `matchMedia` as permanently non-matching with `vi.fn()`
 * listeners, which is right for the rest of the suite but makes every question
 * this file asks unanswerable — half of these tests are specifically about what
 * happens when the OS preference *changes*. This replaces it with a stub that
 * holds a value and actually dispatches.
 */
function stubPrefersDark(initial: boolean) {
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  let matches = initial;

  const original = window.matchMedia;

  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: (query: string) => ({
      // Only the colour-scheme query is stateful; anything else keeps the
      // suite-wide "does not match" answer.
      get matches() {
        return query === '(prefers-color-scheme: dark)' ? matches : false;
      },
      media: query,
      onchange: null,
      addEventListener: (_: string, listener: (event: MediaQueryListEvent) => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: (event: MediaQueryListEvent) => void) => listeners.delete(listener),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }),
  });

  return {
    set(next: boolean) {
      matches = next;
      for (const listener of listeners) listener({ matches: next } as MediaQueryListEvent);
    },
    restore() {
      Object.defineProperty(window, 'matchMedia', { writable: true, configurable: true, value: original });
    },
  };
}

let media: ReturnType<typeof stubPrefersDark>;

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.classList.remove('dark');
  document.head.querySelector('meta[name="color-scheme"]')?.remove();
  const meta = document.createElement('meta');
  meta.setAttribute('name', 'color-scheme');
  meta.setAttribute('content', 'light');
  document.head.appendChild(meta);
  resetThemeStoreForTests();
  media = stubPrefersDark(false);
});

afterEach(() => {
  media.restore();
  resetThemeStoreForTests();
  document.documentElement.classList.remove('dark');
});

const isDark = () => document.documentElement.classList.contains('dark');
const metaContent = () => document.head.querySelector('meta[name="color-scheme"]')?.getAttribute('content');

describe('preference storage', () => {
  it('defaults to following the OS when nothing is stored', () => {
    expect(readStoredPreference()).toBe('system');
  });

  it('ignores a stored value that is not a preference', () => {
    // Anything could be in storage: an older build, a hand-edited value, a key
    // collision. None of it may throw or select a nonexistent theme.
    window.localStorage.setItem(THEME_STORAGE_KEY, 'midnight');
    expect(readStoredPreference()).toBe('system');
  });

  it('falls back to the OS when storage itself throws', () => {
    // Private mode and blocked site data both throw on access rather than
    // returning null, which is the case a plain try-less read gets wrong.
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('The operation is insecure.');
    });
    expect(readStoredPreference()).toBe('system');
  });

  it('still applies the theme for the session when the preference cannot be saved', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    expect(() => setThemePreference('dark')).not.toThrow();
    expect(isDark()).toBe(true);
  });
});

describe('resolveTheme', () => {
  it('takes an explicit preference at face value regardless of the OS', () => {
    media.set(true);
    expect(resolveTheme('light')).toBe('light');
    media.set(false);
    expect(resolveTheme('dark')).toBe('dark');
  });

  it('defers to the OS for system', () => {
    expect(resolveTheme('system')).toBe('light');
    media.set(true);
    expect(resolveTheme('system')).toBe('dark');
  });
});

describe('applying the theme to the document', () => {
  it('sets both the class and the colour-scheme meta', () => {
    setThemePreference('dark');
    expect(isDark()).toBe(true);
    // The meta is what makes the browser paint the scrollbar and form controls
    // dark; the class alone leaves those light against a near-black canvas.
    expect(metaContent()).toBe('dark');

    setThemePreference('light');
    expect(isDark()).toBe(false);
    expect(metaContent()).toBe('light');
  });

  it('does not throw when the meta tag is absent', () => {
    document.head.querySelector('meta[name="color-scheme"]')?.remove();
    expect(() => setThemePreference('dark')).not.toThrow();
    expect(isDark()).toBe(true);
  });
});

describe('useTheme', () => {
  it('reports the stored preference and its resolved value on first render', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    const { result } = renderHook(() => useTheme());
    expect(result.current.preference).toBe('dark');
    expect(result.current.resolved).toBe('dark');
    expect(isDark()).toBe(true);
  });

  it('resolves system against the OS', () => {
    media.set(true);
    const { result } = renderHook(() => useTheme());
    expect(result.current.preference).toBe('system');
    expect(result.current.resolved).toBe('dark');
  });

  it('re-renders consumers when the preference changes', () => {
    const { result } = renderHook(() => useTheme());
    expect(result.current.resolved).toBe('light');

    act(() => result.current.setPreference('dark'));

    expect(result.current.preference).toBe('dark');
    expect(result.current.resolved).toBe('dark');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
  });

  it('follows the OS while system is selected', () => {
    const { result } = renderHook(() => useTheme());
    expect(result.current.resolved).toBe('light');

    act(() => media.set(true));

    expect(result.current.resolved).toBe('dark');
    expect(isDark()).toBe(true);
  });

  it('ignores the OS once a theme has been pinned', () => {
    // The defect this guards against: a user who explicitly chose light, then
    // has their machine switch to dark at sunset, and watches the app follow.
    const { result } = renderHook(() => useTheme());
    act(() => result.current.setPreference('light'));

    act(() => media.set(true));

    expect(result.current.resolved).toBe('light');
    expect(isDark()).toBe(false);
  });

  it('returns to following the OS when system is chosen again', () => {
    media.set(true);
    const { result } = renderHook(() => useTheme());
    act(() => result.current.setPreference('light'));
    expect(result.current.resolved).toBe('light');

    act(() => result.current.setPreference('system'));

    expect(result.current.resolved).toBe('dark');
  });

  it('picks up a change made in another tab', () => {
    const { result } = renderHook(() => useTheme());
    expect(result.current.resolved).toBe('light');

    act(() => {
      window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
      // jsdom does not raise `storage` for same-document writes, and neither
      // does a real browser — the event is precisely the cross-tab signal.
      window.dispatchEvent(new StorageEvent('storage', { key: THEME_STORAGE_KEY, newValue: 'dark' }));
    });

    expect(result.current.preference).toBe('dark');
    expect(result.current.resolved).toBe('dark');
    expect(isDark()).toBe(true);
  });

  it('ignores storage events for unrelated keys', () => {
    const { result } = renderHook(() => useTheme());
    act(() => {
      window.localStorage.setItem('nt.sidebar.collapsed', '1');
      window.dispatchEvent(new StorageEvent('storage', { key: 'nt.sidebar.collapsed', newValue: '1' }));
    });
    expect(result.current.resolved).toBe('light');
  });

  it('catches up on a change that happened while nothing was subscribed', () => {
    // Log out, the machine switches to dark at sunset, log back in: the shell
    // unmounted, so no listener saw the change. Remounting has to re-read
    // rather than trust the value it was holding.
    const first = renderHook(() => useTheme());
    expect(first.result.current.resolved).toBe('light');
    first.unmount();

    media.set(true);

    const second = renderHook(() => useTheme());
    expect(second.result.current.resolved).toBe('dark');
    expect(isDark()).toBe(true);
  });

  it('detaches its listeners on unmount', () => {
    const { result, unmount } = renderHook(() => useTheme());
    unmount();

    // No act(): nothing should be subscribed, so nothing should re-render.
    media.set(true);

    expect(result.current.resolved).toBe('light');
  });
});

describe('the boot script in index.html', () => {
  /**
   * The inline script duplicates the storage key and the default, because it
   * must run before any module is loaded. Duplication is the right trade there,
   * but it has to be held in step — a renamed key would silently reintroduce
   * the light-then-dark flash the script exists to prevent, and nothing else in
   * the build would fail.
   */
  const html = readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../index.html'),
    'utf8',
  );

  it('reads the same storage key the module writes', () => {
    expect(THEME_STORAGE_KEY).toBe('nt.theme');
    expect(html).toContain(`localStorage.getItem('${THEME_STORAGE_KEY}')`);
  });

  it('applies the class the stylesheet selects, before the app mounts', () => {
    expect(html).toContain("classList.add('dark')");
    // Before the module script, or it is not preventing anything.
    expect(html.indexOf("classList.add('dark')")).toBeLessThan(html.indexOf('src="/src/main.tsx"'));
  });

  it('treats a missing preference as system, matching the module default', () => {
    expect(resolveTheme(readStoredPreference())).toBe('light');
    expect(html).toContain("stored === 'system' || !stored");
    expect(html).toContain('(prefers-color-scheme: dark)');
  });
});
