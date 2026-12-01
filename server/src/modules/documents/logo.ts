import { createHash } from 'node:crypto';
import { createCanvas, loadImage } from '@napi-rs/canvas';

/**
 * The shop's logo, as every document can embed it.
 *
 * The logo field takes PNG, JPEG and WebP, but pdfkit and Excel embed only PNG and JPEG: a WebP
 * logo used to drop out of every invoice, statement, payslip and report without a word. It is
 * turned into a PNG once here, so each of them receives a picture it can place.
 */

export type ImageKind = 'png' | 'jpeg';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** PNG or JPEG, read from the bytes themselves rather than from a name or a declared type. */
export function imageKind(bytes: Buffer): ImageKind | null {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return 'png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  return null;
}

/**
 * A PNG's or a JPEG's size in pixels, read from its header; null for anything else. Lets a
 * document place the logo at its own proportions, however wide or tall the shop drew it.
 */
export function imageSize(bytes: Buffer): { width: number; height: number } | null {
  const kind = imageKind(bytes);
  if (kind === 'png') return bytes.length >= 24 ? { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) } : null;
  if (kind !== 'jpeg') return null;
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1]!;
    // Padding between segments.
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    // A start-of-frame segment carries the size. C4, C8 and CC share its range but are not frames.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: bytes.readUInt16BE(offset + 5), width: bytes.readUInt16BE(offset + 7) };
    }
    offset += 2 + bytes.readUInt16BE(offset + 2);
  }
  return null;
}

/** The converted logos so far, by the bytes uploaded: it is the same file on every document. */
const converted = new Map<string, Buffer | null>();

/**
 * The logo as PNG or JPEG: unchanged when it already is one, otherwise redrawn as a PNG.
 * Null when there is no logo, or when not even Skia can read it — the document then prints
 * without one, as it always has, rather than failing.
 */
export async function printableLogo(bytes: Buffer | null): Promise<Buffer | null> {
  if (!bytes || bytes.length === 0) return null;
  if (imageKind(bytes)) return bytes;
  const key = createHash('sha1').update(bytes).digest('hex');
  if (!converted.has(key)) {
    if (converted.size >= 4) converted.clear();
    converted.set(key, await toPng(bytes));
  }
  return converted.get(key) ?? null;
}

async function toPng(bytes: Buffer): Promise<Buffer | null> {
  try {
    const image = await loadImage(bytes);
    const canvas = createCanvas(image.width, image.height);
    canvas.getContext('2d').drawImage(image, 0, 0);
    return canvas.toBuffer('image/png');
  } catch {
    return null;
  }
}
