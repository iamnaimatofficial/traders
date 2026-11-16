import { describe, expect, it } from 'vitest';
import { fractalNoise } from '../../src/modules/whatsapp/pictures/picture-noise.js';

/**
 * The noise that wears the stamp's ink, ported from the SVG specification. The stamp was
 * designed with the browser's feTurbulence filter, so the port must give the browser's
 * very texture, speck for speck.
 */

/**
 * The stamp's ink filter as Chrome draws it: fractal noise at frequency 1.1 over two octaves,
 * seed 7, made into the ink's coverage by 1.55 - 1.5 x alpha. Sampled from Chrome's own
 * drawing of the filter over a 104px stamp at three device pixels to the CSS pixel, so 2.6
 * pixels to the stamp's unit: [pixel x, pixel y, coverage out of 255].
 */
const CHROME = [
  [40, 40, 238],
  [100, 57, 187],
  [155, 155, 178],
  [201, 33, 229],
  [250, 270, 191],
  [77, 222, 230],
  [300, 12, 173],
  [13, 300, 220],
] as const;

describe('the stamp ink noise', () => {
  it('wears the ink exactly as the browser does', () => {
    const ink = fractalNoise(7, 1.1, 2);
    for (const [x, y, chrome] of CHROME) {
      // The browser samples each pixel at its centre, in the stamp's units, half a unit on.
      const alpha = ink(3, (x + 0.5) / 2.6 + 0.5, (y + 0.5) / 2.6 + 0.5);
      const coverage = Math.min(1, Math.max(0, 1.55 - 1.5 * alpha)) * 255;
      expect(Math.abs(coverage - chrome), `pixel ${x}, ${y}`).toBeLessThanOrEqual(2);
    }
  });

  it('gives the same texture every time, from 0 to 1', () => {
    const first = fractalNoise(7, 1.1, 2);
    const second = fractalNoise(7, 1.1, 2);
    for (let i = 0; i < 200; i++) {
      const [x, y] = [i * 0.37, i * 0.73];
      const value = first(3, x, y);
      expect(second(3, x, y)).toBe(value);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
  });

  it('gives another texture for another seed, and another for each colour channel', () => {
    const seven = fractalNoise(7, 1.1, 2);
    const eight = fractalNoise(8, 1.1, 2);
    const points = Array.from({ length: 50 }, (_, i) => [i * 0.91 + 0.3, i * 0.47 + 0.2] as const);

    expect(points.some(([x, y]) => seven(3, x, y) !== eight(3, x, y))).toBe(true);
    expect(points.some(([x, y]) => seven(3, x, y) !== seven(0, x, y))).toBe(true);
  });
});
