import { cacheLife, cacheTag } from 'next/cache';
import { sampleCategories, sampleProducts } from './samples';

// The only file that knows where products come from. Today it returns samples; later it asks the POS.

export async function getProducts() {
  'use cache';
  cacheLife('max');
  cacheTag('products');
  return sampleProducts;
}

export async function getProduct(slug) {
  'use cache';
  cacheLife('max');
  const product = (await getProducts()).find((each) => each.slug === slug) ?? null;
  cacheTag('products', `product:${product?.id ?? slug}`);
  return product;
}

/** Categories with something to show, and how many products each has. */
export async function getCategories() {
  'use cache';
  cacheLife('max');
  cacheTag('products');
  const products = await getProducts();
  return sampleCategories
    .map((category) => {
      const inside = products.filter((product) => product.category.slug === category.slug);
      return { ...category, count: inside.length, images: inside.toSorted((a, b) => (a.stock.state === 'out') - (b.stock.state === 'out') || (a.popular ?? 99) - (b.popular ?? 99)).slice(0, 2).map((product) => product.image) };
    })
    .filter((category) => category.count > 0);
}
