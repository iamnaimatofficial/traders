import { createCanvas, loadImage } from '@napi-rs/canvas';
import { describe, expect, it } from 'vitest';
import { urduPicture, urduWidth, type Picture } from '../../src/modules/documents/urdu-text.js';

/**
 * Urdu as a picture must hold every stroke. Skia reports a Nastaliq line as shorter than it
 * draws, so a picture cut to its figures loses the tops, tails and dots of the letters.
 */

const WORDS = [
  'پاکستان زندہ باد', 'محمد نعمت ٹریڈرز', 'گھی اور چینی کل بھیجیں گے', 'پیپسی 1.5 لیٹر 12 بوتل', 'مُحَمَّد',
  'لیے کے لئے گئے', 'نوٹ: مال چیک کر کے وصول کریں، بعد میں کوئی شکایت قبول نہیں', 'گاہک نے کہا ہے کہ پیسے جمعہ کو دے گا',
];
const LONG = 'نوٹ: مال چیک کر کے وصول کریں، بعد میں کوئی شکایت قبول نہیں ہوگی۔ گھی اور چینی کل بھیجیں گے، پیسے جمعہ کو ملیں گے۔';

/** Whether each row and each column of the picture has any ink. */
async function ink(picture: Picture): Promise<{ rows: boolean[]; columns: boolean[] }> {
  const image = await loadImage(picture.png);
  const g = createCanvas(image.width, image.height).getContext('2d');
  g.drawImage(image, 0, 0);
  const { data } = g.getImageData(0, 0, image.width, image.height);
  const rows = Array<boolean>(image.height).fill(false);
  const columns = Array<boolean>(image.width).fill(false);
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      if ((data[(y * image.width + x) * 4 + 3] ?? 0) > 0) rows[y] = columns[x] = true;
    }
  }
  return { rows, columns };
}

describe('Urdu set as a picture', () => {
  it.each(WORDS)('keeps every stroke of "%s" inside its edges', async (text) => {
    for (const weight of [400, 700] as const) {
      for (const scale of [4, 8]) {
        const { rows, columns } = await ink(urduPicture(text, { size: 8, weight }, 1000, scale));

        expect([rows[0], rows.at(-1), columns[0], columns.at(-1)]).toEqual([false, false, false, false]);
        expect(rows).toContain(true);
      }
    }
  });

  it('keeps wrapped lines whole and clear of each other', async () => {
    const { rows, columns } = await ink(urduPicture(LONG, { size: 8, weight: 400 }, 150, 4));
    const bands = rows.filter((inked, y) => inked && !rows[y - 1]).length;

    expect([rows[0], rows.at(-1), columns[0], columns.at(-1)]).toEqual([false, false, false, false]);
    expect(bands).toBeGreaterThanOrEqual(2);
  });

  it('measures a line as wide as it draws', () => {
    for (const text of WORDS) {
      const style = { size: 8, weight: 400 } as const;

      expect(Math.abs(urduWidth(text, style) - urduPicture(text, style, 1000).width)).toBeLessThan(0.5);
    }
  });
});
