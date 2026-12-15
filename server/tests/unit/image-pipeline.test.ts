import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  MAX_INPUT_PIXELS,
  detectFormat,
  passThroughImage,
  processImage,
} from '../../src/modules/storage/image-pipeline.js';

/** Real images, drawn by Sharp itself, so the tests exercise real decoding. */
const solid = (width: number, height: number, background = '#3366cc') =>
  sharp({ create: { width, height, channels: 3, background } });
const jpeg = (width: number, height: number) => solid(width, height).jpeg().toBuffer();
const png = (width: number, height: number) => solid(width, height).png().toBuffer();
const webp = (width: number, height: number) => solid(width, height).webp().toBuffer();

describe('processImage — product pictures', () => {
  it('shrinks a large photo to 1024 px on its longest side and writes WebP', async () => {
    const out = await processImage(await jpeg(3000, 2000), 'product');

    expect(out.contentType).toBe('image/webp');
    expect(out.extension).toBe('.webp');
    expect(out.width).toBe(1024);
    expect(out.height).toBe(683);
    const meta = await sharp(out.buffer).metadata();
    expect(meta.format).toBe('webp');
    expect([meta.width, meta.height]).toEqual([1024, 683]);
  });

  it('does not enlarge a small picture', async () => {
    const out = await processImage(await png(300, 200), 'product');
    expect([out.width, out.height]).toEqual([300, 200]);
  });

  it('stands a sideways phone photo upright and drops its metadata', async () => {
    // EXIF orientation 6: stored 200 wide by 100 high, meant to be shown 100 by 200.
    const sideways = await solid(200, 100).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const out = await processImage(sideways, 'product');

    expect([out.width, out.height]).toEqual([100, 200]);
    expect((await sharp(out.buffer).metadata()).exif).toBeUndefined();
  });

  it('accepts a CMYK JPEG', async () => {
    const cmyk = await solid(40, 40).toColourspace('cmyk').jpeg().toBuffer();
    const out = await processImage(cmyk, 'product');
    expect(out.contentType).toBe('image/webp');
  });

  it('keeps only the first frame of an animated WebP', async () => {
    const frame = (colour: string) => solid(8, 8, colour).png().toBuffer();
    const animated = await sharp([await frame('#ff0000'), await frame('#00ff00')], { join: { animated: true } })
      .webp()
      .toBuffer();
    expect((await sharp(animated, { animated: true }).metadata()).pages).toBe(2);

    const out = await processImage(animated, 'product');
    expect((await sharp(out.buffer, { animated: true }).metadata()).pages ?? 1).toBe(1);
  });

  it('gives the same bytes and the same hash for the same input', async () => {
    const input = await jpeg(640, 480);
    const first = await processImage(input, 'product');
    const second = await processImage(input, 'product');

    expect(first.buffer.equals(second.buffer)).toBe(true);
    expect(first.sha256).toBe(second.sha256);
  });

  it('reports the SHA-256 of the bytes it returns', async () => {
    const out = await processImage(await jpeg(640, 480), 'product');
    expect(out.sha256).toBe(createHash('sha256').update(out.buffer).digest('hex'));
  });
});

