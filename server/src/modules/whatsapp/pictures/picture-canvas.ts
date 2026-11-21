import { createRequire } from 'node:module';
import { createCanvas, GlobalFonts, loadImage, Path2D } from '@napi-rs/canvas';
import type { Image, SKRSContext2D } from '@napi-rs/canvas';
import { openSync } from 'fontkit';
import type { Font } from 'fontkit';
import {
  COPY,
  currency,
  datePieces,
  greeting,
  heroLayout,
  lateTag,
  namePiece,
  paidLine,
  pictureAmount,
  receiptWhen,
  receivedLine,
  stampDate,
  stampRing,
  visitLines,
} from './picture-content.js';
import type { Piece, Pieces } from './picture-content.js';
import { fractalNoise } from './picture-noise.js';
import { isClear } from './picture.js';
import type { PictureSpec, ReminderPicture, ThanksPicture } from './picture.js';

/**
 * Draws a picture: the approved design, painted with Skia, with no browser.
 *
 * The design was approved as a web page, and this draws it the way Chrome drew that page,
 * checked part by part against Chrome's own pictures: every box within a tenth of a pixel,
 * every line of words within a pixel. Everything is laid out in the design's own units,
 * CSS pixels on a 360 x 450 page, and painted at three times that, so the picture is
 * 1080 x 1350, the portrait size WhatsApp shows whole. Lines are built by the browser's
 * rules (a font's ascent and descent each rounded, the leading above the text rounded down
 * to a pixel, the line grown to hold a Sora figure inside Urdu text), lengths are kept to
 * the browser's 64ths of a pixel, and text and boxes are set on whole pixels, as the
 * browser sets them. Figures are Sora's own equal-width digits, as the page set them.
 *
 * `layout` records where each part landed and `text` every line of words, which is what
 * the tests check. Text is drawn, never interpreted, so nothing in a customer's name can
 * change the picture. Runs in the worker thread (picture-worker.ts), never on the
 * server's own.
 */

const W = 360;
const H = 450;
const SCALE = 3;
const PAD = 22;
const LINE = W - 2 * PAD;
const JPEG_QUALITY = 90;

const C = {
  navy: '#13306F',
  navyDeep: '#0A1C46',
  muted: '#5D6679',
  gold: '#C9962E',
  goldHi: '#EBC966',
  goldSoft: '#E9D59A',
  em: '#04785A',
  emInk: '#0A8A5F',
  amber: '#8A5206',
  amberBg: '#FCEFD2',
  white: '#FFFFFF',
} as const;

// --- Fonts ---------------------------------------------------------------------------------

type Face = 'sora' | 'nastaliq';

const FAMILY: Record<Face, string> = { sora: 'Sora', nastaliq: 'Noto Nastaliq Urdu' };
/** Ascent and descent per em, as the fonts report them. */
const METRICS: Record<Face, { ascent: number; descent: number }> = {
  sora: { ascent: 0.97, descent: 0.29 },
  nastaliq: { ascent: 1.904, descent: 0.596 },
};

const FONT_FILES: { face: Face; weight: number; file: string }[] = [
  ...[400, 600, 700, 800].map((weight) => ({ face: 'sora' as const, weight, file: `@fontsource/sora/files/sora-latin-${weight}-normal.woff2` })),
  ...[400, 600, 700].map((weight) => ({
    face: 'nastaliq' as const,
    weight,
    file: `@fontsource/noto-nastaliq-urdu/files/noto-nastaliq-urdu-arabic-${weight}-normal.woff2`,
  })),
];

/** Sora by weight, opened for its equal-width figures, which the canvas cannot select. */
const tabularFonts = new Map<number, Font>();
let fontsReady = false;

/** Registers Sora and Noto Nastaliq Urdu from their npm packages, once per thread. */
export function registerPictureFonts(): void {
  if (fontsReady) return;
  const require = createRequire(import.meta.url);
  for (const { face, weight, file } of FONT_FILES) {
    const path = require.resolve(file);
    if (!GlobalFonts.registerFromPath(path, FAMILY[face])) throw new Error(`The picture font ${file} could not be loaded.`);
    if (face === 'sora') tabularFonts.set(weight, openSync(path) as Font);
  }
  fontsReady = true;
}

// --- Text ----------------------------------------------------------------------------------

interface TextStyle {
  size: number;
  weight: number;
  color: string;
  /**
   * The line's own font, which sets its height: the picture's language face unless the design
   * sets the line in Sora outright, as it does amounts and the avatar's initials in Urdu too.
   */
  face?: Face;
  /** A multiple of the size, or the font's own ascent and descent. */
  lineHeight: number | 'normal';
  /** In ems. Nastaliq takes it only at the spaces between words, as the browser keeps a word's letters joined. */
  letterSpacing?: number;
  /** Equal-width figures, as amounts and dates are set. */
  tabular?: boolean;
  /** How a `{ latin }` piece differs, in either language: the design sets names in a heavier Sora. */
  latin?: { weight?: number; color?: string };
  /** Space before the first `{ latin }` piece, in ems: Nastaliq's final letters sweep under the next word. */
  latinGap?: number;
}

interface Span {
  text: string;
  face: Face;
  size: number;
  weight: number;
  color: string;
  /** Letter-spacing, in pixels. */
  spacing: number;
  tabular: boolean;
  gapBefore: number;
  width: number;
}

export interface Line {
  spans: Span[];
  width: number;
  height: number;
  /** From the top of the line to its baseline. */
  baseline: number;
  rtl: boolean;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type Layout = Record<string, Box[]>;

const fontOf = (span: Pick<Span, 'face' | 'size' | 'weight'>): string =>
  span.face === 'sora'
    ? `${span.weight} ${span.size}px "${FAMILY.sora}", "${FAMILY.nastaliq}"`
    : `${span.weight} ${span.size}px "${FAMILY.nastaliq}", "${FAMILY.sora}"`;

const spaces = (text: string): number => text.split(' ').length - 1;

/**
 * The nearest whole number, halves up, as the browser rounds pixels. The project bans
 * Math.round in server code to keep floating point out of money; this is geometry and
 * colour, never money.
 */
// eslint-disable-next-line no-restricted-syntax
const nearest = (value: number): number => Math.round(value);

/** A length as the browser keeps it: in 64ths of a pixel, cut down to the 64th. */
const fixed = (value: number): number => Math.trunc(value * 64 + 1e-6) / 64;

/** A length shared out by the browser's flex layout, kept to the nearest 64th of a pixel. */
const shared = (value: number): number => nearest(value * 64) / 64;

/** Half a length, as the browser centres things: in 64ths of a pixel, the odd 64th dropped. */
const half = (value: number): number => Math.trunc(nearest(value * 64) / 2) / 64;

/**
 * A box as the browser paints it: its edges on whole pixels, so fills and borders are crisp.
 * A box more than half a pixel thin never snaps away to nothing.
 */
function snap(x: number, y: number, w: number, h: number): Box {
  const along = (start: number, length: number): [number, number] => {
    const from = nearest(start);
    const size = nearest(start + length) - from;
    return [from, size === 0 && length > 0.5 ? 1 : size];
  };
  const [left, width] = along(x, w);
  const [top, height] = along(y, h);
  return { x: left, y: top, w: width, h: height };
}

/** A font's content area as the browser takes it: ascent and descent each rounded to a pixel. */
function contentArea(face: Face, size: number): { ascent: number; descent: number } {
  return { ascent: nearest(METRICS[face].ascent * size), descent: nearest(METRICS[face].descent * size) };
}

/** Sets and measures the lines of one picture, in its language's direction. */
class Writer {
  private readonly glyphs = new Map<string, Path2D>();
  /** Every line drawn, in reading order: what the picture says. */
  readonly said: string[] = [];

