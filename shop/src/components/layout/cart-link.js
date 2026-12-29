'use client';

import Link from 'next/link';
import { ShoppingCart } from 'lucide-react';
import { useCartLines } from '@/components/shop-provider';
import { useHydrated } from '@/stores/hydrated';
import { count } from '@/lib/words';
import { formatRupees } from '@/lib/money';

/** Says "Cart, 2 items" to a screen reader. On a computer the total stands beside it, on a phone a number on the icon. */
export function CartLink({ className, summary = false, children }) {
  const cart = useCartLines();
  const ready = useHydrated();
  const filled = ready && cart.count > 0;
  return (
    // On the cart page itself there is nowhere to go: the panel would open over the same cart.
    <Link href="/cart" className={className} onClick={(event) => window.location.pathname === '/cart' && event.preventDefault()}>
      <span className="sr-only">{ready ? `Cart, ${count(cart.count, 'item')}` : 'Cart'}</span>
      <span aria-hidden="true" className="relative block">
        <ShoppingCart className={summary ? 'size-6' : 'size-5.5'} strokeWidth={1.8} />
        {!summary && filled && <span className="absolute -top-2 -right-3 min-w-4.5 rounded-full bg-yellow px-1 text-center text-[11px] leading-4.5 font-extrabold text-navy">{cart.count}</span>}
      </span>
      {summary && (
        <span aria-hidden="true" className="min-w-20 text-[13px] leading-4.5 text-quiet">
          <strong className="block text-[15px] text-ink">{filled ? formatRupees(cart.total) : 'Cart'}</strong>
          {filled ? count(cart.count, 'item') : 'Empty'}
        </span>
      )}
      {children && <span aria-hidden="true">{children}</span>}
    </Link>
  );
}
