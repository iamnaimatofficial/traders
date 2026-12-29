import Link from 'next/link';
import { getCategories, getShop } from '@/data/catalogue';
import { aboutShop } from '@/lib/about';
import { cn } from '@/lib/utils';
import { Logo } from './logo';

const Column = ({ title, children }) => (
  <div className="flex min-w-40 flex-1 flex-col">
    <h2 className="pb-1.5 font-bold text-white">{title}</h2>
    {children}
  </div>
);

const item = 'flex min-h-11 items-center underline-offset-4 [a&]:hover:text-white [a&]:hover:underline';

export async function SiteFooter() {
  const largest = (await getCategories()).toSorted((a, b) => b.count - a.count).slice(0, 3);
  const shop = await getShop();
  const { phones, address, hours } = shop.business;
  return (
    <footer className="mt-auto hidden border-t-6 border-yellow bg-navy text-on-navy lg:block">
      <div className="wrap flex flex-wrap gap-8 py-10">
        <div className="flex-[2_1_17.5rem]">
          <Logo onDark />
          <p dir="auto" className="max-w-75 pt-3.5 wrap-anywhere">
            {aboutShop(shop)}
          </p>
        </div>
        <Column title="Shop">
          <Link href="/products" className={item}>
            All products
          </Link>
          {largest.map(({ slug, name }) => (
            <Link key={slug} href={`/category/${slug}`} className={item}>
              {name}
            </Link>
          ))}
        </Column>
        <Column title="Orders">
          <Link href="/quick-order" className={item}>
            Quick order
          </Link>
          <Link href="/orders" className={item}>
            My orders
          </Link>
          <Link href="/orders/find" className={item}>
            Find an order
          </Link>
        </Column>
        {(phones.length > 0 || address || hours) && (
          <Column title="Contact">
            {phones.map(({ text, href }) => (
              <a key={text} href={href} className={item}>
                {text}
              </a>
            ))}
            {address && (
              <span dir="auto" className={cn(item, 'max-w-70 py-1.5 whitespace-pre-line')}>
                {address}
              </span>
            )}
            {hours && <span className={item}>{hours}</span>}
          </Column>
        )}
      </div>
    </footer>
  );
}