  constructor(
    private readonly ctx: SKRSContext2D,
    readonly rtl: boolean,
  ) {}

  /** The pieces of a line as measured spans: Urdu text in Nastaliq, names and figures in Sora. */
  line(pieces: Pieces, style: TextStyle): Line {
    let latinSeen = false;
    const spans = pieces
      .filter((piece) => (typeof piece === 'string' ? piece : piece.latin).length > 0)
      .map((piece): Span => {
        const latin = typeof piece !== 'string';
        const face: Face = latin || !this.rtl ? 'sora' : 'nastaliq';
        const inUrdu = latin && this.rtl;
        const gapBefore = inUrdu && !latinSeen ? (style.latinGap ?? 0) * style.size : 0;
        if (inUrdu) latinSeen = true;
        const span: Span = {
          text: latin ? piece.latin : piece,
          face,
          size: style.size,
          weight: latin ? (style.latin?.weight ?? style.weight) : style.weight,
          color: latin ? (style.latin?.color ?? style.color) : style.color,
          spacing: (style.letterSpacing ?? 0) * style.size,
          tabular: face === 'sora' && style.tabular === true,
          gapBefore,
          width: 0,
        };
        span.width = this.measure(span);
        return span;
      });
    const { height, baseline } = this.lineBox(spans, style);
    const width = spans.reduce((sum, span) => sum + span.gapBefore + span.width, 0);
    return { spans, width, height, baseline, rtl: this.rtl };
  }

  private measure(span: Span): number {
    if (span.tabular) {
      const font = this.tabular(span.weight);
      const scale = span.size / font.unitsPerEm;
      const run = font.layout(span.text, ['tnum']);
      return run.positions.reduce((sum, position) => sum + position.xAdvance * scale + span.spacing, 0);
    }
    this.ctx.font = fontOf(span);
    if (span.face === 'nastaliq') return this.ctx.measureText(span.text).width + spaces(span.text) * span.spacing;
    this.ctx.letterSpacing = `${span.spacing}px`;
    const width = this.ctx.measureText(span.text).width;
    this.ctx.letterSpacing = '0px';
    return width;
  }

  /**
   * The line's height and baseline, as the browser builds them: the block's own font at its
   * line height, grown to hold any inline span (a Sora figure inside Urdu text sits lower).
   * The leading above the text is rounded down to a whole pixel, so every baseline falls on one.
   */
  private lineBox(spans: Span[], style: TextStyle): { height: number; baseline: number } {
    const boxes = [{ face: style.face ?? (this.rtl ? 'nastaliq' : 'sora'), size: style.size }, ...spans];
    let above = 0;
    let below = 0;
    for (const box of boxes) {
      const { ascent, descent } = contentArea(box.face, box.size);
      const height = style.lineHeight === 'normal' ? ascent + descent : fixed(style.lineHeight * box.size);
      const leading = Math.floor((height - ascent - descent) / 2);
      above = Math.max(above, ascent + leading);
      below = Math.max(below, height - ascent - leading);
    }
    return { height: above + below, baseline: above };
  }

  /** Shortens a line from its end until it fits, ending it with an ellipsis, as the browser does. */
  fit(pieces: Pieces, style: TextStyle, width: number): Line {
    let line = this.line(pieces, style);
    if (line.width <= width) return line;
    const chars = pieces.map((piece) => [...(typeof piece === 'string' ? piece : piece.latin)]);
    while (line.width > width && chars.some((piece) => piece.length > 0)) {
      const last = chars.findLastIndex((piece) => piece.length > 0);
      chars[last]?.pop();
      const cut = chars.slice(0, last + 1).map((piece, index): Piece => {
        const text = piece.join('').trimEnd() + (index === last ? '…' : '');
        return typeof pieces[index] === 'string' ? text : { latin: text };
      });
      line = this.line(cut, style);
    }
    return line;
  }

  /**
   * Draws a line with its top at `y`, aligned to the start, end or centre of the box from `x` of `width`.
   * The browser sets text on a whole pixel, rounding its top, so lines stay evenly spaced; so does this.
   */
  draw(line: Line, x: number, y: number, width: number, align: 'start' | 'end' | 'center'): Box {
    const left =
      align === 'center' ? x + (width - line.width) / 2 : (align === 'start') !== line.rtl ? x : x + width - line.width;
    const baseline = nearest(y) + line.baseline;
    this.said.push(line.spans.map((span) => span.text).join(''));
    // Right to left, the first span sits at the right end.
    let cursor = line.rtl ? left + line.width : left;
    for (const span of line.spans) {
      if (line.rtl) {
        cursor -= span.gapBefore + span.width;
        this.paint(span, cursor, baseline);
      } else {
        cursor += span.gapBefore;
        this.paint(span, cursor, baseline);
        cursor += span.width;
      }
    }
    return { x: left, y, w: line.width, h: line.height };
  }

