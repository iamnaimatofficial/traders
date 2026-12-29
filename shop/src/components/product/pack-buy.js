'use client';

import { useState } from 'react';
import { formatRupees } from '@/lib/money';
import { eachPrice, sellingUnit } from '@/lib/stock';
import { capital } from '@/lib/words';
import { cn } from '@/lib/utils';
import { buttonVariants } from '@/components/ui/button';
import { AddToCart } from './add-to-cart';
import { IntentLink } from './intent-link';
import { StockLabel } from './stock-label';

/** Every pack a product is sold in, the price of the chosen one, and its button. It starts with the largest pack there is stock for. */
export function PackBuy({ product }) {
  const [chosen, setChosen] = useState(null);
  const unit = product.units.find(({ id }) => id === chosen) ?? sellingUnit(product);
  const each = eachPrice(product, unit);
  return (
    <>
      <div role="group" aria-label={`Packs of ${product.name}`} className="relative flex rounded-control bg-canvas inset-ring inset-ring-line">
        {product.units.map((option) => {
          const on = option === unit;
          return (
            <button
              key={option.id}
              type="button"
              aria-pressed={on}
              onClick={() => setChosen(option.id)}
              className={cn('min-h-11 min-w-0 flex-1 rounded-control px-0.5 py-1 text-xs leading-4 wrap-anywhere text-quiet lg:text-[13px]', on ? 'bg-white font-bold text-navy inset-ring-2 inset-ring-navy' : 'hover:text-navy')}
            >
              {capital(option.word)}
              {option.size > 1 && <span className="block font-medium">of {option.size}</span>}
            </button>
          );
        })}
      </div>
      <p>
        <strong className="block text-xl leading-6.5 font-extrabold tracking-[-0.01em]">{formatRupees(unit.price)}</strong>
        <span className="block text-[13px] leading-4.5 text-quiet">{each ?? unit.name}</span>
      </p>
      <StockLabel product={product} />
      <div className="relative mt-auto">
        {product.stock.state === 'out' ? (
          <IntentLink href={`/product/${product.slug}#similar`} className={buttonVariants({ variant: 'outline', size: 'sm', className: 'w-full px-3' })}>
            <span>
              See similar<span className="sr-only"> to {product.name}</span>
            </span>
          </IntentLink>
        ) : (
          <AddToCart product={product} unit={unit} className="w-full" />
        )}
      </div>
    </>
  );
}
