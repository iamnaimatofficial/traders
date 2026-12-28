import { cache } from 'react';
import { cacheLife, cacheTag } from 'next/cache';
import { settings } from '@/lib/settings';
import { NO_PICTURE, toShop } from '@/lib/pos-products';
import { askPos } from './pos';
import { sampleCategories, sampleProducts } from './samples';

// The only file that knows where products come from: the POS, or samples when there is no POS.

/** The last good answer, for when the POS is away and what was kept has run out. */
let known = null;

async function readShop() {
  'use cache';
  cacheTag('products');
  if (!settings.pos) {
    cacheLife('max');
    return { products: sampleProducts, categories: sampleCategories, minimumOrder: 0 };
  }
  // Asked again after 30 seconds. While the POS is away the last answer goes on being shown.
  cacheLife({ stale: 300, revalidate: 30, expire: 86_400 });
  try {
    known = toShop(await askPos('catalogue'), { pos: settings.pos.url, pictures: settings.pos.pictures });
  } catch (error) {
    if (!known) throw error;
    console.error('Showing the last known products:', error.status ?? error.name, error.message);
  }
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