  private paint(span: Span, left: number, baseline: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = span.color;
    if (span.tabular) {
      this.paintTabular(span, left, baseline);
      return;
    }
    ctx.font = fontOf(span);
    if (span.face === 'nastaliq') {
      ctx.direction = 'rtl';
      ctx.textAlign = 'right';
      // Skia's direction setting aligns the text but leaves its paragraph left to right, so a
      // space or a comma at either end of Urdu words lands on the wrong side. The words are
      // drawn between right-to-left marks, which take no room and keep a closing "،" on the
      // left, and without the spaces round them, moved in past the leading ones.
      const marked = (text: string): string => `‏${text}‏`;
      const space = ctx.measureText(' ').width + span.spacing;
      const words = span.text.trim();
      let right = left + span.width - (span.text.length - span.text.trimStart().length) * space;
      if (span.spacing === 0) {
        ctx.fillText(marked(words), right, baseline);
        return;
      }
      // Spaced, word by word: only the spaces between words take the letter-spacing.
      for (const word of words.split(' ')) {
        if (word) ctx.fillText(marked(word), right, baseline);
        right -= ctx.measureText(word).width + space;
      }
      return;
    }
    ctx.direction = 'ltr';
    ctx.textAlign = 'left';
    ctx.letterSpacing = `${span.spacing}px`;
    ctx.fillText(span.text, left, baseline);
    ctx.letterSpacing = '0px';
  }

  /** Sora with its equal-width figures, glyph by glyph from the font itself. */
  private paintTabular(span: Span, left: number, baseline: number): void {
    const font = this.tabular(span.weight);
    const scale = span.size / font.unitsPerEm;
    const run = font.layout(span.text, ['tnum']);
    let cursor = left;
    run.glyphs.forEach((glyph, index) => {
      const position = run.positions[index];
      if (!position) return;
      const key = `${span.weight}:${glyph.id}`;
      let path = this.glyphs.get(key);
      if (!path) {
        path = new Path2D(glyph.path.toSVG());
        this.glyphs.set(key, path);
      }
      this.ctx.save();
      this.ctx.translate(cursor + position.xOffset * scale, baseline - position.yOffset * scale);
      this.ctx.scale(scale, -scale);
      this.ctx.fill(path);
      this.ctx.restore();
      cursor += position.xAdvance * scale + span.spacing;
    });
  }

