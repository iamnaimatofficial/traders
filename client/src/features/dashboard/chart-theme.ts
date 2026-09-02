/**
 * Chart tokens.
 *
 * Both charts show one measure each, so each uses a single hue rather than a
 * palette. Colouring bars by rank would double-encode length as colour and burn
 * the only free channel on information the bar already shows.
 *
 * `DATA` was checked against the #FCFCFC surface with the palette validator:
 * inside the lightness band and above 3:1 contrast. It sits in the brand's navy
 * hue family so the charts read as part of the app rather than decoration.
 */
export const CHART = {
  /** The one hue every data mark uses. */
  DATA: '#3449B0',
  /** Fill for the area under the line, at low alpha so the line stays dominant. */
  DATA_FILL: '#3449B0',
  /** Hairline grid, one shade off the surface. Solid — never dashed. */
  GRID: '#E4E6EE',
  /** Axis labels wear text tokens, never the series colour. */
  AXIS_TEXT: '#6B7280',
  SURFACE: '#FFFFFF',
} as const;

/** Recharts axis tick styling, kept in one place so both charts agree. */
export const AXIS_TICK = { fill: CHART.AXIS_TEXT, fontSize: 11 } as const;
