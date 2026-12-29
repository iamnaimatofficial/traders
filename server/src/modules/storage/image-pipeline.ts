import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { unprocessable } from '../../utils/app-error.js';

/**
 * What an uploaded picture becomes before it is stored.
 *
 * The browser's word for what a file is — its name, its declared type — is
 * only a claim. This module reads the bytes themselves: anything that is not
 * really a JPEG, PNG or WebP is refused, and what is accepted is redrawn at a
 * sensible size with its metadata (including the GPS position phones write)
 * left behind. The bytes returned are the bytes stored, and `sha256` is their
 * hash, which is what names the object — the same picture always lands on the
 * same key.
 */

export type ImageProfile = 'product' | 'logo' | 'avatar' | 'banner';
export type DetectedFormat = 'jpeg' | 'png' | 'webp';

export interface ProcessedImage {
  buffer: Buffer;
  contentType: 'image/webp' | 'image/png' | 'image/jpeg';
  extension: '.webp' | '.png' | '.jpg';
  /** Hash of `buffer`, hex. */
  sha256: string;
  width: number;
  height: number;
}

/**
 * How each kind of picture is stored. A product picture is a small thumbnail in
 * every list, so a 1024 px WebP is plenty and a fraction of a phone photo. The
 * logo is PNG because pdfkit and Excel can embed only PNG and JPEG.
 */
export const PROFILES = {
  product: { maxSide: 1024, format: 'webp', quality: 80 },
  logo: { maxSide: 600, format: 'png' },
  // A person's picture is only ever a small round one.
  avatar: { maxSide: 512, format: 'webp', quality: 80 },
  // Drawn across the whole width of the online shop.
  banner: { maxSide: 1600, format: 'webp', quality: 82 },
} as const;

/** Pixels, not bytes: a few kilobytes of flat colour can expand to a gigabyte in memory. */
export const MAX_INPUT_PIXELS = 40_000_000;

const ACCEPTED = new Set<string>(['jpeg', 'png', 'webp']);
const ALLOWED_LABEL = 'PNG, JPEG, WEBP';

// The pictures are decoded and thrown away, so the library's own cache would
// only hold memory a small server needs. Two decoding threads keep one upload
// from taking every core from the requests being served beside it.
sharp.cache(false);
sharp.concurrency(2);

/** Reads only the first bytes: enough to tell what a file claims to be, never to trust it. */
export function detectFormat(bytes: Buffer): DetectedFormat | null {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (bytes.length >= 12 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') {
    return 'webp';
  }
  return null;
}

/**
 * Runs at most `limit` jobs at once, the rest wait their turn. A slot is handed
 * straight to the next waiter, so the limit holds even when a new job arrives in
 * the instant between one finishing and the next starting.
 */
function createGate(limit: number) {
  let active = 0;
  const waiting: Array<() => void> = [];
  return async function run<T>(task: () => Promise<T>): Promise<T> {
    if (active < limit) active += 1;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active -= 1;
    }
  };
}

const imageJobs = createGate(2);

const INPUT_OPTIONS = {
  // Refuse a file that is damaged, not merely one that is untidy.
  failOn: 'error',
  limitInputPixels: MAX_INPUT_PIXELS,
  // Decode row by row where the format allows it, so a big picture is not held whole in memory.
  sequentialRead: true,
} as const;

/** What the shopkeeper is told when the bytes are not a picture at all. */
export const NOT_VALID_IMAGE_MESSAGE = `The file is not a valid ${ALLOWED_LABEL} image.`;

function describeFailure(error: unknown): Error {
  if (error instanceof Error && error.name === 'AppError') return error;
  const message = error instanceof Error ? error.message : '';
  if (/pixel limit/i.test(message)) {
    return unprocessable(`The image is too large in pixels. The limit is ${MAX_INPUT_PIXELS / 1_000_000} megapixels.`);
  }
  return unprocessable(NOT_VALID_IMAGE_MESSAGE);
}

function describe(buffer: Buffer, format: 'webp' | 'png' | 'jpeg', width: number, height: number): ProcessedImage {
  return {
    buffer,
    contentType: format === 'webp' ? 'image/webp' : format === 'png' ? 'image/png' : 'image/jpeg',
    extension: format === 'webp' ? '.webp' : format === 'png' ? '.png' : '.jpg',
    sha256: createHash('sha256').update(buffer).digest('hex'),
    width,
    height,
  };
}

/** Throws unless the bytes really are one of the accepted formats; returns what they are. */
async function readFormat(bytes: Buffer): Promise<{ format: DetectedFormat; width: number; height: number }> {
  if (bytes.byteLength === 0) throw unprocessable('The uploaded file is empty.');
  const meta = await sharp(bytes, INPUT_OPTIONS).metadata();
  if (!meta.format || !ACCEPTED.has(meta.format)) {
    throw unprocessable(`Unsupported file type. Allowed formats: ${ALLOWED_LABEL}.`);
  }
  return { format: meta.format as DetectedFormat, width: meta.width ?? 0, height: meta.height ?? 0 };
}

/**
 * Validates a picture and redraws it for storage.
 *
 * Throws a 422 `AppError` whose message is fit to show the shopkeeper.
 */
export function processImage(bytes: Buffer, profile: ImageProfile): Promise<ProcessedImage> {
  return imageJobs(async () => {
    try {
      await readFormat(bytes);

      const settings = PROFILES[profile];
      const shaped = sharp(bytes, INPUT_OPTIONS)
        .rotate()
        .resize({ width: settings.maxSide, height: settings.maxSide, fit: 'inside', withoutEnlargement: true });
      const encoded =
        settings.format === 'webp'
          ? shaped.webp({ quality: settings.quality })
          : shaped.png({ compressionLevel: 9 });

      const { data, info } = await encoded.toBuffer({ resolveWithObject: true });
      return describe(data, settings.format, info.width, info.height);
    } catch (error) {
      throw describeFailure(error);
    }
  });
}

/**
 * Validates a picture but keeps its bytes exactly as they are.
 *
 * For the migration's `--keep-original-bytes`: the same refusal of anything that
 * is not a real picture, with no re-encoding.
 */
export function passThroughImage(bytes: Buffer): Promise<ProcessedImage> {
  return imageJobs(async () => {
    try {
      const { format, width, height } = await readFormat(bytes);
      // A real decode, not just the header: a cut-off file has a perfectly good header.
      await sharp(bytes, INPUT_OPTIONS).toColourspace('srgb').raw().toBuffer();
      return describe(bytes, format, width, height);
    } catch (error) {
      throw describeFailure(error);
    }
  });
}
