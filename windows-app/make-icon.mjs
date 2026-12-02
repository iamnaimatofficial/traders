#!/usr/bin/env node
/**
 * Makes windows-app/app.ico, the Windows app's icon, from the web app's own logo.
 *
 *   node windows-app/make-icon.mjs
 *
 * Run it again only if the logo changes; the .ico is committed so the installer
 * needs nothing but the C# compiler that ships with Windows.
 *
 * Windows picks a different size for each place it shows an icon (the tray, a
 * title bar, the taskbar, Explorer's views), so the file carries each one drawn
 * at that size rather than one size scaled by Windows. Sizes up to 64 are stored
 * as 32-bit bitmaps, the form every part of Windows reads; 256 is stored as PNG,
 * which is what Windows expects at that size.
 *
 * The logo is drawn on a white plate, which on a dark taskbar reads as a white
 * sticker. The plate is removed first (only the white that reaches the edge of
 * the picture, so the light highlights inside the gold stay), then the empty
 * margins are trimmed, so the letters fill the icon instead of floating small in
 * the middle of it.
 */
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(here, '..');
// The canvas library belongs to the server; this script borrows it.
const require = createRequire(path.join(repositoryRoot, 'server', 'package.json'));
const { createCanvas, loadImage } = require('@napi-rs/canvas');

const SOURCE = path.join(repositoryRoot, 'client', 'public', 'web-app-manifest-512x512.png');
const OUTPUT = path.join(here, 'app.ico');
const BITMAP_SIZES = [16, 20, 24, 32, 40, 48, 64];
const PNG_SIZE = 256;
/** Breathing room around the letters, as a share of the icon's side. */
const MARGIN = 0.04;
/** A pixel this light on every channel counts as the plate. */
const PLATE = 232;
/** How far into the letters the plate's soft edge is cleaned up, in pixels. */
const EDGE = 2;

/**
 * Makes the white plate transparent: a flood fill from the picture's border
 * through near-white pixels, then the plate's colour lifted out of the
 * anti-aliased pixels along its edge, which would otherwise keep a white fringe.
 */
function removePlate(context, width, height) {
  const image = context.getImageData(0, 0, width, height);
  const { data } = image;
  const light = (index) => data[index * 4 + 3] > 0 && data[index * 4] >= PLATE && data[index * 4 + 1] >= PLATE && data[index * 4 + 2] >= PLATE;
  const clear = (index) => data[index * 4 + 3] === 0;

  // 1 = plate, found by walking only through light or already-clear pixels.
  const plate = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;
  const visit = (index) => {
    if (plate[index] || !(light(index) || clear(index))) return;
    plate[index] = 1;
    queue[tail] = index;
    tail += 1;
  };
  for (let x = 0; x < width; x += 1) {
    visit(x);
    visit((height - 1) * width + x);
  }
  for (let y = 0; y < height; y += 1) {
    visit(y * width);
    visit(y * width + width - 1);
  }
  while (head < tail) {
    const index = queue[head];
    head += 1;
    const x = index % width;
    if (x > 0) visit(index - 1);
    if (x < width - 1) visit(index + 1);
    if (index >= width) visit(index - width);
    if (index < (height - 1) * width) visit(index + width);
  }

  // Distance to the plate, up to EDGE, for the fringe clean-up.
  const near = new Uint8Array(width * height);
  for (let index = 0; index < width * height; index += 1) {
    if (!plate[index]) continue;
    const x = index % width;
    const y = Math.floor(index / width);
    for (let dy = -EDGE; dy <= EDGE; dy += 1) {
      for (let dx = -EDGE; dx <= EDGE; dx += 1) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < width && ny < height) near[ny * width + nx] = 1;
      }
    }
  }

  for (let index = 0; index < width * height; index += 1) {
    const at = index * 4;
    if (plate[index]) {
      data[at + 3] = 0;
    } else if (near[index] && data[at + 3] > 0) {
      // Colour-to-alpha against white: the least white channel sets how opaque
      // the pixel really is, and its colour is recovered from the blend.
      const alpha = Math.max(255 - data[at], 255 - data[at + 1], 255 - data[at + 2]) / 255;
      if (alpha <= 0) {
        data[at + 3] = 0;
        continue;
      }
      for (let channel = 0; channel < 3; channel += 1) {
        data[at + channel] = Math.round((data[at + channel] - 255 * (1 - alpha)) / alpha);
      }
      data[at + 3] = Math.round(data[at + 3] * alpha);
    }
  }
  context.putImageData(image, 0, 0);
}

