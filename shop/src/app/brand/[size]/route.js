import { ImageResponse } from 'next/og';
import sharp from 'sharp';
import { getShop } from '@/data/catalogue';
import { cutOut } from '@/lib/cut-out';
import { NO_PICTURE } from '@/lib/pos-products';
import { brandPicture } from '@/lib/seo';
import { iconDrawing, shareDrawing } from './drawings';

const ICONS = ['48', '180', '192', '512'];
const LARGEST_PHOTO = 12_000_000;
const ON_SHELF = 5;
/** The address changes with the logo, the name and the colours. */
const FOR_GOOD = 'public, max-age=31536000, s-maxage=31536000, immutable';
const SHORT = 'public, max-age=60, s-maxage=60';

async function photo(address) {
  const answer = await fetch(address, { signal: AbortSignal.timeout(6000), redirect: 'error' });
  const body = answer.ok ? await answer.arrayBuffer() : null;
  if (!body || body.byteLength > LARGEST_PHOTO) throw new Error(`status ${answer.status}`);
  return Buffer.from(body);
}

/** Null without a logo, or when it cannot be read: then the letters are shown. */
async function readLogo({ logo }) {
  if (!logo) return null;
  try {
    // The rim of white is taken off, so every logo fills its place.
    return await sharp(await photo(logo)).rotate().trim().toBuffer();
  } catch (error) {
    console.error('The logo could not be read, so the letters of the name are shown:', error.message);
    return null;
  }
}

/** A picture for in the drawing, which must be told how large it is. */
async function toDraw(picture, height, width) {
  const { data, info } = await sharp(picture).resize({ height, width, fit: 'inside' }).png().toBuffer({ resolveWithObject: true });
  return { src: `data:image/png;base64,${data.toString('base64')}`, width: info.width, height: info.height };
}

async function icon(shop, size, logo) {
  if (!logo) return new ImageResponse(iconDrawing(shop, size), { width: size, height: size });
  const edge = Math.round(size * 0.06);
  const white = { r: 255, g: 255, b: 255, alpha: 1 };
  const inner = size - 2 * edge;
  const png = await sharp(logo).resize({ width: inner, height: inner, fit: 'contain', background: white }).flatten({ background: white }).extend({ top: edge, bottom: edge, left: edge, right: edge, background: white }).png().toBuffer();
  return new Response(png, { headers: { 'Content-Type': 'image/png' } });
}

/** What a link to the shop shows on WhatsApp and Facebook. */
async function share(shop, logo) {
  const shown = shop.products.filter(({ image, stock }) => image !== NO_PICTURE && image.startsWith('http') && stock.state !== 'out').slice(0, ON_SHELF);
  const [mark, ...packs] = await Promise.all([
    logo && toDraw(logo, 100, 320),
    ...shown.map(({ image }) => photo(image).then(cutOut).then((free) => toDraw(free, 200, 190)).catch(() => null)),
  ]);
  return new ImageResponse(shareDrawing({ shop, mark, packs: packs.filter(Boolean) }), { width: 1200, height: 630 });
}

/** The icon in the browser's tab and on a phone's home screen, and the picture beside a shared link. */
export async function GET(request, { params }) {
  const { size } = await params;
  if (size !== 'share' && !ICONS.includes(size)) return new Response(null, { status: 404 });
  const shop = await getShop();
  const address = brandPicture(shop, size);
  const { pathname, search } = new URL(request.url);
  // Another mark is made up, or from before a change. That is not worth the work.
  if (`${pathname}${search}` !== address) return new Response(null, { status: 302, headers: { Location: address, 'Cache-Control': SHORT } });

  const logo = await readLogo(shop.business);
  const made = size === 'share' ? await share(shop, logo) : await icon(shop, Number(size), logo);
  const headers = new Headers(made.headers);
  headers.set('Cache-Control', shop.business.logo && !logo ? SHORT : FOR_GOOD);
  headers.set('X-Content-Type-Options', 'nosniff');
  return new Response(await made.arrayBuffer(), { headers });
}
