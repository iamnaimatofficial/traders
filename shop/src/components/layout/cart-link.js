'use client';

import Link from 'next/link';
import { ShoppingCart } from 'lucide-react';
import { useCartLines } from '@/components/shop-provider';
import { useHydrated } from '@/stores/hydrated';
import { count } from '@/lib/words';
import { formatRupees } from '@/lib/money';

function CartIcon() {
  const cart = useCartLines();
  const ready = useHydrated();
  return (
    <span className="relative block">
      <ShoppingCart aria-hidden="true" className="size-6" />
      {ready && cart.count > 0 && (
        <span className="absolute -top-2.5 -right-3 min-w-5 rounded-full bg-mint px-1.25 text-center text-xs leading-5 font-extrabold text-navy">{cart.count}</span>
      )}
    </span>
  );
}

/** Says "Cart, 2 items" to a screen reader; the number on the icon says it to everyone else. */
export function CartLink({ className, iconClass, showTotal = false, children }) {
  const cart = useCartLines();
  const ready = useHydrated();
  const filled = ready && cart.count > 0;
  return (
    // On the cart page itself there is nowhere to go: the panel would open over the same cart.
    <Link href="/cart" className={className} onClick={(event) => window.location.pathname === '/cart' && event.preventDefault()}>
      <span className="sr-only">{ready ? `Cart, ${count(cart.count, 'item')}` : 'Cart'}</span>
      <span aria-hidden="true" className={iconClass}>
        <CartIcon />
      </span>
      {showTotal && (
        <span aria-hidden={!filled} className="min-w-16 pl-2 text-right">
          {filled ? formatRupees(cart.total) : 'Cart'}
        </span>
      )}
      {children && <span aria-hidden="true">{children}</span>}
    </Link>
  );
}
