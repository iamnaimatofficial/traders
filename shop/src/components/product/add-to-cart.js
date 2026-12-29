'use client';

import { useRef } from 'react';
import { useCart } from '@/stores/cart';
import { useHydrated } from '@/stores/hydrated';
import { lineKey, roomFor } from '@/lib/cart-lines';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Quantity } from '@/components/quantity';

/** Once pressed the button becomes the quantity, and back again at zero. `first` is how many the first press adds. */
export function AddToCart({ product, unit, variant, label = `Add ${unit.word}`, first = 1, className }) {
  const key = lineKey(product.id, unit.id);
  const quantity = useCart((state) => state.items[key] ?? 0);
  const room = useCart((state) => roomFor(state.items, product, unit.id));
  const setQuantity = useCart((state) => state.setQuantity);
  const ready = useHydrated();
  const keepFocus = useRef(false);

  // The pressed button is replaced by another, so the keyboard's place is handed over.
  const change = (next) => {
    keepFocus.current = next === 0 || quantity === 0;
    setQuantity(key, next);
  };
  const takeFocus = (node) => {
    if (node && keepFocus.current) {
      keepFocus.current = false;
      node.focus({ preventScroll: true });
    }
  };

  if (quantity > 0) return <Quantity name={product.name} value={quantity} max={room} onChange={change} plusRef={takeFocus} className={className} />;
  return (
    <Button ref={takeFocus} variant={variant} size="sm" disabled={ready && room === 0} onClick={() => change(Math.min(first, room))} className={cn('px-3', className)}>
      <span>
        {label}
        <span className="sr-only"> of {product.name}</span>
      </span>
    </Button>
  );
}
