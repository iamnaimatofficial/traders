import { useMemo } from 'react';
import { readToken } from '@/lib/theme-tokens';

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
 * There is no subscription to theme changes because there is no mechanism that
 * changes the theme at runtime — the `.dark` block in `globals.css` is an
 * inactive scaffold. When a toggle ships, this hook is where it gets wired.
 */
export interface ChartTheme {
  /** The one hue every data mark uses. */
  DATA: string;
  /** Fill for the area under the line, at low alpha so the line stays dominant. */
  DATA_FILL: string;
  /** Hairline grid, one shade off the surface. Solid — never dashed. */
  GRID: string;
  /** Axis labels wear text tokens, never the series colour. */
  AXIS_TEXT: string;
  SURFACE: string;
  /** Recharts axis tick styling, kept in one place so both charts agree. */
  AXIS_TICK: { fill: string; fontSize: number };
}

export function useChartTheme(): ChartTheme {
  return useMemo(() => {
    const DATA = readToken('--chart-1', '230 54% 45%');
    const AXIS_TEXT = readToken('--chart-axis', '229 11% 48%');

    return {
      DATA,
      DATA_FILL: DATA,
      GRID: readToken('--chart-grid', '229 18% 92%'),
      AXIS_TEXT,
      SURFACE: readToken('--chart-surface', '0 0% 100%'),
      AXIS_TICK: { fill: AXIS_TEXT, fontSize: 11 },
    };
  }, []);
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
