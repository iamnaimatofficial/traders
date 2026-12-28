import { notFound } from 'next/navigation';
import { getCategories, getProducts } from '@/data/catalogue';
import { breadcrumbJsonLd, pageMetadata } from '@/lib/seo';
import { JsonLd } from '@/components/json-ld';
import { BottomBar, PhoneShopHeader } from '@/components/layout/phone-bars';
import { ProductBrowser } from '@/components/product/product-browser';

const findCategory = async (params) => {
  const { slug } = await params;
  return (await getCategories()).find((category) => category.slug === slug) ?? notFound();
};

export const generateStaticParams = async () => (await getCategories()).map(({ slug }) => ({ slug }));

export async function generateMetadata({ params }) {
  const { slug, name } = await findCategory(params);
  return pageMetadata({ title: name, description: `${name} by the packet or the carton, with live stock and cash on delivery.`, path: `/category/${slug}` });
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