function contentBounds(context, width, height) {
  const { data } = context.getImageData(0, 0, width, height);
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] > 16) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

/** The trimmed logo, centred on a transparent square. */
async function squareLogo() {
  const image = await loadImage(SOURCE);
  const full = createCanvas(image.width, image.height);
  const fullContext = full.getContext('2d');
  fullContext.drawImage(image, 0, 0);
  removePlate(fullContext, image.width, image.height);
  const box = contentBounds(fullContext, image.width, image.height);

  const side = Math.ceil(Math.max(box.width, box.height) / (1 - 2 * MARGIN));
  const square = createCanvas(side, side);
  square
    .getContext('2d')
    .drawImage(full, box.x, box.y, box.width, box.height, (side - box.width) / 2, (side - box.height) / 2, box.width, box.height);
  return square;
}

/**
 * Halves until close to the target, then draws at the target. One large step
 * down to 16 pixels skips most of the source and leaves the edges ragged.
 */
function resized(source, size) {
  let current = source;
  while (current.width / 2 >= size * 1.5) {
    const half = createCanvas(Math.round(current.width / 2), Math.round(current.height / 2));
    const context = half.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.drawImage(current, 0, 0, half.width, half.height);
    current = half;
  }
  const target = createCanvas(size, size);
  const context = target.getContext('2d');
  context.imageSmoothingQuality = 'high';
  context.drawImage(current, 0, 0, size, size);
  return target;
}

/** A 32-bit icon bitmap: header, BGRA rows bottom-up, then the 1-bit transparency mask. */
function iconBitmap(canvas) {
  const size = canvas.width;
  const { data } = canvas.getContext('2d').getImageData(0, 0, size, size);
  const maskStride = Math.ceil(size / 32) * 4;
  const pixels = Buffer.alloc(size * size * 4);
  const mask = Buffer.alloc(maskStride * size);

  for (let row = 0; row < size; row += 1) {
    const sourceRow = size - 1 - row;
    for (let x = 0; x < size; x += 1) {
      const from = (sourceRow * size + x) * 4;
      const to = (row * size + x) * 4;
      pixels[to] = data[from + 2];
      pixels[to + 1] = data[from + 1];
      pixels[to + 2] = data[from];
      pixels[to + 3] = data[from + 3];
      if (data[from + 3] === 0) mask[row * maskStride + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }

  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  // An icon's bitmap is as tall as the image and its mask together.
  header.writeInt32LE(size * 2, 8);
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(0, 16);
  header.writeUInt32LE(pixels.length + mask.length, 20);
  return Buffer.concat([header, pixels, mask]);
}

const logo = await squareLogo();
const images = [
  ...BITMAP_SIZES.map((size) => ({ size, data: iconBitmap(resized(logo, size)) })),
  { size: PNG_SIZE, data: resized(logo, PNG_SIZE).toBuffer('image/png') },
];

const directory = Buffer.alloc(6 + images.length * 16);
directory.writeUInt16LE(0, 0);
directory.writeUInt16LE(1, 2);
directory.writeUInt16LE(images.length, 4);
let offset = directory.length;
images.forEach(({ size, data }, index) => {
  const entry = 6 + index * 16;
  // 0 means 256 in an icon directory, which has one byte for each side.
  directory.writeUInt8(size >= 256 ? 0 : size, entry);
  directory.writeUInt8(size >= 256 ? 0 : size, entry + 1);
  directory.writeUInt8(0, entry + 2);
  directory.writeUInt8(0, entry + 3);
  directory.writeUInt16LE(1, entry + 4);
  directory.writeUInt16LE(32, entry + 6);
  directory.writeUInt32LE(data.length, entry + 8);
  directory.writeUInt32LE(offset, entry + 12);
  offset += data.length;
});

writeFileSync(OUTPUT, Buffer.concat([directory, ...images.map((image) => image.data)]));
console.log(`Wrote ${path.relative(repositoryRoot, OUTPUT)}: ${images.map((image) => image.size).join(', ')} px`);
