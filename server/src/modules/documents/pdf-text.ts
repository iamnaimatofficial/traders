import type { Pdf } from './pdf.js';
import { URDU, urduPicture, type Picture } from './urdu-text.js';

/**
 * Text that somebody typed, on an A4 page: a name, an address, a note.
 *
 * The standard faces carry no Urdu and print it as wrong Latin letters, so a line holding any is
 * set by Skia and placed as a picture. Every other line is left to pdfkit.
 */

export interface TextStyle {
  font: 'Helvetica' | 'Helvetica-Bold' | 'Helvetica-Oblique' | 'Helvetica-BoldOblique';
  size: number;
  color?: string;
}

type Align = 'left' | 'center' | 'right';

export interface Place {
  width: number;
  align?: Align;
  /** Where Urdu sits, when not where other text does. */
  urdu?: Align;
}

/** Nastaliq's letters are small for their size: at Helvetica's 8 points they are hard to read on paper. */
const URDU_RATIO = 1.35;
/** Pixels to the point: about 288 dots to the inch, plenty for an office printer. */
const URDU_SCALE = 4;
/** Kept clear below Urdu, whose strokes hang down towards the next line. */
const BELOW = 2.5;

/** The pictures of each document, which is always measured before it is drawn. */
const drawn = new WeakMap<Pdf, Map<string, Picture>>();

function pictureOf(doc: Pdf, text: string, style: TextStyle, width: number): Picture {
  const known = drawn.get(doc) ?? new Map<string, Picture>();
  drawn.set(doc, known);
  const key = [style.font, style.size, style.color, width, text].join('|');
  let picture = known.get(key);
  if (!picture) {
    const weight = style.font.includes('Bold') ? 700 : 400;
    picture = urduPicture(text, { size: style.size * URDU_RATIO, weight, color: style.color }, width, URDU_SCALE);
    // One word wider than its column cannot wrap, so it is set smaller rather than over the next column.
    const fit = Math.min(1, width / picture.width);
    picture = { png: picture.png, width: picture.width * fit, height: picture.height * fit };
    known.set(key, picture);
  }
  return picture;
}

/** Text without Urdu stays whole. Text with some is taken line by line, as each line runs its own way. */
const linesOf = (text: string): string[] => (URDU.test(text) ? text.split(/\r?\n/).filter((line) => line.trim() !== '') : [text]);

const select = (doc: Pdf, style: TextStyle): Pdf => doc.font(style.font).fontSize(style.size);

/** How tall text sets, wrapped to a width. */
export function heightOfText(doc: Pdf, text: string, style: TextStyle, width: number): number {
  return linesOf(text).reduce(
    (height, line) => height + (URDU.test(line) ? pictureOf(doc, line, style, width).height + BELOW : select(doc, style).heightOfString(line, { width })),
    0,
  );
}

/** Text with its top at `y`, wrapped to its width. Leaves `doc.y` below it, as pdfkit does. */
export function placeText(doc: Pdf, text: string, style: TextStyle, x: number, y: number, place: Place): void {
  const { width, align = 'left', urdu = align } = place;
  doc.y = y;
  for (const line of linesOf(text)) {
    if (URDU.test(line)) {
      const picture = pictureOf(doc, line, style, width);
      const spare = width - picture.width;
      const top = doc.y;
      doc.image(picture.png, x + (urdu === 'right' ? spare : urdu === 'center' ? spare / 2 : 0), top, { width: picture.width, height: picture.height });
      doc.y = top + picture.height + BELOW;
    } else {
      select(doc, style).fillColor(style.color ?? '#000000').text(line, x, doc.y, { width, align });
    }
  }
}
