import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeToggle } from './theme-toggle';
import { THEME_STORAGE_KEY, resetThemeStoreForTests } from '@/lib/theme';

/**
 * The toggle needs no providers: the theme is a module store read through
 * `useSyncExternalStore`, which is most of the reason it is one.
 */

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.classList.remove('dark');
  resetThemeStoreForTests();
});

afterEach(() => {
  resetThemeStoreForTests();
  document.documentElement.classList.remove('dark');
});

const radios = () => screen.getAllByRole('radio');
const isDark = () => document.documentElement.classList.contains('dark');

describe('ThemeToggle', () => {
  it('is a radio group offering light, dark and system', () => {
    render(<ThemeToggle />);

    expect(screen.getByRole('radiogroup', { name: 'Theme' })).toBeInTheDocument();
    expect(radios()).toHaveLength(3);
    expect(screen.getByRole('radio', { name: /light theme/i })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /dark theme/i })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /system theme/i })).toBeInTheDocument();
  });

  it('checks system by default and says which theme that currently means', () => {
    render(<ThemeToggle />);

    const system = screen.getByRole('radio', { name: /system theme/i });
    expect(system).toBeChecked();
    // The icon alone cannot say whether "system" is light or dark right now.
    expect(system).toHaveAccessibleName(/currently light/i);
  });

  it('applies the theme and persists it when an option is clicked', async () => {
    const user = userEvent.setup();
    render(<ThemeToggle />);

    await user.click(screen.getByRole('radio', { name: /dark theme/i }));

    expect(screen.getByRole('radio', { name: /dark theme/i })).toBeChecked();
    expect(isDark()).toBe(true);
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
  });

  it('reflects a preference that was already stored', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    render(<ThemeToggle />);

    expect(screen.getByRole('radio', { name: /dark theme/i })).toBeChecked();
    expect(screen.getByRole('radio', { name: /system theme/i })).not.toBeChecked();
  });

  it('is a single tab stop, as a radio group must be', () => {
    // Three tab stops in the header would be the lazy version of this control.
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    render(<ThemeToggle />);

    const tabbable = radios().filter((radio) => radio.getAttribute('tabindex') === '0');
    expect(tabbable).toHaveLength(1);
    expect(tabbable[0]).toBeChecked();
  });

  it('moves the selection with the arrow keys, carrying focus with it', async () => {
    const user = userEvent.setup();
    render(<ThemeToggle />);

    // Tab lands on the checked option — system, the last of the three.
    await user.tab();
    expect(screen.getByRole('radio', { name: /system theme/i })).toHaveFocus();

    // Selection follows focus, and the group wraps.
    await user.keyboard('{ArrowRight}');

    const light = screen.getByRole('radio', { name: /light theme/i });
    expect(light).toHaveFocus();
    expect(light).toBeChecked();
    expect(isDark()).toBe(false);

    await user.keyboard('{ArrowRight}');

    const dark = screen.getByRole('radio', { name: /dark theme/i });
    expect(dark).toHaveFocus();
    expect(dark).toBeChecked();
    expect(isDark()).toBe(true);
  });

  it('wraps backwards too', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
    render(<ThemeToggle />);

    await user.tab();
    await user.keyboard('{ArrowLeft}');

    expect(screen.getByRole('radio', { name: /system theme/i })).toBeChecked();
  });

  it('jumps to the ends with Home and End', async () => {
    const user = userEvent.setup();
    render(<ThemeToggle />);

    await user.tab();
    await user.keyboard('{Home}');
    expect(screen.getByRole('radio', { name: /light theme/i })).toBeChecked();

    await user.keyboard('{End}');
    expect(screen.getByRole('radio', { name: /system theme/i })).toBeChecked();
  });
});
