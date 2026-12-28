'use client';

import { useRef } from 'react';
import { Plus } from 'lucide-react';
import { useCart } from '@/stores/cart';
import { useHydrated } from '@/stores/hydrated';
import { lineKey, roomFor } from '@/lib/cart-lines';
import { sellingUnit } from '@/lib/stock';
import { Button } from '@/components/ui/button';
import { Quantity } from '@/components/quantity';

/** The card's button. Once pressed it becomes the quantity, and back again at zero. */
export function AddToCart({ product }) {
  const unit = sellingUnit(product);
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

  if (product.stock.state === 'out') {
    return <p className="hidden h-11 place-items-center rounded-control bg-canvas text-[15px] text-quiet lg:grid">Out of stock</p>;
  }
  if (quantity > 0) {
    return <Quantity name={product.name} value={quantity} max={room} onChange={change} plusRef={takeFocus} className="max-lg:shadow-lift" />;
  }
  return (
    <Button ref={takeFocus} disabled={ready && room === 0} onClick={() => change(1)} className="max-lg:ml-auto max-lg:flex max-lg:size-11 max-lg:p-0 max-lg:shadow-lift lg:min-h-11 lg:w-full lg:text-[15px]">
      <Plus aria-hidden="true" className="size-5.5! lg:hidden" />
      <span className="max-lg:sr-only">Add to cart</span>
      <span className="sr-only">: {product.name}</span>
    </Button>
  );
}
