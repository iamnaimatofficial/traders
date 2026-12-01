import { createRequire } from 'node:module';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';

/**
 * Urdu, set by Skia.
 *
 * pdfkit places glyphs one after another and cannot join Nastaliq's letters, and the standard
 * PDF faces do not carry them at all: Urdu handed to pdfkit prints as a row of wrong Latin
 * letters. A document that may print a name or a note in Urdu sets it here instead, as the
 * WhatsApp pictures do, and places the result on the page as an image of itself.
 */

/** Any letter of the Arabic script, which Urdu is written in. */
export const URDU = /\p{Script=Arabic}/u;

/** Text set as an image, sized in points. */
export interface Picture {
  png: Buffer;
  width: number;
  height: number;
}

export interface UrduStyle {
  /** In points. */
  size: number;
  weight: 400 | 600 | 700 | 800;
  color?: string;
}

const require = createRequire(import.meta.url);

/** Nastaliq for Urdu and Sora for the Latin inside it, for Skia; once per thread. */
let fontsReady = false;
function registerFonts(): void {
  if (fontsReady) return;
  for (const weight of [400, 600, 700] as const) {
    GlobalFonts.registerFromPath(
      require.resolve(`@fontsource/noto-nastaliq-urdu/files/noto-nastaliq-urdu-arabic-${weight}-normal.woff2`),
      'Noto Nastaliq Urdu',
    );
  }
  for (const weight of [400, 600, 700, 800] as const) {
    GlobalFonts.registerFromPath(require.resolve(`@fontsource/sora/files/sora-latin-${weight}-normal.woff2`), 'Sora');
  }
  fontsReady = true;
}

/** Between right-to-left marks, so a stray comma or space lands on the correct side. */
const marked = (line: string): string => `‏${line}‏`;

/** Nastaliq has no 800; the heaviest it has stands in. */
const fontAt = (style: UrduStyle, px: number): string =>
  `${Math.min(style.weight, 700)} ${px}px "Noto Nastaliq Urdu", "Sora"`;

/** A context to measure with, set right to left and aligned on the right, as the lines are drawn. */
function probeFor(font: string) {
  const probe = createCanvas(1, 1).getContext('2d');
  probe.font = font;
  probe.direction = 'rtl';
  probe.textAlign = 'right';
  return probe;
}

type Metrics = ReturnType<ReturnType<typeof probeFor>['measureText']>;

/**
 * The ink of a line either side of where it is aligned, its right end. Nastaliq reaches past a
 * word's ends — an initial meem sweeps out to the right of where its word begins — so a picture
 * sized to the advance alone cuts those strokes off.
 */
const inkRight = (m: Metrics): number => Math.max(0, m.actualBoundingBoxRight);
const inkLeft = (m: Metrics): number => Math.max(m.width, m.actualBoundingBoxLeft);
/** Room either side of the ink, as a share of the pixel size. */
const SIDE = 0.08;

/** How wide the text sets on one line, in points, its overhanging strokes included, without drawing it. */
export function urduWidth(text: string, style: UrduStyle): number {
  registerFonts();
  // Measured large and scaled down: at a few pixels to the em the metrics are rounded coarsely.
  const SCALE = 8;
  const px = style.size * SCALE;
  const m = probeFor(fontAt(style, px)).measureText(marked(text.trim()));
  return (inkLeft(m) + inkRight(m) + 2 * px * SIDE) / SCALE;
}

/**
 * Urdu set by Skia, wrapped to a width, each line right to left.
 *
 * `scale` is pixels to the point. The thermal slip uses 8, about 576 dots to the inch, past what
 * its printer can show; an office page needs half that, and a report of many Urdu names stays
 * small enough to send.
 */
export function urduPicture(text: string, style: UrduStyle, maxWidth: number, scale = 8): Picture {
  registerFonts();
  const px = style.size * scale;
  const font = fontAt(style, px);
  const probe = probeFor(font);
  const limit = maxWidth * scale;

  const lines: string[] = [];
  let current = '';
  for (const word of text.trim().split(/\s+/)) {
    const next = current ? `${current} ${word}` : word;
    if (current && probe.measureText(marked(next)).width > limit) {
      lines.push(current);
      current = word;
    } else current = next;
  }
  if (current) lines.push(current);

  const metrics = lines.map((line) => probe.measureText(marked(line)));
  const pad = px * 0.12;
  const side = px * SIDE;
  const heights = metrics.map((m) => m.actualBoundingBoxAscent + m.actualBoundingBoxDescent + 2 * pad);
  // Sized to the ink, not the advance, so no stroke is cut at either end.
  const width = Math.max(...metrics.map((m) => inkLeft(m) + inkRight(m))) + 2 * side;
  const canvas = createCanvas(Math.max(1, Math.ceil(width)), Math.max(1, Math.ceil(heights.reduce((a, b) => a + b, 0))));
  const g = canvas.getContext('2d');
  g.font = font;
  g.direction = 'rtl';
  g.textAlign = 'right';
  g.fillStyle = style.color ?? '#000000';
  let top = 0;
  lines.forEach((line, index) => {
    const m = metrics[index]!;
    g.fillText(marked(line), canvas.width - side - inkRight(m), top + pad + m.actualBoundingBoxAscent);
    top += heights[index]!;
  });
  return { png: canvas.toBuffer('image/png'), width: canvas.width / scale, height: canvas.height / scale };
}
