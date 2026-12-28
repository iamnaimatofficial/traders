import Image from 'next/image';
import Link from 'next/link';
import { Banknote, Package, Truck } from 'lucide-react';
import { getCategories, getProducts } from '@/data/catalogue';
import { applyFilters } from '@/lib/filters';
import { NO_PICTURE } from '@/lib/pos-products';
import { pageMetadata } from '@/lib/seo';
import { count } from '@/lib/words';
import { cn } from '@/lib/utils';
import { buttonVariants } from '@/components/ui/button';
import { BottomBar, PhoneShopHeader } from '@/components/layout/phone-bars';
import { LastOrder, RepeatLastOrder } from '@/components/orders/last-order';
import { ComingSoon } from '@/components/product/coming-soon';
import { isPhoto, pictureLook } from '@/components/product/product-picture';
import { ProductGrid, ProductRow } from '@/components/product/product-card';

export const metadata = pageMetadata({ path: '/' });

const H2 = 'pb-3 text-[19px] leading-6 font-bold tracking-[-0.016em] lg:pb-4 lg:text-[22px] lg:leading-7';

// Where each pack stands in the banner: tilt, how far it sinks, and its place on a phone (or none).
const SHELF = [
  { tilt: '-rotate-[11deg]', wide: 'lg:w-37 lg:-mb-8.5', phone: 'max-lg:hidden' },
  { tilt: '-rotate-6 max-lg:rotate-[14deg]', wide: 'lg:w-43 lg:-mb-6.5 lg:z-10', phone: 'max-lg:right-[-20px] max-lg:bottom-[22px] max-lg:w-24.5' },
  { tilt: 'max-lg:-rotate-3', wide: 'lg:w-51 lg:-mb-5 lg:z-20', phone: 'max-lg:right-[14px] max-lg:bottom-[-16px] max-lg:z-20 max-lg:w-29.5' },
  { tilt: 'rotate-6 max-lg:rotate-[9deg]', wide: 'lg:w-43 lg:-mb-6.5 lg:z-10', phone: 'max-lg:right-[58px] max-lg:bottom-[8px] max-lg:w-23' },
  { tilt: 'rotate-[11deg]', wide: 'lg:w-37 lg:-mb-8.5', phone: 'max-lg:hidden' },
];

const Banner = ({ products }) => (
  <section className="overflow-hidden bg-navy text-white max-lg:relative max-lg:mx-4 max-lg:mt-4 max-lg:h-49.5 max-lg:rounded-[20px]">
    <div className="lg:wrap flex min-h-full items-center gap-6 lg:min-h-92.5">
      <div className="flex flex-col items-start gap-4 max-lg:relative max-lg:z-30 max-lg:w-58 max-lg:p-5 lg:flex-[1_1_26rem] lg:gap-4.5 lg:py-11">
        <h1 className="text-[26px] leading-7.5 font-extrabold tracking-[-0.028em] text-balance lg:max-w-130 lg:text-[54px] lg:leading-[58px] lg:tracking-[-0.035em]">Fill your snack shelf in a few taps.</h1>
        <p className="max-w-110 text-lg leading-7 text-on-navy max-lg:hidden">See what is in stock, order in a minute, and pay cash when it arrives.</p>
        <div className="flex flex-wrap gap-3 lg:pt-1.5">
          <Link href="/products" className={buttonVariants({ variant: 'light', className: 'max-lg:min-h-11 max-lg:px-4.5 max-lg:text-[15px] lg:min-h-13 lg:px-6.5' })}>
            <span className="lg:hidden">Shop now</span>
            <span className="max-lg:hidden">Shop all products</span>
          </Link>
          <RepeatLastOrder variant="onNavy" className="min-h-13 max-lg:hidden" />
        </div>
      </div>
      <div aria-hidden="true" className="lg:flex lg:h-92.5 lg:flex-[1_1_35rem] lg:items-end lg:justify-center">
        {products.map((product, index) => (
          <Image
            key={product.id}
            src={product.image}
            alt=""
            width={204}
            height={275}
            loading="eager"
            className={cn('max-w-none max-lg:absolute lg:relative lg:-mx-6', isPhoto(product.image) && 'aspect-3/4 rounded-2xl bg-white object-contain p-2 shadow-lift', SHELF[index].tilt, SHELF[index].wide, SHELF[index].phone)}
          />
        ))}
      </div>
    </div>
  </section>
);

// The list of all products has the rest.
const MORE = 20;

