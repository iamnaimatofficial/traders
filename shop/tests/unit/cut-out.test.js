import sharp from 'sharp';
import { expect, test } from 'vitest';
import { cutOut } from '@/lib/cut-out';

const pack = (width, height, background, left = 30) => sharp({ create: { width, height, channels: 3, background } }).composite([{ input: { create: { width: 60, height: 80, channels: 3, background: '#c81e1e' } }, left, top: 20 }]).webp({ quality: 95 }).toBuffer();
const corner = async (image) => {
  const { data, info } = await sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { alpha: data[3], width: info.width, height: info.height };
};

test('a pack on plain white stands free, and the white around it is cut away', async () => {
  const { width, height } = await corner(await cutOut(await pack(120, 120, '#ffffff')));
  expect(width).toBeLessThan(70);
  expect(height).toBeLessThan(90);
});

test('a photo taken on a table stays as it is', async () => {
  expect(await corner(await cutOut(await pack(120, 120, '#8d8478')))).toEqual({ alpha: 255, width: 120, height: 120 });
});

test('a pack that fills the photo stays as it is', async () => {
  expect(await corner(await cutOut(await pack(64, 80 + 20, '#ffffff', 2)))).toMatchObject({ alpha: 255 });
});

test('a white pack on white does not vanish', async () => {
  const white = await sharp({ create: { width: 100, height: 100, channels: 3, background: '#fdfdfd' } }).webp().toBuffer();
  expect(await corner(await cutOut(white))).toEqual({ alpha: 255, width: 100, height: 100 });
});

test('a pack that is partly white, and would get a hole, stays as it is', async () => {
  const halfWhite = await sharp({ create: { width: 120, height: 120, channels: 3, background: '#ffffff' } })
    .composite([{ input: { create: { width: 80, height: 30, channels: 3, background: '#c81e1e' } }, left: 20, top: 20 }, { input: { create: { width: 30, height: 60, channels: 3, background: '#c81e1e' } }, left: 20, top: 40 }])
    .webp({ quality: 95 })
    .toBuffer();
  expect(await corner(await cutOut(halfWhite))).toEqual({ alpha: 255, width: 120, height: 120 });
});

test('large photos get smaller', async () => {
  const { height } = await corner(await cutOut(await pack(3000, 3000, '#8d8478')));
  expect(height).toBeLessThanOrEqual(480);
});