  private tabular(weight: number): Font {
    const font = tabularFonts.get(weight);
    if (!font) throw new Error(`Sora ${weight} is not loaded.`);
    return font;
  }
}

// --- The picture ---------------------------------------------------------------------------

export interface PaintedPicture {
  jpeg: Buffer;
  /** Where each part was drawn, by the name the design gives it. */
  layout: Layout;
  /** Every line of words drawn, each in reading order. */
  text: string[];
}

type Note = (name: string, box: Box) => void;

/** The picture as JPEG bytes, and where each part of it was drawn. */
export async function paintPicture(picture: PictureSpec): Promise<PaintedPicture> {
  registerPictureFonts();
  const canvas = createCanvas(W * SCALE, H * SCALE);
  const ctx = canvas.getContext('2d');
  ctx.scale(SCALE, SCALE);
  ctx.fillStyle = C.white;
  ctx.fillRect(0, 0, W, H);

  const layout: Layout = {};
  const note: Note = (name, box) => {
    (layout[name] ??= []).push(box);
  };
  const writer = new Writer(ctx, picture.language === 'ur');
  // Only a logo carried in the picture itself, as a data URL: drawing never fetches anything.
  const source = picture.business.logo;
  const logo = source?.startsWith('data:image/') ? await loadImage(source).catch(() => null) : null;

  const headBottom = paintHead(ctx, writer, picture, logo, note);
  paintRule(ctx, headBottom);
  note('.rule', { x: PAD, y: headBottom, w: LINE, h: 5 });

  const band = picture.kind === 'thanks' ? thanksBand(ctx, writer, picture) : reminderBand(ctx, writer, picture);
  const bandTop = H - band.height;
  const content = picture.kind === 'thanks' ? thanksContent(ctx, writer, picture, note) : reminderContent(ctx, writer, picture, note);
  paintBody(ctx, writer, picture, headBottom + 5, bandTop, content, note);
  band.paint(bandTop, note);
  note('.band', { x: 0, y: bandTop, w: W, h: band.height });

  return { jpeg: canvas.toBuffer('image/jpeg', JPEG_QUALITY), layout, text: writer.said };
}

// --- Head: the logo, and what the paper is with its date ----------------------------------

function paintHead(ctx: SKRSContext2D, writer: Writer, picture: PictureSpec, logo: Image | null, note: Note): number {
  const ur = writer.rtl;
  const copy = COPY[picture.language];
  const title = writer.line([picture.kind === 'thanks' ? copy.thanksDoc : copy.reminderDoc], {
    size: ur ? 13 : 11.5,
    weight: 600,
    color: C.navy,
    lineHeight: ur ? 1.9 : 'normal',
  });
  const brand = logo
    ? []
    : wrapWords(writer, picture.business.name, { size: 17, weight: 800, color: C.navy, face: 'sora', lineHeight: 'normal', letterSpacing: -0.02 }, 190);
  const boxWidth = logo ? Math.min((logo.width / logo.height) * 62, 170) : 0;
  const markWidth = logo ? boxWidth : Math.max(0, ...brand.map((line) => line.width));
  // Under the title: the date (and a receipt's time), then who received the money. Kept 12px clear of the mark.
  const room = LINE - markWidth - 12;
  const dates = dateLines(writer, picture, room);
  const received = receivedBy(writer, picture, room);
  const lines = received ? [...dates, received] : dates;
  const dateGap = ur ? 0 : 2;
  const docHeight = title.height + dateGap + lines.reduce((sum, line) => sum + line.height, 0);
  const docWidth = Math.max(title.width, ...lines.map((line) => line.width));
  const markHeight = logo ? 62 : brand.reduce((sum, line) => sum + line.height, 0);
  const row = Math.max(markHeight, docHeight);
  const top = 16;

  if (logo) {
    const scale = Math.min(boxWidth / logo.width, 62 / logo.height);
    const width = logo.width * scale;
    const height = logo.height * scale;
    const boxX = ur ? W - PAD - boxWidth : PAD;
    // Contained against the outer edge, centred top to bottom; multiplied so a white backing melts into the paper.
    const place = snap(ur ? boxX + boxWidth - width : boxX, top + (row - height) / 2, width, height);
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.drawImage(logo, place.x, place.y, place.w, place.h);
    ctx.restore();
    note('.logo', { x: boxX, y: top + half(row - 62), w: boxWidth, h: 62 });
  } else {
    const brandWidth = Math.max(...brand.map((line) => line.width));
    let y = top + half(row - markHeight);
    for (const line of brand) {
      note('.brand', writer.draw(line, ur ? W - PAD - brandWidth : PAD, y, brandWidth, 'start'));
      y += line.height;
    }
  }

  // The document block sits against the other edge: right in English, left in Urdu.
  const docX = ur ? PAD : W - PAD - docWidth;
  const docTop = top + half(row - docHeight);
  note('.doc .t', writer.draw(title, docX, docTop, docWidth, 'end'));
  let lineTop = docTop + title.height + dateGap;
  for (const line of dates) {
    note('.doc .d', writer.draw(line, docX, lineTop, docWidth, 'end'));
    lineTop += line.height;
  }
  if (received) note('.doc .r', writer.draw(received, docX, lineTop, docWidth, 'end'));
  return top + row + 12;
}

/** The letterhead's small print: muted, in the picture's face, figures of equal width. */
const smallPrint = (ur: boolean): TextStyle => ({ size: ur ? 10.5 : 10, weight: 400, color: C.muted, lineHeight: ur ? 1.6 : 'normal', tabular: true });

/**
 * The paper's date: the day a reminder goes, or the day and time a payment was made. Both on
 * one line where they fit beside the logo; otherwise the time takes a line of its own.
 */
function dateLines(writer: Writer, picture: PictureSpec, room: number): Line[] {
  const style = smallPrint(writer.rtl);
  if (picture.kind !== 'thanks') return [writer.line(datePieces(picture.today, picture.language), style)];
  const when = receiptWhen(picture);
  const both = writer.line(when.both, style);
  return both.width <= room ? [both] : [writer.line(when.date, style), writer.line(when.time, style)];
}

/**
 * Who received a payment, under its date and time, their name set apart as the greeting sets
 * one. In Urdu the line is set close, so the letterhead stays the logo's height.
 */
function receivedBy(writer: Writer, picture: PictureSpec, room: number): Line | null {
  const pieces = picture.kind === 'thanks' ? receivedLine(picture) : null;
  if (!pieces) return null;
  const ur = writer.rtl;
  const style: TextStyle = { ...smallPrint(ur), lineHeight: ur ? 1.25 : 'normal', tabular: false, latin: { weight: 600, color: C.navy } };
  return writer.fit(pieces, style, room);
}

/** Words wrapped to a width, for the shop's name where there is no logo: a name in Latin letters stays in Sora. */
function wrapWords(writer: Writer, text: string, style: TextStyle, width: number): Line[] {
  const language = writer.rtl ? 'ur' : 'en';
  const set = (words: string): Line => writer.line([namePiece(words, language)], style);
  const lines: Line[] = [];
  let current = '';
  for (const word of text.trim().split(/\s+/)) {
    const next = current ? `${current} ${word}` : word;
    if (current && set(next).width > width) {
      lines.push(set(current));
      current = word;
    } else current = next;
  }
  if (current) lines.push(set(current));
  return lines;
}

/** The gold rule under the letterhead. */
function paintRule(ctx: SKRSContext2D, y: number): void {
  const gold = ctx.createLinearGradient(PAD, 0, W - PAD, 0);
  gold.addColorStop(0, C.gold);
  gold.addColorStop(0.5, C.goldHi);
  gold.addColorStop(1, C.gold);
  ctx.fillStyle = gold;
  const rule = snap(PAD, y, LINE, 2);
  ctx.fillRect(rule.x, rule.y, rule.w, rule.h);
}

// --- Body: the greeting, the title, and the amount on its security print -------------------

/** What sits on the panel: its height, and how to paint it with its top at a given point. */
interface PanelContent {
  height: number;
  paint: (top: number) => void;
}

/** The greeting and title, then the panel filling what is left, its content centred on it. */
function paintBody(
  ctx: SKRSContext2D,
  writer: Writer,
  picture: PictureSpec,
  top: number,
  bottom: number,
  content: PanelContent,
  note: Note,
): void {
  const ur = writer.rtl;
  const copy = COPY[picture.language];
  const hello = writer.fit(
    greeting(picture.customer, picture.language, picture.kind),
    {
      size: ur ? 12.5 : 12,
      weight: 400,
      color: C.muted,
      lineHeight: ur ? 2 : 'normal',
      latin: { weight: 600, color: C.navy },
      latinGap: ur ? 0.35 : 0,
    },
    LINE,
  );
  const title = writer.line([picture.kind === 'thanks' ? copy.thanksTitle : copy.reminderTitle], {
    size: ur ? 22 : 21,
    weight: 700,
    color: C.navy,
    lineHeight: ur ? 1.75 : 1.22,
    letterSpacing: -0.015,
  });
  const titleGap = ur ? 0 : 2;
  const panelGap = ur ? 8 : 14;
  const [padTop, padBottom] = ur ? [7, 9] : [11, 12];
  // The design's .75px borders: the browser lays out and paints a border thinner than a pixel as one pixel.
  const border = 1;

  // The space above and below gives way first when the band runs tall; the panel takes the rest.
  const above = hello.height + titleGap + title.height + panelGap;
  const panelContent = 2 * border + padTop + content.height + padBottom;
  const free = bottom - top - above - panelContent;
  const [spaceTop, spaceBottom] =
    free >= 31 ? [15, 16] : [Math.max(0, shared((free * 15) / 31)), Math.max(0, shared((free * 16) / 31))];
  const helloTop = top + spaceTop;
  note('.hello', writer.draw(hello, PAD, helloTop, LINE, 'start'));
  note('.title', writer.draw(title, PAD, helloTop + hello.height + titleGap, LINE, 'start'));

  const panelTop = helloTop + above;
  const panelHeight = Math.max(panelContent, bottom - spaceBottom - panelTop);
  paintSecurityPrint(ctx, panelTop, panelHeight);
  note('.sec', { x: 0, y: panelTop, w: W, h: panelHeight });
  const contentTop = panelTop + border + padTop + half(panelHeight - panelContent);
  note('.sec-in', { x: PAD, y: contentTop, w: LINE, h: content.height });
  content.paint(contentTop);
}

/**
 * The panel the amount sits on: fine rings over cream, as a cheque's amount is printed.
 * The design draws them as two repeating radial gradients, 0.6px of colour every 5px, from
 * just off the corners of the panel inside its borders, the gold ones over the navy ones.
 */
function paintSecurityPrint(ctx: SKRSContext2D, top: number, tall: number): void {
  const { y, h: height } = snap(0, top, W, tall);
  // The gradients are laid out on the panel inside its one-pixel borders.
  const inside = { top: y + 1, height: height - 2 };
  const paper = ctx.createLinearGradient(0, inside.top, 0, inside.top + inside.height);
  paper.addColorStop(0, '#FCF9F0');
  paper.addColorStop(1, '#FFFFFF');
  ctx.fillStyle = paper;
  ctx.fillRect(0, y, W, height);

  // Ring by pixel, as the browser fills a gradient: each pixel takes the colour at its centre,
  // so the rings have the browser's crisp steps rather than smoothed edges.
  const rings = [
    { x: W, y: inside.top - inside.height * 0.2, rgb: [19, 48, 111], alpha: 0.07 },
    { x: 0, y: inside.top + inside.height * 1.2, rgb: [201, 150, 46], alpha: 0.16 },
  ] as const;
  const firstRow = y * SCALE;
  const image = ctx.getImageData(0, firstRow, W * SCALE, height * SCALE);
  const { data } = image;
  for (let row = 0; row < height * SCALE; row++) {
    const cy = (firstRow + row + 0.5) / SCALE;
    for (let column = 0; column < W * SCALE; column++) {
      const cx = (column + 0.5) / SCALE;
      const index = (row * W * SCALE + column) * 4;
      for (const ring of rings) {
        const dx = cx - ring.x;
        const dy = cy - ring.y;
        if (Math.sqrt(dx * dx + dy * dy) % 5 < 4.4) continue;
        for (let channel = 0; channel < 3; channel++) {
          const under = data[index + channel]!;
          data[index + channel] = nearest(under + (ring.rgb[channel]! - under) * ring.alpha);
        }
      }
    }
  }
  ctx.putImageData(image, 0, firstRow);
  ctx.fillStyle = C.goldSoft;
  ctx.fillRect(0, y, W, 1);
  ctx.fillRect(0, y + height - 1, W, 1);
}

/** The amount and its currency: the figure in Sora ExtraBold, the currency beside it at its top. */
function hero(writer: Writer, picture: PictureSpec, size: number, color: string): { height: number; paint: (top: number, note: Note) => void } {
  const ur = writer.rtl;
  const figure = pictureAmount(picture.amount);
  const amount = writer.line([ur ? { latin: figure } : figure], {
    size,
    weight: 800,
    color,
    face: 'sora',
    lineHeight: 1,
    letterSpacing: -0.04,
    tabular: true,
  });
  // SemiBold in both languages: the Urdu currency keeps the English one's weight.
  const cur = writer.line([currency(picture)], { size: ur ? 18 : 16, weight: 600, color, lineHeight: 'normal' });
  const curTop = fixed(size * (ur ? 0.077 : 0.135));
  return {
    height: Math.max(amount.height, curTop + cur.height),
    paint: (top, note) => {
      // Right to left, the figure sits on the right and the currency to its left.
      const amountX = ur ? W - PAD - amount.width : PAD + cur.width + 5;
      const curX = ur ? amountX - 5 - cur.width : PAD;
      note('.amt', writer.draw(amount, amountX, top, amount.width, 'start'));
      note('.cur', writer.draw(cur, curX, top + curTop, cur.width, 'start'));
    },
  };
}

function thanksContent(ctx: SKRSContext2D, writer: Writer, picture: ThanksPicture, note: Note): PanelContent {
  const ur = writer.rtl;
  const label = writer.line([COPY[picture.language].received], { size: ur ? 11.5 : 10.5, weight: 400, color: C.muted, lineHeight: ur ? 1.9 : 'normal' });
  const layout = heroLayout(pictureAmount(picture.amount), picture.language, true);
  const amount = hero(writer, picture, layout.size, C.em);
  const meta = writer.fit(paidLine(picture), { size: ur ? 11 : 10.5, weight: 400, color: C.muted, lineHeight: ur ? 1.9 : 'normal' }, LINE);
  const metaGap = ur ? 0 : 6;
  return {
    height: label.height + 2 + amount.height + metaGap + meta.height,
    paint: (top) => {
      note('.lbl', writer.draw(label, PAD, top, LINE, 'start'));
      amount.paint(top + label.height + 2, note);
      note('.meta', writer.draw(meta, PAD, top + label.height + 2 + amount.height + metaGap, LINE, 'start'));
      paintStamp(ctx, writer, picture, layout.stamp === 'small', top, note);
    },
  };
}

function reminderContent(ctx: SKRSContext2D, writer: Writer, picture: ReminderPicture, note: Note): PanelContent {
  const ur = writer.rtl;
  const label = writer.line([COPY[picture.language].open], { size: ur ? 11.5 : 10.5, weight: 400, color: C.muted, lineHeight: ur ? 1.9 : 'normal' });
  const amount = hero(writer, picture, heroLayout(pictureAmount(picture.amount), picture.language, false).size, C.navy);
  const pieces = lateTag(picture);
  const tag = pieces ? writer.line(pieces, { size: ur ? 10.5 : 10, weight: 600, color: C.amber, lineHeight: ur ? 1.85 : 'normal' }) : null;
  const tagPad = ur ? 0 : 4;
  const tagHeight = tag ? tag.height + 2 * tagPad : 0;
  // The pill is inline, so it sits on a line of the panel's own text, 16px in the language's
  // face, aligned by its baseline, which is the clock's foot. Nastaliq's taller line puts it lower.
  const strut = contentArea(ur ? 'nastaliq' : 'sora', 16);
  const tagAbove = (tagHeight - 11) / 2 + 11;
  const lineAbove = Math.max(strut.ascent, tagAbove + 8);
  const tagLine = lineAbove + Math.max(strut.descent, tagHeight - tagAbove);
  return {
    height: label.height + 2 + amount.height + (tag ? tagLine : 0),
    paint: (top) => {
      note('.lbl', writer.draw(label, PAD, top, LINE, 'start'));
      amount.paint(top + label.height + 2, note);
      if (!tag) return;
      // A pill: the clock, then the words. In Urdu the clock is on the right.
      const tagTop = top + label.height + 2 + amount.height + lineAbove - tagAbove;
      const [iconSide, textSide] = ur ? [9, 10] : [9, 10];
      const width = iconSide + 11 + 6 + tag.width + textSide;
      const x = ur ? W - PAD - width : PAD;
      const pill = snap(x, tagTop, width, tagHeight);
      ctx.fillStyle = C.amberBg;
      ctx.beginPath();
      ctx.roundRect(pill.x, pill.y, pill.w, pill.h, pill.h / 2);
      ctx.fill();
      ctx.lineWidth = 0.75;
      ctx.strokeStyle = 'rgba(138,82,6,.18)';
      ctx.beginPath();
      ctx.roundRect(pill.x + 0.375, pill.y + 0.375, pill.w - 0.75, pill.h - 0.75, (pill.h - 0.75) / 2);
      ctx.stroke();
      const iconX = ur ? x + width - iconSide - 11 : x + iconSide;
      icon(ctx, CLOCK, iconX, tagTop + half(tagHeight - 11), 11, C.amber, 2.2);
      writer.draw(tag, ur ? iconX - 6 - tag.width : iconX + 11 + 6, tagTop + tagPad, tag.width, 'start');
      note('.tag', { x, y: tagTop, w: width, h: tagHeight });
    },
  };
}

// --- The stamp -----------------------------------------------------------------------------

/**
 * The shop's rubber stamp over the amount received: three rings, the shop's name round the
 * ring, "received" and the date in the middle, worn by an ink texture and turned a little,
 * as a stamp lands. Drawn on its own small canvas, then placed against the amount.
 */
function paintStamp(ctx: SKRSContext2D, writer: Writer, picture: ThanksPicture, small: boolean, contentTop: number, note: Note): void {
  const ur = picture.language === 'ur';
  writer.said.push(stampRing(picture.business.name), COPY[picture.language].stamp, stampDate(picture.paidOn));
  const size = small ? 86 : 104;
  const x = ur ? PAD - 21 : W - PAD + 21 - size;
  const y = contentTop + (ur ? (small ? -21 : -15) : small ? -25 : -19);
  const pixels = nearest(size * SCALE);
  const layer = createCanvas(pixels, pixels);
  const g = layer.getContext('2d');
  g.scale(pixels / 120, pixels / 120);
  g.strokeStyle = C.emInk;
  g.fillStyle = C.emInk;

  for (const [radius, width] of [
    [57, 2.6],
    [53.2, 0.9],
    [33, 1.3],
  ] as const) {
    g.lineWidth = width;
    g.beginPath();
    g.arc(60, 60, radius, 0, Math.PI * 2);
    g.stroke();
  }
  ringText(g, stampRing(picture.business.name));

  g.textAlign = 'center';
  if (ur) {
    g.direction = 'rtl';
    g.font = `700 15px "${FAMILY.nastaliq}"`;
    g.fillText(COPY.ur.stamp, 60, 61);
  } else {
    g.direction = 'ltr';
    g.font = `800 11.5px "${FAMILY.sora}"`;
    g.letterSpacing = '0.5px';
    // Letter-spacing trails the last letter too; centring on the letters alone means shifting by half of it.
    g.fillText(COPY.en.stamp, 60 + 0.25, 57);
    g.letterSpacing = '0px';
  }
  g.lineWidth = 0.9;
  g.beginPath();
  g.moveTo(41, ur ? 66 : 62.5);
  g.lineTo(79, ur ? 66 : 62.5);
  g.stroke();
  g.direction = 'ltr';
  g.font = `600 8px "${FAMILY.sora}"`;
  g.fillText(stampDate(picture.paidOn), 60, ur ? 76 : 73);

  wearInk(g, pixels);

  ctx.save();
  ctx.globalAlpha = 0.9;
  ctx.translate(x + size / 2, y + size / 2);
  ctx.rotate(((ur ? 11 : -13) * Math.PI) / 180);
  ctx.drawImage(layer, -size / 2, -size / 2, size, size);
  ctx.restore();
  note('.stamp', { x, y, w: size, h: size });
}

/**
 * The ring: the words run clockwise from the left, round a circle of radius 43, spread to
 * 266 units as the design's text path set them, each letter upright to the ring. A star is
 * drawn rather than set, so it never depends on a font that has one.
 */
function ringText(g: SKRSContext2D, text: string): void {
  g.font = `700 8.6px "${FAMILY.sora}"`;
  g.textAlign = 'left';
  g.direction = 'ltr';
  const chars = [...text];
  const widths = chars.map((char) => (char === '★' ? 8.6 * 0.83 : g.measureText(char).width));
  const spacing = (266 - widths.reduce((sum, width) => sum + width, 0)) / Math.max(1, chars.length - 1);
  let along = 0;
  chars.forEach((char, index) => {
    const width = widths[index] ?? 0;
    const angle = Math.PI + (along + width / 2) / 43;
    g.save();
    g.translate(60 + 43 * Math.cos(angle), 60 + 43 * Math.sin(angle));
    g.rotate(angle + Math.PI / 2);
    if (char === '★') star(g, 0, -2.9, 3.1);
    else if (char !== ' ') g.fillText(char, -width / 2, 0);
    g.restore();
    along += width + spacing;
  });
}

function star(g: SKRSContext2D, cx: number, cy: number, outer: number): void {
  const inner = outer * 0.42;
  g.beginPath();
  for (let point = 0; point < 10; point++) {
    const radius = point % 2 === 0 ? outer : inner;
    const angle = -Math.PI / 2 + (point * Math.PI) / 5;
    g.lineTo(cx + radius * Math.cos(angle), cy + radius * Math.sin(angle));
  }
  g.closePath();
  g.fill();
}

/** The design's ink filter: feTurbulence fractal noise, frequency 1.1 over two octaves, seed 7. */
const INK = fractalNoise(7, 1.1, 2);

/**
 * Rubber-stamp ink: the design's filter, exactly. Its noise's alpha thins the ink to
 * 1.55 - 1.5 x noise, so a real stamp's uneven pressure shows the same on every picture.
 * The browser samples the noise at each pixel's centre in the stamp's own units, half a unit
 * on, as the filter's older WebKit form did; so does this, which keeps every speck in place.
 */
function wearInk(g: SKRSContext2D, pixels: number): void {
  const image = g.getImageData(0, 0, pixels, pixels);
  const scale = pixels / 120;
  for (let py = 0; py < pixels; py++) {
    for (let px = 0; px < pixels; px++) {
      const index = (py * pixels + px) * 4 + 3;
      const alpha = image.data[index] ?? 0;
      if (alpha === 0) continue;
      const noise = INK(3, (px + 0.5) / scale + 0.5, (py + 0.5) / scale + 0.5);
      image.data[index] = alpha * Math.min(1, Math.max(0, 1.55 - 1.5 * noise));
    }
  }
  g.putImageData(image, 0, 0);
}

// --- The band ------------------------------------------------------------------------------

interface Band {
  height: number;
  paint: (top: number, note: Note) => void;
}

/** The band's colour: navy lit from the reading side's corner, or green when the account is clear; a gold edge on top. */
function paintBandGround(ctx: SKRSContext2D, from: number, tall: number, ur: boolean, clear: boolean): void {
  const { y: top, h: height } = snap(0, from, W, tall);
  const rx = W * 1.2;
  const ry = (height - 2) * 1.4;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, top, W, height);
  ctx.clip();
  ctx.translate(clear || !ur ? 0 : W, top + 2);
  ctx.scale(rx / ry, 1);
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, ry);
  const stops: [number, string][] = clear
    ? [
        [0, '#0BA578'],
        [0.45, '#078561'],
        [1, '#05543F'],
      ]
    : [
        [0, '#1A3E8A'],
        [0.38, C.navy],
        [1, C.navyDeep],
      ];
  for (const [at, color] of stops) glow.addColorStop(at, color);
  ctx.fillStyle = glow;
  ctx.fillRect(-W * 2, -10, W * 4, height + 20);
  ctx.restore();
  ctx.fillStyle = C.gold;
  ctx.fillRect(0, top, W, 2);
}