const PROMISES = [
  { Icon: Package, title: 'Live stock', text: 'You can only order what we have.' },
  { Icon: Banknote, title: 'Cash on delivery', text: 'Nothing to pay online.' },
  { Icon: Truck, title: 'Track every order', text: 'See each step on your phone.' },
];

const Promises = () => (
  <ul className="wrap hidden grid-cols-3 gap-6 lg:grid">
    {PROMISES.map(({ Icon, title, text }) => (
      <li key={title} className="flex items-center gap-3.5 py-4.5 text-sm leading-5 text-quiet">
        <Icon aria-hidden="true" className="size-7 shrink-0 text-leaf" />
        <span>
          <strong className="block text-[15px] text-ink">{title}</strong>
          {text}
        </span>
      </li>
    ))}
  </ul>
);

const TILES = ['#ffe3b8', '#fff0b3', '#ffdce8', '#d5eef0'];

const Categories = ({ categories }) => (
  <section>
    <h2 className={H2}>Shop by category</h2>
    <ul className="grid grid-cols-4 gap-2.5 lg:gap-4">
      {categories.map(({ slug, name, count: inside, images }, index) => (
        <li key={slug}>
          <Link href={`/category/${slug}`} style={{ '--tile': TILES[index % TILES.length] }} className="group relative flex flex-col gap-1.75 rounded-card text-center text-sm leading-4.5 font-semibold lg:block lg:h-43 lg:overflow-hidden lg:bg-(--tile) lg:p-5 lg:text-left">
            <span aria-hidden="true" className="flex h-21 justify-center overflow-hidden rounded-card bg-(--tile) pt-2.5 lg:hidden">
              <Image src={images[0]} alt="" width={84} height={113} className={pictureLook(images[0], 'w-15.5 self-start')} />
            </span>
            <span className="line-clamp-2 text-[13px] leading-4 wrap-break-word lg:line-clamp-none lg:max-w-29 lg:text-[19px] lg:leading-6 lg:font-bold lg:tracking-[-0.015em]">{name}</span>
            <span className="block pt-1 text-sm leading-5 font-normal text-[#454c62] max-lg:sr-only">{count(inside, 'product')}</span>
            {images.map((image, place) => (
              <Image
                key={place}
                src={image}
                alt=""
                width={112}
                height={151}
                className={cn('absolute max-lg:hidden transition-transform duration-200 group-hover:-translate-y-1', isPhoto(image) && 'mix-blend-multiply', place ? '-right-3.5 -bottom-10 w-28 rotate-8' : 'right-13.5 -bottom-8.5 w-26 -rotate-9')}
              />
            ))}
          </Link>
        </li>
      ))}
    </ul>
  </section>
);

const Row = ({ title, products }) =>
  products.length > 0 && (
    <section>
      <h2 className={H2}>{title}</h2>
      <ProductRow products={products} />
    </section>
  );

export default async function Home() {
  const [products, categories] = await Promise.all([getProducts(), getCategories()]);
  const byPopularity = applyFilters(products, {});
  const featured = byPopularity.filter((product) => product.featured);
  const popular = byPopularity.filter((product) => product.popular);
  const more = applyFilters(products, { sort: 'name' })
    .filter((product) => !product.popular && !product.featured)
    .toSorted((a, b) => (a.stock.state === 'out') - (b.stock.state === 'out'))
    .slice(0, MORE);
  const shelf = byPopularity.filter((product) => product.image !== NO_PICTURE).slice(0, SHELF.length);

  return (
    <>
      <PhoneShopHeader />
      <main id="main">
        <Banner products={shelf} />
        <div className="bg-white shadow-[0_1px_0_var(--color-line)]">
          <Promises />
        </div>
        <div className="wrap flex flex-col gap-6 pt-5.5 pb-6 lg:gap-10 lg:pt-9 lg:pb-16">
          {products.length === 0 && <ComingSoon />}
          {categories.length > 0 && <Categories categories={categories} />}
          <LastOrder />
          <Row title="Featured" products={featured} />
          <Row title="Popular this month" products={popular} />
          {more.length > 0 && (
            <section>
              <div className="flex items-start justify-between gap-4">
                <h2 className={H2}>More products</h2>
                <Link href="/products" className={buttonVariants({ variant: 'quiet', size: 'sm', className: '-mt-2.5 -mr-3 px-3' })}>
                  See all products
                </Link>
              </div>
              <ProductGrid products={more} />
            </section>
          )}
        </div>
      </main>
      <BottomBar current="home" />
    </>
  );
}
