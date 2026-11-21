import { useMemo } from 'react';
import { readToken } from '@/lib/theme-tokens';
import { useTheme } from '@/lib/theme';

/**
 * Chart tokens.
 *
 * Both charts show one measure each, so each uses a single hue rather than a
 * palette. Colouring bars by rank would double-encode length as colour and burn
 * the only free channel on information the bar already shows.
 *
 * Values are read from the CSS custom properties in `globals.css` rather than
 * hard-coded, so the charts follow the theme instead of being the one part of
 * the app outside it. `--chart-1` was checked against the #FCFCFC surface with
 * the palette validator: inside the lightness band and above 3:1. It sits in the
 * brand's hue family so the charts read as part of the app, not decoration.
 *
 * These values are resolved in JavaScript, so unlike every Tailwind class in the
 * app they do NOT follow a theme change on their own — the computed style is
 * read once and then lives in an SVG attribute. `useTheme()` below is what
 * re-runs the read: the resolved theme is a dependency of the memo, so flipping
 * light/dark recomputes every colour. Without it the charts would keep the
 * previous theme's hues until the next full remount, which is the classic way a
 * dashboard ends up with dark-mode cards and light-mode chart lines.
 */
export interface ChartTheme {
  /** The one hue every single-measure chart uses. */
  DATA: string;
  /** Fill for the area under the line, at low alpha so the line stays dominant. */
  DATA_FILL: string;
  /**
   * The second series on the one chart that plots two: revenue vs. profit.
   * Validated as a pair with `DATA` — `node scripts/validate_palette.js
   * "#3549b1,#008300"` — not picked from the unused chart-2..5 slots, whose
   * chroma reads as near-grey and fails the pairing check.
   */
  PROFIT: string;
  /** A single hue for the "money going out" chart, distinct from revenue. */
  EXPENSE: string;
  /** The sales bars: a navy tint for the other days, solid navy for today. */
  BAR: string;
  BAR_STRONG: string;
  /**
   * Four steps of one hue, light → dark, for the receivables ageing chart.
   *
   * An ordinal ramp rather than four categorical hues: the buckets are age
   * bands, so swapping their order would change what the chart says, and a
   * ramp is what makes that order visible. Index 0 is the newest band.
   *
   * Dark mode supplies its own steps running the other way — see the tokens.
   */
  AGE_RAMP: readonly [string, string, string, string];
  /** Hairline grid, one shade off the surface. Solid — never dashed. */
  GRID: string;
  /** Axis labels wear text tokens, never the series colour. */
  AXIS_TEXT: string;
  SURFACE: string;
  /** Recharts axis tick styling, kept in one place so every chart agrees. */
  AXIS_TICK: { fill: string; fontSize: number };
}

export function useChartTheme(): ChartTheme {
  const { resolved } = useTheme();

  return useMemo(() => {
    const DATA = readToken('--chart-1', '230 54% 45%');
    const AXIS_TEXT = readToken('--chart-axis', '229 11% 48%');

    return {
      DATA,
      DATA_FILL: DATA,
      PROFIT: readToken('--chart-profit', '120 100% 26%'),
      EXPENSE: readToken('--chart-4', '340 58% 48%'),
      BAR: readToken('--chart-bar', '223 33% 88%'),
      BAR_STRONG: readToken('--chart-bar-strong', '229 31% 11%'),
      AGE_RAMP: [
        readToken('--chart-age-1', '190 70% 56%'),
        readToken('--chart-age-2', '190 70% 44%'),
        readToken('--chart-age-3', '190 70% 32%'),
        readToken('--chart-age-4', '190 70% 20%'),
      ] as const,
      GRID: readToken('--chart-grid', '229 18% 92%'),
      AXIS_TEXT,
      SURFACE: readToken('--chart-surface', '0 0% 100%'),
      AXIS_TICK: { fill: AXIS_TEXT, fontSize: 11 },
    };
    // `resolved` is deliberately a dependency the callback never reads. The
    // real input to this memo is the computed style of the document root, which
    // the rule cannot see; `resolved` is the observable proxy for it changing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolved]);
}

/**
 * What a custom tooltip actually reads.
 *
 * Recharts types its `content` callback against internal ValueType/NameType
 * generics that are awkward to name from outside the package and that changed
 * shape again in v3. These charts need three fields, so they declare those
 * rather than depending on a type whose definition keeps moving.
 */
export interface ChartTooltipProps {
  active?: boolean;
  label?: unknown;
  payload?: readonly { payload?: unknown }[];
}

/** An axis amount in a few characters: 1.2M, 46k, 950. */
export function compactNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1)}k`;
  return String(value);
}