/** The band's thin rule and its closing line. */
function bandFoot(writer: Writer, sign: string, color: string): { height: number; paint: (ctx: SKRSContext2D, y: number, note: Note) => void } {
  const ur = writer.rtl;
  const [ruleTop, ruleBottom] = ur ? [8, 4] : [11, 9];
  const line = writer.line([sign], { size: ur ? 11.5 : 10.5, weight: 400, color, lineHeight: ur ? 1.9 : 'normal' });
  return {
    height: ruleTop + 0.75 + ruleBottom + line.height,
    paint: (ctx, y, note) => {
      ctx.fillStyle = 'rgba(255,255,255,.16)';
      const rule = snap(PAD, y + ruleTop, LINE, 0.75);
      ctx.fillRect(rule.x, rule.y, rule.w, rule.h);
      note('.band-rule', { x: PAD, y: y + ruleTop, w: LINE, h: 0.75 });
      note('.sign', writer.draw(line, PAD, y + ruleTop + 0.75 + ruleBottom, LINE, 'start'));
    },
  };
}

function thanksBand(ctx: SKRSContext2D, writer: Writer, picture: ThanksPicture): Band {
  const ur = writer.rtl;
  const copy = COPY[picture.language];
  const [padTop, padBottom] = ur ? [10, 10] : [14, 13];
  const foot = bandFoot(writer, copy.thanksSign, 'rgba(255,255,255,.82)');
  const label = (text: string, size: number, color: string): Line =>
    writer.line([text], { size, weight: 400, color, lineHeight: ur ? 1.8 : 'normal' });

  if (isClear(picture)) {
    const heading = writer.line([copy.clear], { size: 16, weight: 700, color: C.white, lineHeight: ur ? 1.9 : 'normal', letterSpacing: -0.01 });
    const sub = label(copy.clearNote, ur ? 11.5 : 10.5, 'rgba(255,255,255,.72)');
    const texts = heading.height + sub.height;
    const row = Math.max(34, texts);
    const height = 2 + padTop + row + foot.height + padBottom;
    return {
      height,
      paint: (top, note) => {
        paintBandGround(ctx, top, height, ur, true);
        const y = top + 2 + padTop;
        const tickX = ur ? W - PAD - 34 : PAD;
        const tickY = y + half(row - 34);
        const disc = snap(tickX, tickY, 34, 34);
        circle(ctx, disc.x + disc.w / 2, disc.y + disc.h / 2, disc.w / 2, 'rgba(255,255,255,.16)');
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(255,255,255,.25)';
        ctx.beginPath();
        ctx.arc(disc.x + disc.w / 2, disc.y + disc.h / 2, disc.w / 2 - 0.5, 0, Math.PI * 2);
        ctx.stroke();
        icon(ctx, TICK, tickX + 8.5, tickY + 8.5, 17, C.white, 2.6);
        note('.tick', { x: tickX, y: tickY, w: 34, h: 34 });
        const textWidth = Math.max(heading.width, sub.width);
        const textX = ur ? tickX - 12 - textWidth : tickX + 34 + 12;
        const textY = y + half(row - texts);
        note('.ct', writer.draw(heading, textX, textY, textWidth, 'start'));
        note('.clear-row .k', writer.draw(sub, textX, textY + heading.height, textWidth, 'start'));
        note('.clear-row', { x: PAD, y, w: LINE, h: row });
        foot.paint(ctx, y + row, note);
      },
    };
  }

  const remaining = label(copy.remaining, ur ? 11.5 : 10.5, 'rgba(255,255,255,.72)');
  const cur = currency(picture);
  const figure = pictureAmount(picture.balance);
  // The balance: "Rs 55,576" with a small "Rs"; in Urdu the figure, a space, then a small "روپے" to its left.
  // Beside Urdu, the browser takes the figure as part of the Urdu text, which is never letter-spaced except
  // at its spaces: the figure keeps its natural spacing there, and only the space after it is tightened.
  const valueStyle: TextStyle = { size: 28, weight: 700, color: C.white, face: 'sora', lineHeight: 1.1, letterSpacing: -0.025, tabular: true };
  const value = writer.line([ur ? { latin: figure } : figure], ur ? { ...valueStyle, letterSpacing: 0 } : valueStyle);
  const space = ur ? writer.line([{ latin: ' ' }], valueStyle).width : 0;
  // The small currency keeps the figure's tightened spacing, in pixels, and is SemiBold in both languages.
  const smallSize = ur ? 15 : 13;
  const small = writer.line([cur], { size: smallSize, weight: 600, color: C.white, lineHeight: 1.1, letterSpacing: (-0.025 * 28) / smallSize });
  const valueWidth = value.width + small.width + (ur ? space : 3);
  const main = { width: Math.max(remaining.width, valueWidth), height: remaining.height + value.height };

  const side =
    picture.before === null
      ? null
      : {
          label: label(copy.before, ur ? 10.5 : 9.5, C.goldHi),
          value: writer.line([ur ? { latin: pictureAmount(picture.before) } : `${cur} ${pictureAmount(picture.before)}`], {
            size: 13,
            weight: 600,
            color: 'rgba(255,255,255,.88)',
            face: 'sora',
            lineHeight: 1.3,
            tabular: true,
          }),
        };
  const sideGap = ur ? 4 : 0;
  const sideHeight = side ? side.label.height + sideGap + side.value.height + 3 : 0;
  const sideWidth = side ? Math.max(side.label.width, side.value.width) : 0;
  // Side by side where they fit; a very large balance sends "before" to its own line.
  const wraps = side !== null && main.width + 12 + sideWidth > LINE;
  const row = wraps ? main.height + 6 + sideHeight : Math.max(main.height, sideHeight);
  const height = 2 + padTop + row + foot.height + padBottom;

  return {
    height,
    paint: (top, note) => {
      paintBandGround(ctx, top, height, ur, false);
      const y = top + 2 + padTop;
      const mainY = wraps ? y : y + row - main.height;
      writer.draw(remaining, ur ? W - PAD - main.width : PAD, mainY, main.width, 'start');
      const valueY = mainY + remaining.height;
      const smallY = valueY + value.baseline - small.baseline;
      if (ur) {
        writer.draw(value, W - PAD - value.width, valueY, value.width, 'start');
        writer.draw(small, W - PAD - value.width - space - small.width, smallY, small.width, 'start');
      } else {
        writer.draw(small, PAD, smallY, small.width, 'start');
        writer.draw(value, PAD + small.width + 3, valueY, value.width, 'start');
      }
      note('.v', { x: ur ? W - PAD - valueWidth : PAD, y: valueY, w: valueWidth, h: value.height });
      if (side) {
        const sideY = wraps ? y + main.height + 6 : y + row - sideHeight;
        const sideX = ur ? PAD : W - PAD - sideWidth;
        note('.side', { x: sideX, y: sideY, w: sideWidth, h: sideHeight });
        writer.draw(side.label, sideX, sideY, sideWidth, 'end');
        note('.side .s', writer.draw(side.value, sideX, sideY + side.label.height + sideGap, sideWidth, 'end'));
      }
      note('.split', { x: PAD, y, w: LINE, h: row });
      foot.paint(ctx, y + row, note);
    },
  };
}

