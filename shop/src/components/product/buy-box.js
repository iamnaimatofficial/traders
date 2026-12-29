'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Check } from 'lucide-react';
import { useCart } from '@/stores/cart';
import { useHydrated } from '@/stores/hydrated';
import { lineKey, roomFor } from '@/lib/cart-lines';
import { formatRupees, multiply } from '@/lib/money';
import { eachPrice, maxQuantity, sellingUnit } from '@/lib/stock';
import { one } from '@/lib/words';
import { cn } from '@/lib/utils';
import { Button, buttonVariants } from '@/components/ui/button';
import { Quantity } from '@/components/quantity';

const wide = 'min-h-13 min-w-0 flex-1 flex-wrap justify-between gap-x-2 gap-y-0 px-4 text-base lg:px-5 max-[22.4rem]:basis-full';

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
  // Another pack of the same product may have gone into the cart since it was picked.
  const quantity = Math.min(picked ?? (inCart || 1), Math.max(room, inCart));
  const otherUnit = product.units.find((each) => each.id !== unitId && roomFor(items, product, each.id) > (items[lineKey(product.id, each.id)] ?? 0));
  const soldOut = product.stock.state === 'out';

  return (
    <>
      <fieldset>
        <legend className="pb-2 font-extrabold">{product.units.length > 1 ? 'Choose a pack' : 'Price'}</legend>
        <div className="panel overflow-hidden">
          {product.units.map((each) => {
            const one = eachPrice(product, each);
            const Row = product.units.length > 1 ? 'label' : 'div';
            return (
              <Row key={each.id} className="flex items-center gap-3.5 border-t border-line px-3.5 py-3 first:border-t-0 has-checked:bg-tint has-disabled:opacity-55 lg:px-4.5 lg:py-3.5">
                {product.units.length > 1 && (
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
                    className="size-5 shrink-0 accent-navy"
                  />
                )}
                <strong className="min-w-0 flex-1 text-base">{each.name}</strong>
                <span className="text-right">
                  <strong className="block text-lg leading-6 font-extrabold">{formatRupees(each.price)}</strong>
                  {one && <span className="block text-sm leading-5 text-quiet">{one}</span>}
                </span>
              </Row>
            );
          })}
        </div>
      </fieldset>

      <div className="max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-30 max-lg:border-t max-lg:border-line max-lg:bg-white max-lg:px-4 max-lg:pt-3 max-lg:pb-[max(1rem,env(safe-area-inset-bottom))]">
        {soldOut ? (
          <p className="grid min-h-12 place-items-center rounded-control bg-tint px-4 py-3 text-center text-base">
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
            <Quantity name={product.name} value={quantity} min={1} max={room} onChange={setPicked} className="h-13 w-32 shrink-0 max-[22.4rem]:h-11 max-[22.4rem]:w-full lg:w-37" />
            {inCart > 0 && quantity === inCart ? (
              <Link href="/cart" className={buttonVariants({ className: cn(wide, 'bg-leaf hover:bg-[#12573a]') })}>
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
