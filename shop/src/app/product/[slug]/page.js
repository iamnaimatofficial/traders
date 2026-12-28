import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Banknote, ChevronRight, Truck } from 'lucide-react';
import { getProduct, getProducts, getShop } from '@/data/catalogue';
import { applyFilters } from '@/lib/filters';
import { formatRupees } from '@/lib/money';
import { orPlaceholder } from '@/lib/paths';
import { breadcrumbJsonLd, pageMetadata, productJsonLd } from '@/lib/seo';
import { count, one } from '@/lib/words';
import { CartLink } from '@/components/layout/cart-link';
import { PhoneTitleBar } from '@/components/layout/phone-bars';
import { JsonLd } from '@/components/json-ld';
import { BuyBox } from '@/components/product/buy-box';
import { ProductRow } from '@/components/product/product-card';
import { ProductPicture } from '@/components/product/product-picture';
import { StockLabel } from '@/components/product/stock-label';

const findProduct = async (params) => (await getProduct((await params).slug)) ?? notFound();

export const generateStaticParams = async () => orPlaceholder(await getProducts());

const describe = ({ name, units }) => `${name}. ${units.map((unit) => `${unit.name} ${formatRupees(unit.price)}`).join(', ')}. Live stock and cash on delivery.`;

export async function generateMetadata({ params }) {
  if ((await getShop()).away) return {};
  const product = await findProduct(params);
  return pageMetadata({ title: product.name, description: describe(product), path: `/product/${product.slug}` });
}

const Fact = ({ name, children }) => (
  <div className="flex justify-between gap-4 border-t py-2.75 text-[15px] leading-5.5">
    <dt className="text-quiet">{name}</dt>
    <dd className="text-right font-medium">{children}</dd>
  </div>
);

export default async function ProductPage({ params }) {
  const product = await findProduct(params);
  const { category, units } = product;
  const single = units.find((unit) => unit.size === 1);
  const packs = units.filter((unit) => unit.size > 1);
  const related = applyFilters(await getProducts(), { stock: 'in' })
    .filter((each) => each.id !== product.id)
    .toSorted((a, b) => (b.category.slug === category.slug) - (a.category.slug === category.slug))
    .slice(0, 5);
  const trail = [
    { name: 'Home', path: '/' },
    { name: category.name, path: `/category/${category.slug}` },
    { name: product.name, path: `/product/${product.slug}` },
  ];

  return (
    <>
      <JsonLd data={productJsonLd(product)} />
      <JsonLd data={breadcrumbJsonLd(trail)} />
      <PhoneTitleBar title="" back={{ href: `/category/${category.slug}`, label: `Back to ${category.name}` }}>
        <CartLink className="grid size-11 place-items-center rounded-full" />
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
        <div className="lg:grid lg:grid-cols-[1.1fr_1fr] lg:items-start lg:gap-10 lg:pt-2.5 lg:pb-12">
          <div style={{ background: product.tint }} className="grid h-[min(20.625rem,40svh)] place-items-center overflow-hidden lg:h-135 lg:rounded-[20px]">
            <ProductPicture product={product} width={320} morph loading="eager" fetchPriority="high" className="max-lg:h-[min(17.375rem,34svh)] max-lg:w-auto lg:w-80" />
          </div>
          <div className="flex flex-col gap-4.5 bg-white px-4 pt-5 pb-6 lg:gap-5.5 lg:bg-transparent lg:p-0">
            <div className="flex flex-col gap-1.5 lg:gap-2">
              <h1 className="text-[25px] leading-7.75 font-extrabold tracking-[-0.025em] text-balance lg:text-[34px] lg:leading-10 lg:tracking-[-0.028em]">{product.name}</h1>
              <div className="flex flex-wrap items-center gap-x-4.5 gap-y-1 text-sm text-quiet lg:text-[15px]">
                <span>{product.sku}</span>
                <StockLabel product={product} className="lg:text-sm" />
              </div>
            </div>
            {product.description && <p className="text-[15px] leading-6 whitespace-pre-line text-quiet wrap-anywhere">{product.description}</p>}
            <BuyBox key={product.id} product={product} />
            <ul className="flex flex-col gap-3 text-[15px] leading-5.5">
              <li className="flex gap-3">
                <Truck aria-hidden="true" className="size-5.5 shrink-0 text-leaf" />
                Delivered to your shop, or collect it from ours.
              </li>
              <li className="flex gap-3">
                <Banknote aria-hidden="true" className="size-5.5 shrink-0 text-leaf" />
                Pay cash when you get it.
              </li>
            </ul>
            <dl>
              {packs.map(({ id, word, size }) => (
                <Fact key={id} name={`In ${one(word)}`}>
                  {single ? count(size, single.word) : size}
                </Fact>
              ))}
              <Fact name="Category">{category.name}</Fact>
            </dl>
          </div>
        </div>
        {related.length > 0 && <section className="px-4 pt-5.5 lg:p-0">
          <h2 className="pb-3 text-[19px] leading-6 font-bold tracking-[-0.016em] lg:pb-4 lg:text-[22px] lg:leading-7">You may also need</h2>
          <ProductRow products={related} />
        </section>}
      </main>
    </>
  );
}
