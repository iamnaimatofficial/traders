import { describe, expect, it } from 'vitest';

// Read from disk rather than imported: the test runner blanks every CSS import
// (`css: false`), `?raw` included, which would leave nothing to measure.
// Both names are variables on purpose. A literal module name would make the
// browser-side type check want Node's types for this one file, and a literal
// `new URL('./globals.css', import.meta.url)` is rewritten by Vite into a
// served asset address, which the file system cannot open.
const fsModule = 'node:fs';
const stylesheet = './globals.css';
const { readFileSync } = (await import(/* @vite-ignore */ fsModule)) as {
  readFileSync: (path: URL, encoding: 'utf8') => string;
};
const css = readFileSync(new URL(stylesheet, import.meta.url), 'utf8');

/**
 * The palette's contrast floor, measured from the stylesheet itself.
 *
 * Every colour in the app is a token in `globals.css`, so a pair that falls
 * below WCAG here falls below it on every screen that uses it. Reading the file
 * rather than restating its values means a token edit that breaks a pairing
 * fails this test instead of shipping.
 */

type Tokens = Record<string, string>;

/** The custom properties declared directly in one block, by name. */
function tokensIn(block: string): Tokens {
  const tokens: Tokens = {};
  for (const match of block.matchAll(/--([\w-]+):\s*([^;]+);/g)) {
    tokens[match[1] as string] = (match[2] as string).trim();
  }
  return tokens;
}

/** Light is `:root`; dark is `.dark`, which overrides it. */
function palettes(): { light: Tokens; dark: Tokens } {
  const root = /:root\s*\{([\s\S]*?)\n {2}\}/.exec(css)?.[1] ?? '';
  const dark = /\.dark\s*\{([\s\S]*?)\n {4}\}/.exec(css)?.[1] ?? '';
  const light = tokensIn(root);
  return { light, dark: { ...light, ...tokensIn(dark) } };
}

/** An `h s% l%` triplet to sRGB channels in 0–1. */
function hslToRgb(triplet: string): [number, number, number] {
  const match = /^(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)%\s+(\d+(?:\.\d+)?)%$/.exec(triplet);
  if (!match) throw new Error(`Not an HSL triplet: "${triplet}"`);
  const h = Number(match[1]) / 360;
  const s = Number(match[2]) / 100;
  const l = Number(match[3]) / 100;
  if (s === 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number) => {
    const u = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    if (u < 1 / 6) return p + (q - p) * 6 * u;
    if (u < 1 / 2) return q;
    if (u < 2 / 3) return p + (q - p) * (2 / 3 - u) * 6;
    return p;
  };
  return [channel(h + 1 / 3), channel(h), channel(h - 1 / 3)];
}

function luminance(triplet: string): number {
  const [r, g, b] = hslToRgb(triplet).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [
    number,
    number,
    number,
  ];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Text on its ground: 4.5:1. */
const TEXT: [string, string][] = [
  ['ink', 'surface'],
  ['ink-muted', 'surface'],
  ['ink-muted', 'canvas'],
  ['ink-subtle', 'surface'],
  ['ink-subtle', 'surface-sunken'],
  ['accent', 'surface'],
  ['brand-ink', 'brand'],
  ['accent-ink', 'accent'],
  ['accent', 'accent-surface'],
  ['success', 'surface'],
  ['success', 'success-surface'],
  ['danger', 'surface'],
  ['danger', 'danger-surface'],
  ['warning', 'surface'],
  ['warning', 'warning-surface'],
  ['info', 'surface'],
  ['info', 'info-surface'],
  ['sidebar-ink-muted', 'sidebar-surface'],
  ['sidebar-ink-subtle', 'sidebar-surface'],
  ['sidebar-current-ink', 'sidebar-current'],
  ['sidebar-marker', 'sidebar-surface'],
  ['sidebar-danger', 'sidebar-surface'],
  ['sidebar-warning', 'sidebar-surface'],
  ['chart-axis', 'surface'],
  ['avatar-violet', 'avatar-violet-surface'],
  ['paper-ink', 'paper'],
  ['paper-muted', 'paper'],
  ['paper-warning', 'paper-warning-surface'],
];

/** Marks that carry meaning on their own — control borders, chart marks, status icons: 3:1. */
const MARKS: [string, string][] = [
  ['line-strong', 'surface'],
  ['success-solid', 'surface'],
  ['danger-solid', 'surface'],
  ['warning-solid', 'surface'],
  ['info-solid', 'surface'],
  ['chart-1', 'surface'],
  ['chart-profit', 'surface'],
  ['sidebar-current-mark', 'sidebar-current'],
];

const { light, dark } = palettes();
const cases = (floor: number, pairs: [string, string][]) =>
  (['light', 'dark'] as const).flatMap((theme) => pairs.map(([fg, bg]) => ({ theme, fg, bg, floor })));

describe('palette contrast', () => {
  it('finds both palettes in the stylesheet', () => {
    expect(light.ink).toBeDefined();
    expect(dark.ink).toBeDefined();
    expect(dark.ink).not.toBe(light.ink);
  });

  it.each([...cases(4.5, TEXT), ...cases(3, MARKS)])('$theme: --$fg on --$bg clears $floor:1', ({ theme, fg, bg, floor }) => {
    const tokens = theme === 'light' ? light : dark;
    expect(tokens[fg], `--${fg} is missing`).toBeDefined();
    expect(tokens[bg], `--${bg} is missing`).toBeDefined();
    expect(contrast(tokens[fg] as string, tokens[bg] as string)).toBeGreaterThanOrEqual(floor);
  });
});