describe('processImage — logos', () => {
  it('shrinks a wide logo to 600 px and writes PNG', async () => {
    const out = await processImage(await png(1200, 400), 'logo');

    expect(out.contentType).toBe('image/png');
    expect(out.extension).toBe('.png');
    expect([out.width, out.height]).toEqual([600, 200]);
    expect((await sharp(out.buffer).metadata()).format).toBe('png');
  });

  it('keeps transparency', async () => {
    const see = await sharp({ create: { width: 50, height: 50, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .png()
      .toBuffer();
    const out = await processImage(see, 'logo');
    expect((await sharp(out.buffer).metadata()).hasAlpha).toBe(true);
  });

  it('turns a WebP logo into a PNG, which is what documents can embed', async () => {
    const out = await processImage(await webp(100, 100), 'logo');
    expect(out.contentType).toBe('image/png');
  });
});

describe('processImage — what it refuses', () => {
  const refused = (input: Buffer) => processImage(input, 'product');

  it('an empty file', async () => {
    await expect(refused(Buffer.alloc(0))).rejects.toMatchObject({ status: 422, message: /empty/i });
  });

  it('a JPEG cut off half-way', async () => {
    const whole = await jpeg(800, 600);
    await expect(refused(whole.subarray(0, Math.floor(whole.length / 2)))).rejects.toMatchObject({
      status: 422,
      message: /not a valid/i,
    });
  });

  it('text called an image', async () => {
    await expect(refused(Buffer.from('#!/bin/sh\nrm -rf /'))).rejects.toMatchObject({
      status: 422,
      message: /not a valid/i,
    });
  });

  it('an SVG, which can carry script', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>');
    await expect(refused(svg)).rejects.toMatchObject({ status: 422, message: /unsupported file type/i });
  });

  it('a GIF', async () => {
    const gif = await solid(10, 10).gif().toBuffer();
    await expect(refused(gif)).rejects.toMatchObject({ status: 422, message: /unsupported file type/i });
  });

  it('a picture with more pixels than the limit', async () => {
    // A flat colour compresses to almost nothing, so this is a small file that expands to a huge image.
    const side = Math.ceil(Math.sqrt(MAX_INPUT_PIXELS)) + 100;
    const bomb = await solid(side, side).png({ compressionLevel: 9 }).toBuffer();
    expect(bomb.byteLength).toBeLessThan(3 * 1024 * 1024);
    await expect(refused(bomb)).rejects.toMatchObject({ status: 422, message: /pixels/i });
  }, 60_000);
});

describe('detectFormat', () => {
  it('recognises the three formats by their first bytes', async () => {
    expect(detectFormat(await jpeg(8, 8))).toBe('jpeg');
    expect(detectFormat(await png(8, 8))).toBe('png');
    expect(detectFormat(await webp(8, 8))).toBe('webp');
  });

  it('accepts a bare PNG signature, as the existing upload tests send', () => {
    expect(detectFormat(Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'))).toBe('png');
  });

  it('returns null for SVG, GIF, text and nothing', async () => {
    expect(detectFormat(Buffer.from('<svg></svg>'))).toBeNull();
    expect(detectFormat(await solid(8, 8).gif().toBuffer())).toBeNull();
    expect(detectFormat(Buffer.from('hello world'))).toBeNull();
    expect(detectFormat(Buffer.alloc(0))).toBeNull();
  });

  it('does not take a RIFF file that is not WebP for one', () => {
    expect(detectFormat(Buffer.from('RIFF\u0000\u0000\u0000\u0000WAVEfmt '))).toBeNull();
  });
});

describe('passThroughImage', () => {
  it('returns the original bytes untouched, with their own type and hash', async () => {
    const original = await jpeg(500, 300);
    const out = await passThroughImage(original);

    expect(out.buffer.equals(original)).toBe(true);
    expect(out.contentType).toBe('image/jpeg');
    expect(out.extension).toBe('.jpg');
    expect(out.sha256).toBe(createHash('sha256').update(original).digest('hex'));
    expect([out.width, out.height]).toEqual([500, 300]);
  });

  it('still refuses what is not a readable image', async () => {
    await expect(passThroughImage(Buffer.from('not an image'))).rejects.toMatchObject({ status: 422 });
  });
});

describe('the concurrency limit', () => {
  it('lets a burst of uploads through, two at a time, without losing any', async () => {
    const input = await jpeg(1200, 900);
    const results = await Promise.all(Array.from({ length: 8 }, () => processImage(input, 'product')));
    expect(results).toHaveLength(8);
    expect(new Set(results.map((result) => result.sha256)).size).toBe(1);
  });
});
