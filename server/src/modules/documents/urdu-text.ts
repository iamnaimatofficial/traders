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

/** How far a line's ink reaches from the point it is drawn at, its right end on the baseline, in pixels. */
interface Ink {
  left: number;
  right: number;
  up: number;
  down: number;
}

/**
 * The ink of a line, found by drawing it. Skia's own figures cannot be used: it reports a line of
 * Nastaliq as shorter, and often narrower, than it draws, and a picture cut to those figures loses
 * the tops, tails and dots of its letters. Nastaliq also reaches past a word's ends, as an initial
 * meem does, so the advance is no guide either.
 */
function inkOf(line: string, font: string, px: number): Ink {
  const text = marked(line);
  // Room enough on every side: a long word climbs well above the line it sits on.
  const room = Math.ceil(px * 1.5);
  const base = Math.ceil(px * 4);
  const width = Math.ceil(probeFor(font).measureText(text).width) + 2 * room;
  const height = base + Math.ceil(px * 3);
  const at = width - room;
  const g = createCanvas(width, height).getContext('2d');
  g.font = font;
  g.direction = 'rtl';
  g.textAlign = 'right';
  g.fillText(text, at, base);
  const pixels = new Uint32Array(g.getImageData(0, 0, width, height).data.buffer);

  let [left, right, top, bottom] = [width, -1, height, -1];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (pixels[y * width + x] === 0) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      bottom = y;
    }
  }
  // Marks alone, with nothing to see.
  if (right < 0) return { left: 0, right: 0, up: 0, down: 0 };
  return { left: at - left, right: right + 1 - at, up: base - top, down: bottom + 1 - base };
}

/** Room either side of the ink, and above and below it, as shares of the pixel size. */
const SIDE = 0.08;
const PAD = 0.12;

/** Pixels to the em a width is measured at. The face scales evenly, so one measure serves every size. */
const MEASURED_AT = 40;
/** Widths found so far, in ems: a report asks for the same names again at each size it tries. */
const widths = new Map<string, number>();

/** How wide the text sets on one line, in points, its overhanging strokes and side room included. */
export function urduWidth(text: string, style: UrduStyle): number {
  registerFonts();
  const key = `${style.weight}|${text}`;
  let ems = widths.get(key);
  if (ems === undefined) {
    const ink = inkOf(text.trim(), fontAt(style, MEASURED_AT), MEASURED_AT);
    ems = (ink.left + ink.right) / MEASURED_AT + 2 * SIDE;
    if (widths.size >= 5000) widths.clear();
    widths.set(key, ems);
  }
  return ems * style.size;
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

  const inks = lines.map((line) => inkOf(line, font, px));
  const pad = px * PAD;
  const side = px * SIDE;
  const heights = inks.map((ink) => ink.up + ink.down + 2 * pad);
  // Sized to the ink, not the advance, so no stroke is cut on any side.
  const width = Math.max(...inks.map((ink) => ink.left + ink.right)) + 2 * side;
  const canvas = createCanvas(Math.max(1, Math.ceil(width)), Math.max(1, Math.ceil(heights.reduce((a, b) => a + b, 0))));
  const g = canvas.getContext('2d');
  g.font = font;
  g.direction = 'rtl';
  g.textAlign = 'right';
  g.fillStyle = style.color ?? '#000000';
  let top = 0;
  lines.forEach((line, index) => {
    const ink = inks[index]!;
    // On whole pixels, as it was measured, so the strokes fall just where they were found.
    g.fillText(marked(line), Math.floor(canvas.width - side - ink.right), Math.ceil(top + pad + ink.up));
    top += heights[index]!;
  });
  return { png: canvas.toBuffer('image/png'), width: canvas.width / scale, height: canvas.height / scale };
}