function reminderBand(ctx: SKRSContext2D, writer: Writer, picture: ReminderPicture): Band {
  const ur = writer.rtl;
  const [padTop, padBottom] = ur ? [10, 10] : [14, 13];
  const foot = bandFoot(writer, COPY[picture.language].reminderSign, C.goldHi);
  const visit = visitLines(picture);
  const nameLines = balance(writer, visit.name, { size: ur ? 12.5 : 13, weight: 600, color: C.white, lineHeight: ur ? 1.9 : 'normal', latin: { color: C.white } }, LINE - 38 - 12);
  const visitNote = visit.note
    ? writer.line([visit.note], { size: ur ? 11 : 10.5, weight: 400, color: 'rgba(255,255,255,.75)', lineHeight: ur ? 1.8 : 'normal' })
    : null;
  const noteGap = visitNote && !ur ? 1 : 0;
  const texts = nameLines.reduce((sum, line) => sum + line.height, 0) + (visitNote ? noteGap + visitNote.height : 0);
  const row = Math.max(38, texts);
  const height = 2 + padTop + row + foot.height + padBottom;

  return {
    height,
    paint: (top, note) => {
      paintBandGround(ctx, top, height, ur, false);
      const y = top + 2 + padTop;
      const avX = ur ? W - PAD - 38 : PAD;
      const avY = y + half(row - 38);
      // The avatar: white, ringed in the band's navy and then gold.
      const disc = snap(avX, avY, 38, 38);
      const [cx, cy, r] = [disc.x + disc.w / 2, disc.y + disc.h / 2, disc.w / 2];
      circle(ctx, cx, cy, r + 3.5, C.gold);
      circle(ctx, cx, cy, r + 2, C.navyDeep);
      circle(ctx, cx, cy, r, C.white);
      if (visit.initials) {
        const initials = writer.line([ur ? { latin: visit.initials } : visit.initials], {
          size: 12.5,
          weight: 700,
          color: C.navy,
          face: 'sora',
          lineHeight: 'normal',
        });
        writer.draw(initials, avX, avY + half(38 - initials.height), 38, 'center');
      } else icon(ctx, PERSON, avX + 10.5, avY + 10.5, 17, C.navy, 2);
      note('.av', { x: avX, y: avY, w: 38, h: 38 });

      const textWidth = Math.max(...nameLines.map((line) => line.width), visitNote?.width ?? 0);
      const textX = ur ? avX - 12 - textWidth : avX + 38 + 12;
      let textY = y + half(row - texts);
      const nameTop = textY;
      for (const line of nameLines) {
        writer.draw(line, textX, textY, textWidth, 'start');
        textY += line.height;
      }
      note('.bn', { x: textX, y: nameTop, w: textWidth, h: textY - nameTop });
      if (visitNote) note('.bs', writer.draw(visitNote, textX, textY + noteGap, textWidth, 'start'));
      note('.booker', { x: PAD, y, w: LINE, h: row });
      foot.paint(ctx, y + row, note);
    },
  };
}

