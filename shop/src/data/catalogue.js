import { cache } from 'react';
import { cacheLife, cacheTag } from 'next/cache';
import { PHASE_PRODUCTION_BUILD } from 'next/constants';
import { toBusiness } from '@/lib/business';
import { OWN, paletteOf } from '@/lib/palette';
import { settings } from '@/lib/settings';
import { toShop } from '@/lib/pos-products';
import { askPos } from './pos';
import { sampleCategories, sampleProducts } from './samples';

// The only file that knows where products come from: the POS, or samples when there is no POS.

/** The last good answer, for when the POS is away and what was kept has run out. */
let known = null;

/** Whose shop it is and how it looks, before the POS says so. */
const PLAIN = { business: toBusiness(null, settings), palette: OWN, about: '' };

/** Shown until the POS answers. `away` makes every page say so, because an empty shop would look like one with nothing to sell. */
const AWAY = { ...PLAIN, products: [], categories: [], minimumOrder: 0, design: null, away: true };

const PUT_RIGHT = {
  401: 'POS_KEY must be the same as SHOP_API_KEY on the POS server.',
  404: 'Set SHOP_API_KEY on the POS server and publish that server again, and check POS_URL.',
};

/** An open shop, with customers in it: not one being built, and not one on a developer's computer. */
const isOpen = () => process.env.NEXT_PHASE !== PHASE_PRODUCTION_BUILD && process.env.NODE_ENV !== 'development';

async function readShop() {
  'use cache';
  cacheTag('products');
  if (!settings.pos) {
    cacheLife('max');
    return { ...PLAIN, products: sampleProducts, categories: sampleCategories, minimumOrder: 0, design: null };
  }
  try {
    const answer = await askPos('catalogue');
    const places = { pos: settings.pos.url, pictures: settings.pos.pictures };
    known = {
      ...toShop(answer, places),
      business: toBusiness(answer.business, settings, places),
      palette: paletteOf(answer.design?.look),
      about: answer.design?.look?.about ?? '',
    };
  } catch (error) {
    if (!known) {
      // This must fail in an open shop: then Next.js keeps the last good page instead of replacing it with "away".
      if (isOpen()) throw error;
      console.warn('The POS did not give its products, so the shop says "not available" until it does.', error.status ?? error.name, error.message, PUT_RIGHT[error.status] ?? '');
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

/** Categories with something to show, and how many products each has. */
export async function getCategories() {
  const { categories, products } = await getShop();
  return categories
    .map((category) => ({ ...category, count: products.filter((product) => product.category.slug === category.slug).length }))
    .filter((category) => category.count > 0);
}
