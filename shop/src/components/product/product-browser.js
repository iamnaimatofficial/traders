'use client';

import { Suspense, useId, useLayoutEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Search, SlidersHorizontal } from 'lucide-react';
import { NO_FILTERS, applyFilters, countFilters, packetPrices, readFilters, writeFilters } from '@/lib/filters';
import { count } from '@/lib/words';
import { cn } from '@/lib/utils';
import { Button, buttonVariants } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Sheet, SheetClose, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { ProductGrid } from './product-card';

const SORT_NAMES = { popular: 'Most popular', name: 'Name', low: 'Price, low to high', high: 'Price, high to low' };

function Tick({ checked, onChange, children }) {
  const id = useId();
  return (
    <label htmlFor={id} className="flex min-h-11 items-center gap-3 text-[15px]">
      <Checkbox id={id} checked={checked} onCheckedChange={onChange} />
      {children}
    </label>
  );
}

function Filters({ filters, change, prices, heading: Heading = 'h2' }) {
  const toggle = (price, on) => change({ price: on ? [...filters.price, price].toSorted((a, b) => a - b) : filters.price.filter((each) => each !== price) });
  return (
    <>
      <div>
        <Heading className="pb-1 text-base leading-5.5 font-bold">Availability</Heading>
        <Tick checked={filters.stock === 'in'} onChange={(on) => change({ stock: on ? 'in' : null })}>
          In stock only
        </Tick>
      </div>
      <div>
        <Heading className="pb-1 text-base leading-5.5 font-bold">Packet price</Heading>
        {prices.map((price) => (
          <Tick key={price} checked={filters.price.includes(price)} onChange={(on) => toggle(price, on)}>
            Rs {price} packets
          </Tick>
        ))}
      </div>
    </>
  );
}

function View({ products, categories, current, title, filters }) {
  const [choosing, setChoosing] = useState(false);
  const shown = applyFilters(products, filters);
  const on = countFilters(filters);
  const links = [{ href: '/products', name: 'All products', count: null }, ...categories.map(({ slug, name, count: inside }) => ({ href: `/category/${slug}`, name, count: inside }))];
  const heading = filters.q.trim() ? `Results for “${filters.q.trim()}”` : title;
  const prices = packetPrices(products);

  // Next.js keeps a page it leaves. The filters must not be open when the customer comes back.
  useLayoutEffect(() => () => setChoosing(false), []);

  // Only the address changes, so the list answers at once without asking the server.
  const change = (part) => {
    const query = writeFilters({ ...filters, ...part });
    window.history.replaceState(null, '', query ? `?${query}` : window.location.pathname);
  };

  return (
    <>
      <nav aria-label="Categories" className="no-bar flex gap-2 overflow-x-auto bg-white px-4 py-3 shadow-[0_1px_0_var(--color-line)] lg:hidden">
        {links.map(({ href, name }) => (
          <Link
            key={href}
            href={href}
            aria-current={href === current ? 'page' : undefined}
            className={cn('flex min-h-11 shrink-0 items-center rounded-full px-4 text-[15px] font-semibold inset-ring inset-ring-choice', href === current && 'bg-navy text-white inset-ring-navy')}
          >
            {name}
          </Link>
        ))}
      </nav>
      <div className="wrap flex flex-1 items-start gap-7 pt-4 pb-6 lg:pt-7 lg:pb-16">
        <aside aria-label="Filters" className="hidden w-55 shrink-0 flex-col gap-6 lg:flex">
          <div>
            <h2 className="pb-2 text-base leading-5.5 font-bold">Category</h2>
            {links.map(({ href, name, count: inside }) => (
              <Link
                key={href}
                href={href}
                aria-current={href === current ? 'page' : undefined}
                className={cn('-ml-3 flex min-h-11 items-center justify-between rounded-[10px] px-3 text-[15px] font-medium hover:bg-white', href === current && 'bg-pressed font-bold hover:bg-pressed')}
              >
                {name}
                {inside !== null && <span className="font-normal text-quiet">{inside}</span>}
              </Link>
            ))}
          </div>
          <Filters filters={filters} change={change} prices={prices} />
        </aside>
        <main id="main" className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 lg:pb-4.5">
            <div className="min-w-0">
              <h1 className="text-[19px] leading-6 font-bold tracking-[-0.016em] wrap-anywhere lg:text-[28px] lg:leading-8.5 lg:tracking-[-0.022em]">{heading}</h1>
              <p role="status" className="text-sm leading-5 text-quiet lg:text-[15px]">
                {count(shown.length, 'product')}
              </p>
            </div>
            <div className="flex w-full items-center gap-2.5 sm:w-auto">
              <Sheet open={choosing} onOpenChange={setChoosing}>
                <SheetTrigger render={<Button variant="outline" size="sm" className="px-3.5 lg:hidden" />}>
                  <SlidersHorizontal aria-hidden="true" />
                  Filters
                  {on > 0 && <span className="grid min-w-5 place-items-center rounded-full bg-mint px-1.25 text-xs leading-5 font-extrabold text-navy">{on}</span>}
                </SheetTrigger>
                <SheetContent side="bottom" className="rounded-t-[20px] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
                  <SheetTitle className="pb-4">Filters</SheetTitle>
                  <div className="flex flex-col gap-4">
                    <Filters filters={filters} change={change} prices={prices} heading="h3" />
                  </div>
                  <SheetClose render={<Button className="mt-5 w-full" />}>Show {count(shown.length, 'product')}</SheetClose>
                </SheetContent>
              </Sheet>
              <label className="flex flex-1 items-center gap-2.5 text-[15px] text-quiet max-sm:justify-end">
                <span className="max-lg:sr-only">Sort by</span>
                <NativeSelect value={filters.sort} onChange={(event) => change({ sort: event.target.value })}>
                  {Object.entries(SORT_NAMES).map(([value, name]) => (
                    <NativeSelectOption key={value} value={value}>
                      {name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </label>
            </div>
          </div>
          {shown.length > 0 ? (
            <ProductGrid products={shown} eager={4} heading="h2" />
          ) : (
            <div className="panel flex flex-col items-center gap-3.5 px-5 py-12 text-center lg:py-16">
              <Search aria-hidden="true" className="size-8 text-quiet" />
              <p className="text-base leading-6 text-quiet">
                <strong className="block text-lg text-ink">No products match.</strong>
                Check the spelling, or clear the search and filters.
              </p>
              <Link href="/products" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                Show all products
              </Link>
            </div>
          )}
        </main>
      </div>
    </>
  );
}

const Filtered = (props) => <View {...props} filters={readFilters(useSearchParams())} />;

/** The whole list is in the page itself. What the address asks for is applied as soon as the page can read it. */
export const ProductBrowser = (props) => (
  <Suspense fallback={<View {...props} filters={NO_FILTERS} />}>
    <Filtered {...props} />
  </Suspense>
);