/**
 * The booker's line, on one line where it fits and otherwise on two of even length, as the
 * design balances it. A line mixing scripts, in Urdu, is set a little smaller instead.
 */
function balance(writer: Writer, pieces: Pieces, style: TextStyle, width: number): Line[] {
  const whole = writer.line(pieces, style);
  if (whole.width <= width) return [whole];
  const [only] = pieces;
  if (writer.rtl || pieces.length !== 1 || typeof only !== 'string') {
    let line = whole;
    for (let size = style.size - 0.5; line.width > width && size >= style.size * 0.7; size -= 0.5) {
      line = writer.line(pieces, { ...style, size });
    }
    return [line];
  }
  const words = only.split(' ');
  let best: Line[] = [whole];
  let narrowest = Infinity;
  for (let split = 1; split < words.length; split++) {
    const first = writer.line([words.slice(0, split).join(' ')], style);
    const second = writer.line([words.slice(split).join(' ')], style);
    const widest = Math.max(first.width, second.width);
    if (widest <= width && widest < narrowest) {
      best = [first, second];
      narrowest = widest;
    }
  }
  return best;
}

// --- Small shapes --------------------------------------------------------------------------

/** The design's line icons, on their 24-unit grid. */
const CLOCK = ['M12 3a9 9 0 1 0 0.0001 0', 'M12 7v5l3 2'];
const TICK = ['M5 12.5l4.2 4.2L19 7'];
const PERSON = ['M12 4a4 4 0 1 0 0.0001 0', 'M4 20c1.6-3.6 4.4-5.4 8-5.4s6.4 1.8 8 5.4'];

/** A 24-unit icon drawn at `size`, its box snapped to whole pixels as the browser places an inline SVG. */
function icon(ctx: SKRSContext2D, paths: string[], x: number, y: number, size: number, color: string, stroke: number): void {
  const box = snap(x, y, size, size);
  ctx.save();
  ctx.translate(box.x, box.y);
  ctx.scale(box.w / 24, box.h / 24);
  ctx.strokeStyle = color;
  ctx.lineWidth = stroke;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const path of paths) ctx.stroke(new Path2D(path));
  ctx.restore();
}

function circle(ctx: SKRSContext2D, cx: number, cy: number, radius: number, color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();
}
