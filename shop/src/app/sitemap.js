import { getCategories, getProducts } from '@/data/catalogue';
import { settings } from '@/lib/settings';

export default async function sitemap() {
  if (!settings.live) return [];
  const [products, categories] = await Promise.all([getProducts(), getCategories()]);
  const paths = ['/', '/products', '/quick-order', ...categories.map(({ slug }) => `/category/${slug}`), ...products.map(({ slug }) => `/product/${slug}`)];
  return paths.map((path) => ({ url: new URL(path, settings.url).href }));
}
