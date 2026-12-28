'use client';

import { Suspense, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Search } from 'lucide-react';
import { readFilters, writeFilters } from '@/lib/filters';
import { cn } from '@/lib/utils';

const LIST = '/products';

function Field({ className, ...props }) {
  return (
    <form action={LIST} role="search" className={className} onSubmit={props.onSubmit}>
      <label className="flex items-center gap-3 rounded-xl bg-canvas px-4 text-quiet focus-within:outline-3 focus-within:outline-mint">
        <Search aria-hidden="true" className="size-5 shrink-0" />
        <input
          type="search"
          name="q"
          autoComplete="off"
          enterKeyHint="search"
          aria-label="Search products"
          placeholder="Name, SKU or barcode"
          className="h-11.5 min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-quiet lg:h-12"
          value={props.value}
          defaultValue={props.defaultValue}
          onChange={props.onChange}
          onBlur={props.onBlur}
        />
      </label>
    </form>
  );
}

// On the product list the results follow every letter. On other pages, Enter opens the list.
function LiveSearch({ className }) {
  const router = useRouter();
  const listing = usePathname() === LIST;
  const filters = readFilters(useSearchParams());
  const [typed, setTyped] = useState(null);
  const value = typed ?? (listing ? filters.q : '');

  const show = (q) => {
    const query = writeFilters({ ...filters, q });
    window.history.replaceState(null, '', query ? `${LIST}?${query}` : LIST);
  };

  return (
    <Field
      className={className}
      value={value}
      onChange={(event) => {
        setTyped(event.target.value);
        if (listing) show(event.target.value);
      }}
      onBlur={() => listing && setTyped(null)}
      onSubmit={(event) => {
        event.preventDefault();
        if (listing) show(value);
        else router.push(value.trim() ? `${LIST}?${writeFilters({ q: value.trim(), stock: null, price: [], sort: 'popular' })}` : LIST);
        setTyped(null);
        event.currentTarget.querySelector('input').blur();
      }}
    />
  );
}

export const SearchBox = ({ className }) => (
  <Suspense fallback={<Field className={cn(className)} defaultValue="" />}>
    <LiveSearch className={cn(className)} />
  </Suspense>
);
