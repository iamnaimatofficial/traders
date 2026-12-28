import { getCategories, getProducts } from '@/data/catalogue';
import { pageMetadata } from '@/lib/seo';
import { BottomBar, PhoneShopHeader } from '@/components/layout/phone-bars';
import { ProductBrowser } from '@/components/product/product-browser';

export const metadata = pageMetadata({ title: 'All products', path: '/products' });

export default async function Products() {
  const [products, categories] = await Promise.all([getProducts(), getCategories()]);
  return (
    <>
      <PhoneShopHeader />
      <ProductBrowser products={products} categories={categories} current="/products" title="All products" />
      <BottomBar current="products" />
    </>
  );
}
