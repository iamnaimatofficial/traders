import { cache } from 'react';
import { cacheLife, cacheTag } from 'next/cache';
import { PHASE_PRODUCTION_BUILD } from 'next/constants';
import { settings } from '@/lib/settings';
import { NO_PICTURE, toShop } from '@/lib/pos-products';
import { askPos } from './pos';
import { sampleCategories, sampleProducts } from './samples';

// The only file that knows where products come from: the POS, or samples when there is no POS.

/** The last good answer, for when the POS is away and what was kept has run out. */
let known = null;

/** Shown until the POS answers. `away` makes every page say so, because an empty shop would look like one with nothing to sell. */
const AWAY = { products: [], categories: [], minimumOrder: 0, away: true };

const PUT_RIGHT = {
  401: 'POS_KEY must be the same as SHOP_API_KEY on the POS server.',
  404: 'Set SHOP_API_KEY on the POS server and publish that server again, and check POS_URL.',
};

async function readShop() {
  'use cache';
  cacheTag('products');
  if (!settings.pos) {
    cacheLife('max');
    return { products: sampleProducts, categories: sampleCategories, minimumOrder: 0 };
  }
  try {
    known = toShop(await askPos('catalogue'), { pos: settings.pos.url, pictures: settings.pos.pictures });
  } catch (error) {
    if (!known) {
      // Once the shop is open this must fail: then Next.js keeps the last good page instead of replacing it with "away".
      if (process.env.NEXT_PHASE !== PHASE_PRODUCTION_BUILD) throw error;
      console.warn('The POS did not give its products, so the shop is published as "not available" until it does.', error.status ?? error.name, error.message, PUT_RIGHT[error.status] ?? '');
      cacheLife({ stale: 30, revalidate: 5, expire: 31_536_000 });
      return AWAY;
    }
    console.error('Showing the last known products:', error.status ?? error.name, error.message);
  }
  // Asked again after 30 seconds. While the POS is away the last answer goes on being shown.
  cacheLife({ stale: 300, revalidate: 30, expire: 86_400 });
  return known;
}

/** Once for each page, so its parts share one list and the browser is sent it once. */
export const getShop = cache(readShop);

export const getProducts = async () => (await getShop()).products;

export const getProduct = async (slug) => (await getProducts()).find((product) => product.slug === slug) ?? null;

const PLACE = { in: 0, low: 0, out: 1 };
const bestToShow = (a, b) => (a.image === NO_PICTURE) - (b.image === NO_PICTURE) || PLACE[a.stock.state] - PLACE[b.stock.state] || (a.popular ?? 99) - (b.popular ?? 99);

/** Categories with something to show, how many products each has, and two pictures at most. */
export async function getCategories() {
  const { categories, products } = await getShop();
  return categories
    .map((category) => {
      const inside = products.filter((product) => product.category.slug === category.slug);
      const images = [...new Set(inside.toSorted(bestToShow).map((product) => product.image))];
      return { ...category, count: inside.length, images: (images.length > 1 ? images.filter((image) => image !== NO_PICTURE) : images).slice(0, 2) };
    })
    .filter((category) => category.count > 0);
}
