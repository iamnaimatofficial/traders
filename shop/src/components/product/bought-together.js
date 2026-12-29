'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useCart } from '@/stores/cart';
import { lineKey, roomFor } from '@/lib/cart-lines';
import { add, formatRupees } from '@/lib/money';
import { sellingUnit } from '@/lib/stock';
import { count, one } from '@/lib/words';
import { Button } from '@/components/ui/button';
import { SectionTitle } from '@/components/home/section-title';
import { ProductPicture } from './product-picture';

/** A product and what customers order with it, to add in one go. The first one is the page's own product. */
export function BoughtTogether({ products }) {
  const [left, setLeft] = useState([]);
  const [added, setAdded] = useState(0);
  const items = useCart((state) => state.items);
  const addList = useCart((state) => state.addList);

  const rows = products.map((product) => {
    const unit = sellingUnit(product);
    const key = lineKey(product.id, unit.id);
    const full = roomFor(items, product, unit.id) <= (items[key] ?? 0);
    return { product, unit, key, full, on: !full && !left.includes(product.id) };
  });
  const chosen = rows.filter(({ on }) => on);

  return (
    <section>
      <SectionTitle title="Often bought together" note="Counted from past orders" />
      <div className="panel flex flex-col gap-4 px-3.5 py-3.5 lg:flex-row lg:items-center lg:gap-8 lg:px-5 lg:py-5">
        <ul className="flex-1 max-lg:divide-y max-lg:divide-line lg:grid lg:grid-cols-3 lg:gap-5">
          {rows.map(({ product, unit, on, full }, index) => (
            <li key={product.id}>
              <label className="flex items-center gap-3 max-lg:py-2.5">
                <input
                  type="checkbox"
                  checked={on}
                  disabled={full}
                  onChange={() => {
                    setAdded(0);
                    setLeft((now) => (now.includes(product.id) ? now.filter((id) => id !== product.id) : [...now, product.id]));
                  }}
                  className="size-5 shrink-0 accent-navy"
                />
                <ProductPicture product={product} width={60} small className="h-17 w-15 shrink-0" />
                <span className="min-w-0">
                  <strong className="block leading-5 wrap-anywhere">{product.name}</strong>
                  <span className="block text-sm leading-5 text-quiet">
                    {full ? 'All we have is in your cart' : `${index === 0 ? 'This product, ' : ''}${formatRupees(unit.price)} ${one(unit.word)}`}
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>
        <div className="flex items-center justify-between gap-4 lg:w-52 lg:flex-col lg:items-stretch">
          <p>
            <span className="block text-sm leading-5 text-quiet">{count(chosen.length, 'product')}</span>
            <strong className="block text-xl leading-6.5 font-extrabold">{formatRupees(add(chosen.map(({ unit }) => unit.price)))}</strong>
          </p>
          <Button
            disabled={chosen.length === 0}
            onClick={() => {
              addList(Object.fromEntries(chosen.map(({ key }) => [key, 1])));
              setAdded(chosen.length);
            }}
          >
            {chosen.length > 1 ? `Add all ${chosen.length}` : 'Add to cart'}
          </Button>
          <p role="status" className="text-sm leading-5 text-leaf empty:hidden max-lg:sr-only">
            {added > 0 && (
              <>
                {count(added, 'product')} added.{' '}
                <Link href="/cart" className="font-bold underline underline-offset-3">
                  See cart
                </Link>
              </>
            )}
          </p>
        </div>
      </div>
    </section>
  );
}
