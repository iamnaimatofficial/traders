'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Check } from 'lucide-react';
import { useCart } from '@/stores/cart';
import { useHydrated } from '@/stores/hydrated';
import { lineKey, roomFor } from '@/lib/cart-lines';
import { formatRupees, multiply } from '@/lib/money';
import { maxQuantity, sellingUnit } from '@/lib/stock';
import { one } from '@/lib/words';
import { cn } from '@/lib/utils';
import { Button, buttonVariants } from '@/components/ui/button';
import { Quantity } from '@/components/quantity';

const wide = 'min-h-13 min-w-0 flex-1 flex-wrap justify-between gap-x-2 gap-y-0 px-4 lg:min-h-13.5 lg:px-5.5 max-[22.4rem]:basis-full';

/** Which unit, how many, and the button. On a phone the last row stays at the bottom of the screen. */
export function BuyBox({ product }) {
  const [chosen, setChosen] = useState(null);
  const [picked, setPicked] = useState(null);
  const items = useCart((state) => state.items);
  const setQuantity = useCart((state) => state.setQuantity);
  const ready = useHydrated();

  // The shop may take a unit away while this page is open.
  const unit = product.units.find((each) => each.id === chosen) ?? sellingUnit(product);
  const unitId = unit.id;
  const key = lineKey(product.id, unitId);
  const inCart = items[key] ?? 0;
  const room = roomFor(items, product, unitId);
  const quantity = picked ?? (inCart || Math.min(1, room));
  const otherUnit = product.units.find((each) => each.id !== unitId && roomFor(items, product, each.id) > (items[lineKey(product.id, each.id)] ?? 0));
  const soldOut = product.stock.state === 'out';

  return (
    <>
      {product.units.length === 1 && (
        <p className="text-[15px] leading-5">
          <strong className="block text-[26px] leading-8 font-extrabold tracking-[-0.022em] lg:text-[32px] lg:leading-10">{formatRupees(unit.price)}</strong>
          {unit.name}
        </p>
      )}
      <fieldset hidden={product.units.length === 1}>
        <legend className="pb-2 text-[15px] leading-5 font-semibold max-lg:sr-only">Buy by</legend>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] gap-2.5 lg:gap-3">
          {product.units.map((each) => (
            <label
              key={each.id}
              className="rounded-[13px] bg-white px-3.5 py-3 inset-ring inset-ring-choice has-checked:inset-ring-2 has-checked:inset-ring-navy has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-mint lg:rounded-[14px] lg:px-4.5 lg:py-3.5"
            >
              <input
                type="radio"
                name={`unit-${product.id}`}
                value={each.id}
                checked={each.id === unitId}
                disabled={!soldOut && maxQuantity(product, each.id) === 0}
                onChange={() => {
                  setChosen(each.id);
                  setPicked(null);
                }}
                className="sr-only"
              />
              <span className="block text-[15px] leading-5">{each.name}</span>
              <span className="block text-[21px] leading-7 font-extrabold tracking-[-0.02em] lg:text-2xl lg:leading-8">{formatRupees(each.price)}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-30 max-lg:bg-white max-lg:px-4 max-lg:pt-3 max-lg:pb-[max(1.125rem,env(safe-area-inset-bottom))] max-lg:shadow-[0_-1px_0_var(--color-line)]">
        {soldOut ? (
          <p className="grid min-h-12 place-items-center rounded-control bg-canvas px-4 py-3 text-center text-base text-quiet lg:bg-pressed lg:text-left lg:text-ink">
            <span>
              <strong>Out of stock.</strong> <span className="max-lg:hidden">We show it here again as soon as more arrives.</span>
            </span>
          </p>
        ) : ready && room === 0 ? (
          <p className="text-base leading-6 text-amber">
            {otherUnit ? `Not enough left for another ${unit.word}. You can still buy ${one(otherUnit.word)}. ` : 'All we have is already in your cart. '}
            <Link href="/cart" className="font-semibold underline underline-offset-3">
              See your cart
            </Link>
          </p>
        ) : (
          <div className="flex items-center gap-3 max-[22.4rem]:flex-wrap max-[22.4rem]:gap-2">
            <Quantity name={product.name} value={quantity} min={1} max={room} onChange={setPicked} className="h-13 w-32 shrink-0 max-[22.4rem]:h-11 max-[22.4rem]:w-full lg:h-13.5 lg:w-36" />
            {inCart > 0 && quantity === inCart ? (
              <Link href="/cart" className={buttonVariants({ className: cn(wide, 'bg-leaf hover:bg-[#065f46]') })}>
                <span className="flex items-center gap-2">
                  <Check aria-hidden="true" />
                  See cart
                </span>
                <span>{formatRupees(multiply(unit.price, quantity))}</span>
              </Link>
            ) : (
              <Button
                className={wide}
                onClick={() => {
                  setQuantity(key, quantity);
                  setPicked(null);
                }}
              >
                <span>{inCart > 0 ? 'Update cart' : 'Add to cart'}</span>
                <span>{formatRupees(multiply(unit.price, quantity))}</span>
              </Button>
            )}
          </div>
        )}
      </div>
      <p role="status" className="sr-only">
        {inCart > 0 && quantity === inCart ? `${product.name} is in your cart.` : ''}
      </p>
    </>
  );
}
