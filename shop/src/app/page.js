import { Banknote, Package, ReceiptText, Truck } from 'lucide-react';
import { getCategories, getShop } from '@/data/catalogue';
import { ownBanner } from '@/lib/banner';
import { applyFilters } from '@/lib/filters';
import { homeLists } from '@/lib/home';
import { NO_PICTURE } from '@/lib/pos-products';
import { pageMetadata } from '@/lib/seo';
import { BottomBar, PhoneShopHeader } from '@/components/layout/phone-bars';
import { Banners } from '@/components/home/banners';
import { BuyAgain } from '@/components/home/buy-again';
import { Categories } from '@/components/home/categories';
import { Posters } from '@/components/home/posters';
import { SectionTitle } from '@/components/home/section-title';
import { ComingSoon } from '@/components/product/coming-soon';
import { ProductRow } from '@/components/product/product-card';
import { ProductLine } from '@/components/product/product-line';

export const generateMetadata = async () => pageMetadata(await getShop(), { path: '/' });

const ShortList = ({ title, note, products }) => (
  <section className="min-w-0 flex-1">
    <SectionTitle title={title} note={note} />
    <ul className="panel px-3.5 lg:px-5">
      {products.map((product) => (
        <ProductLine key={product.id} product={product} />
      ))}
    </ul>
  </section>
);

const FACTS = [
  { Icon: Truck, title: 'Delivered or collected', text: 'We bring it to you, or you collect it from us.' },
  { Icon: Banknote, title: 'Pay cash', text: 'Pay when you get your order. Nothing to pay online.' },
  { Icon: Package, title: 'Live stock', text: 'What you see is what we have now.' },
  { Icon: ReceiptText, title: 'Follow every step', text: 'Track your order, and cancel until we confirm it.' },
];

const Facts = () => (
  <section aria-label="How ordering works" className="panel px-4 py-4 lg:px-7 lg:py-6">
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 lg:gap-6">
      {FACTS.map(({ Icon, title, text }) => (
        <li key={title} className="flex gap-3.5 text-quiet">
          <Icon aria-hidden="true" className="size-7 shrink-0 text-blue" strokeWidth={1.5} />
          <span>
            <strong className="block text-ink">{title}</strong>
            {text}
          </span>
        </li>
      ))}
    </ul>
  </section>
);

/** A phone has no room for the footer, and needs this most. */
function PhoneContact({ business: { name, phones, address, hours } }) {
  if (phones.length === 0 && !address && !hours) return null;
  return (
    <section aria-label="Contact" className="flex flex-col gap-0.5 lg:hidden">
      <h2 dir="auto" className="text-[17px] leading-6 font-extrabold wrap-anywhere">
        {name}
      </h2>
      {address && (
        <p dir="auto" className="whitespace-pre-line text-quiet">
          {address}
        </p>
      )}
      {hours && <p className="text-quiet">{hours}</p>}
      {phones.map(({ text, href }) => (
        <a key={text} href={href} className="flex min-h-11 items-center self-start font-bold underline underline-offset-3">
          Call {text}
        </a>
      ))}
    </section>
  );
}

export default async function Home() {
  const [{ products, design, business, palette }, categories] = await Promise.all([getShop(), getCategories()]);
  const { best, rising, fresh } = homeLists(products);
  const packs = applyFilters(products, { stock: 'in' }).filter(({ image }) => image !== NO_PICTURE);
  const banners = design?.banners.length ? design.banners : [ownBanner(packs.slice(0, 5), palette)];

  return (
    <>
      <PhoneShopHeader />
      <main id="main">
        <h1 className="sr-only">{business.name}, order online</h1>
        <Banners banners={banners} />
        <div className="wrap flex flex-col gap-8 pt-5 pb-8 lg:gap-13 lg:pt-10 lg:pb-16">
          {design?.posters.length > 0 && <Posters posters={design.posters} />}
          {products.length === 0 && <ComingSoon />}
          {categories.length > 0 && <Categories categories={categories} packs={packs} />}
          <BuyAgain shown={[...best.products, ...rising, ...fresh].map(({ id }) => id)} />
          {best.products.length > 0 && (
            <section>
              <SectionTitle title={best.ranked ? 'Best sellers this month' : 'Featured'} note={best.ranked ? 'In the most orders over the last 30 days' : undefined} href="/products" link="See all products" />
              <ProductRow products={best.products} ranked={best.ranked} />
            </section>
          )}
          {rising.length + fresh.length > 0 && (
            <div className="flex flex-col gap-8 lg:flex-row lg:gap-6">
              {rising.length > 0 && <ShortList title="Selling faster this month" note="In more orders than the month before" products={rising} />}
              {fresh.length > 0 && <ShortList title="New in the shop" note="Added in the last 30 days" products={fresh} />}
            </div>
          )}
          <Facts />
          <PhoneContact business={business} />
        </div>
      </main>
      <BottomBar current="home" />
    </>
  );
}
