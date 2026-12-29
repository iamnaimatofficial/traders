import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Banknote, ChevronRight, ReceiptText, Truck } from 'lucide-react';
import { getProduct, getProducts, getShop } from '@/data/catalogue';
import { formatRupees } from '@/lib/money';
import { orPlaceholder } from '@/lib/paths';
import { breadcrumbJsonLd, pageMetadata, productJsonLd } from '@/lib/seo';
import { boughtWith, similarTo, suggestFor } from '@/lib/suggest';
import { CartLink } from '@/components/layout/cart-link';
import { PhoneTitleBar } from '@/components/layout/phone-bars';
import { JsonLd } from '@/components/json-ld';
import { SectionTitle } from '@/components/home/section-title';
import { BoughtTogether } from '@/components/product/bought-together';
import { BuyBox } from '@/components/product/buy-box';
import { ProductRow, packPrice } from '@/components/product/product-card';
import { ProductPicture } from '@/components/product/product-picture';
import { StockLabel } from '@/components/product/stock-label';

const findProduct = async (params) => (await getProduct((await params).slug)) ?? notFound();

export const generateStaticParams = async () => orPlaceholder(await getProducts());

const describe = ({ name, units }) => `${name}. ${units.map((unit) => `${unit.name} ${formatRupees(unit.price)}`).join(', ')}. Live stock and cash on delivery.`;

export async function generateMetadata({ params }) {
  const shop = await getShop();
  if (shop.away) return {};
  const product = await findProduct(params);
  return pageMetadata(shop, { title: product.name, description: describe(product), path: `/product/${product.slug}` });
}

const PROMISES = [
  { Icon: Truck, text: 'Delivered to you, or collect it from us.' },
  { Icon: Banknote, text: 'Pay cash when you get it.' },
  { Icon: ReceiptText, text: 'You can cancel until we confirm the order.' },
];

const WHY = { together: 'Often bought together', best: 'Best sellers this month', featured: 'Featured' };

export default async function ProductPage({ params }) {
  const product = await findProduct(params);
  const shop = await getShop();
  const { products } = shop;
  const { category } = product;
  const together = product.stock.state === 'out' ? [] : boughtWith([product.id], products, 2);
  const similar = similarTo(product, products, 5).filter(({ id }) => !together.some((other) => other.id === id));
  const others = similar.length ? { title: `Similar in ${category.name}`, products: similar } : suggestFor([product.id, ...together.map(({ id }) => id)], products, 5);
  const trail = [
    { name: 'Home', path: '/' },
    { name: category.name, path: `/category/${category.slug}` },
    { name: product.name, path: `/product/${product.slug}` },
  ];

  return (
    <>
      <JsonLd data={productJsonLd(shop, product)} />
      <JsonLd data={breadcrumbJsonLd(trail)} />
      <PhoneTitleBar title={category.name} back={{ href: `/category/${category.slug}`, label: `Back to ${category.name}` }}>
        <CartLink className="grid size-11 place-items-center rounded-control" />
      </PhoneTitleBar>
      <main id="main" className="pb-23 max-[22.4rem]:pb-36 lg:wrap lg:pt-3 lg:pb-16">
        <nav aria-label="Breadcrumb" className="hidden text-sm text-quiet lg:block">
          <ol className="flex items-center gap-1">
            {trail.map(({ name, path }, index) => (
              <li key={path} className="flex items-center gap-1">
                {index > 0 && <ChevronRight aria-hidden="true" className="size-3.5" />}
                {index < trail.length - 1 ? (
                  <Link href={path} className="flex min-h-11 items-center underline underline-offset-3 hover:text-ink">
                    {name}
                  </Link>
                ) : (
                  <span aria-current="page" className="text-ink">
                    {name}
                  </span>
                )}
              </li>
            ))}
          </ol>
        </nav>
        <div className="lg:grid lg:grid-cols-2 lg:items-start lg:gap-10 lg:pt-2 lg:pb-12">
          <div className="border-line bg-white p-4 max-lg:border-b lg:rounded-card lg:border lg:p-8">
            <ProductPicture product={product} width={440} morph loading="eager" fetchPriority="high" className="mx-auto h-[min(16.875rem,34svh)] w-full lg:h-115" />
          </div>
          <div className="flex flex-col gap-5 px-4 py-5 lg:p-0">
            <div className="flex flex-col gap-1 lg:gap-1.5">
              <h1 className="text-2xl leading-7.5 font-extrabold tracking-[-0.02em] text-balance wrap-anywhere lg:text-[32px] lg:leading-10">{product.name}</h1>
              <div className="flex flex-wrap items-center gap-x-4.5 gap-y-1 text-sm text-quiet lg:text-[15px]">
                <StockLabel product={product} />
                {product.printed && <span>{packPrice(product)}</span>}
                <span>Code {product.sku}</span>
              </div>
            </div>
            {product.description && <p className="whitespace-pre-line text-quiet wrap-anywhere">{product.description}</p>}
            <BuyBox key={product.id} product={product} />
            <ul className="flex flex-col gap-2.5 border-t border-line pt-4.5">
              {PROMISES.map(({ Icon, text }) => (
                <li key={text} className="flex gap-3">
                  <Icon aria-hidden="true" className="size-5.5 shrink-0 text-blue" strokeWidth={1.7} />
                  {text}
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className="flex flex-col gap-8 px-4 lg:gap-12 lg:p-0">
          {together.length > 0 && <BoughtTogether key={product.id} products={[product, ...together]} />}
          {others.products.length > 0 && (
            <section aria-labelledby="similar">
              <SectionTitle id="similar" title={others.title ?? WHY[others.why]} />
              <ProductRow products={others.products} />
            </section>
          )}
        </div>
      </main>
    </>
  );
}
