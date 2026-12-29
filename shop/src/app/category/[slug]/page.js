import { notFound } from 'next/navigation';
import { getCategories, getProducts, getShop } from '@/data/catalogue';
import { orPlaceholder } from '@/lib/paths';
import { breadcrumbJsonLd, pageMetadata } from '@/lib/seo';
import { JsonLd } from '@/components/json-ld';
import { BottomBar, PhoneShopHeader } from '@/components/layout/phone-bars';
import { ProductBrowser } from '@/components/product/product-browser';

const findCategory = async (params) => {
  const { slug } = await params;
  return (await getCategories()).find((category) => category.slug === slug) ?? notFound();
};

export const generateStaticParams = async () => orPlaceholder(await getCategories());

export async function generateMetadata({ params }) {
  const shop = await getShop();
  if (shop.away) return {};
  const { slug, name } = await findCategory(params);
  return pageMetadata(shop, { title: name, description: `${name}, with live prices and stock. Order online and pay cash on delivery.`, path: `/category/${slug}` });
}

export default async function Category({ params }) {
  const { slug, name } = await findCategory(params);
  const [products, categories] = await Promise.all([getProducts(), getCategories()]);
  const path = `/category/${slug}`;
  return (
    <>
      <JsonLd data={breadcrumbJsonLd([{ name: 'Home', path: '/' }, { name, path }])} />
      <PhoneShopHeader />
      <ProductBrowser products={products.filter((product) => product.category.slug === slug)} categories={categories} current={path} title={name} />
      <BottomBar current="products" />
    </>
  );
}
