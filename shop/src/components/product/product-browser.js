'use client';

import { Suspense, useId, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ListPlus, Search, SlidersHorizontal } from 'lucide-react';
import { changeFilters } from '@/lib/address';
import { NO_FILTERS, applyFilters, countFilters, packWords, printedPrices, readFilters } from '@/lib/filters';
import { formatRupees } from '@/lib/money';
import { capital, count } from '@/lib/words';
import { cn } from '@/lib/utils';
import { Button, buttonVariants } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Sheet, SheetClose, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { ComingSoon } from './coming-soon';
import { ProductGrid } from './product-card';

const SORT_NAMES = { popular: 'Best selling', name: 'Name', low: 'Price, low to high', high: 'Price, high to low' };

function Tick({ checked, onChange, children }) {
  const id = useId();
  return (
    <label htmlFor={id} className="flex min-h-11 items-center gap-3 text-[15px]">
      <Checkbox id={id} checked={checked} onCheckedChange={onChange} />
      {children}
    </label>
  );
}

const toggled = (list, value, on) => (on ? [...new Set([...list, value])].toSorted((a, b) => (typeof a === 'number' ? a - b : a.localeCompare(b))) : list.filter((each) => each !== value));

function Filters({ filters, prices, packs, heading: Heading = 'h2' }) {
  return (
    <>
      <div>
        <Heading className="pb-1 text-base leading-5.5 font-bold">Availability</Heading>
        <Tick checked={filters.stock === 'in'} onChange={(on) => changeFilters({ stock: on ? 'in' : null })}>
          In stock only
        </Tick>
      </div>
      {prices.length > 1 && (
        <div>
          <Heading className="pb-1 text-base leading-5.5 font-bold">Price on the pack</Heading>
          {prices.map((price) => (
            <Tick key={price} checked={filters.price.includes(price)} onChange={(on) => changeFilters((now) => ({ price: toggled(now.price, price, on) }))}>
              {formatRupees(price)} pack
            </Tick>
          ))}
        </div>
      )}
      {packs.length > 0 && (
        <div>
          <Heading className="pb-1 text-base leading-5.5 font-bold">Sold by</Heading>
          {packs.map((word) => (
            <Tick key={word} checked={filters.pack.includes(word)} onChange={(on) => changeFilters((now) => ({ pack: toggled(now.pack, word, on) }))}>
              {capital(word)}
            </Tick>
          ))}
        </div>
      )}
    </>
  );
}

const PART = 40;

/** Hundreds of cards at once would freeze a slow phone, so a long list comes in parts. */
function InParts({ products, about }) {
  const [{ most, of }, set] = useState({ most: PART, of: about });
  const setMost = (now) => set({ most: now, of: about });
  // Another list starts from the top. Not with a key: a list made anew makes React animate every picture,
  // and what a customer taps while it prepares that is lost.
  if (of !== about) setMost(PART);
  const list = useRef(null);
  const more = () => {
    flushSync(() => setMost(most + PART));
    list.current.querySelectorAll('article')[most]?.querySelector('a')?.focus({ preventScroll: true });
  };
  return (
    <div ref={list} className="flex flex-col gap-6">
      <ProductGrid products={products.slice(0, most)} eager={5} heading="h2" />
      {products.length > most && (
        <div className="flex flex-col items-center gap-2.5">
          <p className="text-sm leading-5 text-quiet">
            {most} of {count(products.length, 'product')}
          </p>
          <Button variant="outline" onClick={more}>
            Show more products
          </Button>
        </div>
      )}
    </div>
  );
}

function View({ products, categories, current, title, filters }) {
  const [choosing, setChoosing] = useState(false);
  const shown = applyFilters(products, filters);
  const on = countFilters(filters);
  const links = [{ href: '/products', name: 'All products', count: null }, ...categories.map(({ slug, name, count: inside }) => ({ href: `/category/${slug}`, name, count: inside }))];
  const heading = filters.q.trim() ? `Results for “${filters.q.trim()}”` : title;
  const choices = { filters, prices: printedPrices(products), packs: packWords(products) };

  // Next.js keeps a page it leaves. The filters must not be open when the customer comes back.
  useLayoutEffect(() => () => setChoosing(false), []);

  return (
    <>
      <nav aria-label="Categories" className="no-bar flex gap-2 overflow-x-auto border-b border-line bg-white px-4 py-2.5 lg:hidden">
        {links.map(({ href, name }) => (
          <Link
            key={href}
            href={href}
            aria-current={href === current ? 'page' : undefined}
            className={cn('flex min-h-11 shrink-0 items-center rounded-control px-3.5 font-semibold inset-ring inset-ring-line-strong', href === current && 'bg-navy text-white inset-ring-navy')}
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
                className={cn('-ml-3 flex min-h-11 items-center justify-between rounded-control px-3 hover:bg-tint', href === current && 'bg-tint font-bold shadow-[inset_3px_0_0_var(--color-yellow)]')}
              >
                {name}
                {inside !== null && <span className="font-normal text-quiet">{inside}</span>}
              </Link>
            ))}
          </div>
          <Filters {...choices} />
        </aside>
        <main id="main" className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 lg:pb-4.5">
            <div className="min-w-0">
              <h1 className="title-page wrap-anywhere">{heading}</h1>
              <p role="status" className="text-sm leading-5 text-quiet lg:text-[15px]">
                {count(shown.length, 'product')}
              </p>
            </div>
            <div className="flex w-full items-center gap-2.5 sm:w-auto">
              <Sheet open={choosing} onOpenChange={setChoosing}>
                <SheetTrigger render={<Button variant="outline" size="sm" className="px-3.5 lg:hidden" />}>
                  <SlidersHorizontal aria-hidden="true" />
                  Filters
                  {on > 0 && <span className="grid min-w-5 place-items-center rounded-full bg-yellow px-1.25 text-xs leading-5 font-extrabold text-navy">{on}</span>}
                </SheetTrigger>
                <SheetContent side="bottom" className="rounded-t-xl p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
                  <SheetTitle className="pb-4">Filters</SheetTitle>
                  <div className="flex flex-col gap-4">
                    <Filters {...choices} heading="h3" />
                  </div>
                  <SheetClose render={<Button className="mt-5 w-full" />}>Show {count(shown.length, 'product')}</SheetClose>
                </SheetContent>
              </Sheet>
              <label className="flex flex-1 items-center gap-2.5 text-[15px] text-quiet max-sm:justify-end">
                <span className="max-lg:sr-only">Sort by</span>
                <NativeSelect value={filters.sort} onChange={(event) => changeFilters({ sort: event.target.value })}>
                  {Object.entries(SORT_NAMES).map(([value, name]) => (
                    <NativeSelectOption key={value} value={value}>
                      {name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </label>
              <Link href="/quick-order" className={buttonVariants({ variant: 'outline', size: 'sm', className: 'max-lg:hidden' })}>
                <ListPlus aria-hidden="true" />
                Order from a list
              </Link>
            </div>
          </div>
          {shown.length > 0 ? (
            <InParts about={JSON.stringify(filters)} products={shown} />
          ) : products.length === 0 ? (
            <ComingSoon />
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
