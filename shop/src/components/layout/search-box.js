'use client';

import { Suspense, useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Search } from 'lucide-react';
import { changeFilters } from '@/lib/address';
import { NO_FILTERS, readFilters, writeFilters } from '@/lib/filters';
import { cn } from '@/lib/utils';

const LIST = '/products';

function Field({ className, ...props }) {
  return (
    <form action={LIST} role="search" className={className} onSubmit={props.onSubmit}>
      <div className="flex rounded-control bg-white inset-ring inset-ring-line-strong">
        <input
          type="search"
          name="q"
          autoComplete="off"
          enterKeyHint="search"
          aria-label="Search products"
          placeholder="Name, code or barcode"
          className="h-11.5 min-w-0 flex-1 rounded-l-control bg-transparent px-4 text-base placeholder:text-quiet"
          value={props.value}
          onChange={props.onChange}
          onBlur={props.onBlur}
        />
        <button aria-label="Search" className="grid w-13 shrink-0 place-items-center rounded-r-control bg-navy text-white hover:bg-navy-soft">
          <Search aria-hidden="true" className="size-5" strokeWidth={2.2} />
        </button>
      </div>
    </form>
  );
}

/** Tells the box what the address says. Apart from the box, so what is typed while the page wakes up is not thrown away. */
function Address({ onChange }) {
  const listing = usePathname() === LIST;
  const { q } = readFilters(useSearchParams());
  useEffect(() => onChange(listing ? q : ''), [onChange, listing, q]);
  return null;
}

const isListing = () => window.location.pathname === LIST;

/** On the product list the results follow every letter. On other pages, Enter opens the list. */
export function SearchBox({ className }) {
  const router = useRouter();
  const [searched, setSearched] = useState('');
  const [typed, setTyped] = useState(null);

  return (
    <>
      <Field
        className={cn(className)}
        value={typed ?? searched}
        onChange={(event) => {
          setTyped(event.target.value);
          if (isListing()) changeFilters({ q: event.target.value });
        }}
        onBlur={() => isListing() && setTyped(null)}
        onSubmit={(event) => {
          event.preventDefault();
          const box = event.currentTarget.elements.q;
          const q = box.value.trim();
          if (isListing()) changeFilters({ q: box.value });
          else router.push(q ? `${LIST}?${writeFilters({ ...NO_FILTERS, q })}` : LIST);
          setTyped(null);
          box.blur();
        }}
      />
      <Suspense fallback={null}>
        <Address onChange={setSearched} />
      </Suspense>
    </>
  );
}
