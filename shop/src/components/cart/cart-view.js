'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { ShoppingCart, Trash2, TriangleAlert } from 'lucide-react';
import { checkCart } from '@/app/checkout/actions';
import { useCart } from '@/stores/cart';
import { useHydrated } from '@/stores/hydrated';
import { formatRupees } from '@/lib/money';
import { count, one } from '@/lib/words';
import { cn } from '@/lib/utils';
import { Button, buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { RepeatLastOrder } from '@/components/orders/last-order';
import { ProductPicture } from '@/components/product/product-picture';
import { Quantity } from '@/components/quantity';
import { useCartLines, useShop } from '@/components/shop-provider';

function Line({ line }) {
  const { key, product, unit, quantity, sum, room, problem } = line;
  const setQuantity = useCart((state) => state.setQuantity);
  return (
    <li className="flex gap-3 border-b border-dashed border-[#c9cfdd] py-3.5 lg:gap-3.5 lg:py-4">
      <Link href={`/product/${product.slug}`} aria-label={`See ${product.name}`} style={{ background: product.tint }} className="grid h-21 w-17 shrink-0 place-items-center overflow-hidden rounded-xl lg:h-23 lg:w-19">
        <ProductPicture product={product} width={56} className="w-12.5 lg:w-14" />
      </Link>
      <div className="flex min-w-0 flex-1 flex-col justify-between gap-1.5">
        <div className="flex justify-between gap-2.5">
          <div>
            <p className="text-[15px] leading-4.75 font-semibold lg:leading-5">{product.name}</p>
            <p className="text-sm leading-4.75 text-quiet lg:leading-5">
              {formatRupees(unit.price)} {one(unit.word)}
            </p>
          </div>
          <strong className="text-base leading-4.75 whitespace-nowrap lg:leading-5">{formatRupees(sum)}</strong>
        </div>
        {problem ? (
          <div role="alert" className="flex flex-wrap items-center gap-x-3 text-sm leading-5 font-medium text-amber">
            {problem.left === null ? `We do not have ${quantity}. Choose fewer.` : problem.left > 0 ? `You asked for ${quantity}. Only ${problem.left} ${problem.left === 1 ? 'is' : 'are'} left.` : quantity === 1 ? 'We have none left.' : `You asked for ${quantity}. We have none left.`}
            {problem.left !== null && (
              <button type="button" onClick={() => setQuantity(key, problem.left)} className="min-h-11 font-bold underline underline-offset-3">
                {problem.left > 0 ? `Change to ${problem.left}` : 'Remove it'}
              </button>
            )}
          </div>
        ) : (
          quantity >= room && <p className="text-sm leading-4.75 font-medium text-amber">That is all we have.</p>
        )}
        <div className="flex items-center justify-between">
          <Quantity name={`${product.name}, ${unit.name}`} value={quantity} max={room} onChange={(next) => setQuantity(key, next)} />
          <button type="button" aria-label={`Remove ${product.name}, ${unit.name}`} onClick={() => setQuantity(key, 0)} className="-mr-2.5 grid size-11 place-items-center rounded-control text-quiet hover:bg-canvas hover:text-ink">
            <Trash2 aria-hidden="true" className="size-5" />
          </button>
        </div>
      </div>
    </li>
  );
}

function GoneNotice({ keys }) {
  const setQuantity = useCart((state) => state.setQuantity);
  return (
    <div role="alert" className="mt-3 flex gap-2.5 rounded-xl bg-amber-tint px-3.5 py-3 text-[15px] leading-5.25 text-amber">
      <TriangleAlert aria-hidden="true" className="size-5 shrink-0" />
      <div>
        <strong>{keys.length === 1 ? 'One product is' : `${keys.length} products are`} no longer sold here.</strong>
        <button type="button" onClick={() => keys.forEach((key) => setQuantity(key, 0))} className="block min-h-11 font-bold underline underline-offset-3">
          Remove {keys.length === 1 ? 'it' : 'them'} from the cart
        </button>
      </div>
    </div>
  );
}

export const TooSmall = ({ problem: { minimum, missing } }) => `Add ${formatRupees(missing)} more. The smallest order is ${formatRupees(minimum)}.`;

export const EmptyCart = ({ browse }) => (
  <div className="flex flex-1 flex-col items-center gap-3.5 px-3 py-20 text-center">
    <ShoppingCart aria-hidden="true" className="size-12 text-line-strong" strokeWidth={1.5} />
    <p className="text-base leading-6 text-quiet">
      <strong className="block text-[19px] leading-7 text-ink">Your cart is empty.</strong>
      Add products to start an order.
    </p>
    <RepeatLastOrder />
    {browse}
  </div>
);

const Waiting = () => (
  <div role="status" aria-busy="true" aria-label="Opening your cart" className="flex flex-1 flex-col gap-4 py-4">
    {[1, 2, 3].map((line) => (
      <Skeleton key={line} className="h-23" />
    ))}
  </div>
);

const SETTLED = 600;

/** Asks the POS about the cart on the screen, once the customer has stopped changing it. */
function useCheckedCart() {
  const { connected } = useShop().settings;
  const requestId = useCart((state) => state.requestId);
  useEffect(() => {
    if (!connected || !requestId) return;
    const timer = setTimeout(async () => {
      try {
        useCart.getState().note(requestId, await checkCart(useCart.getState().items));
      } catch {
        // No internet. The order itself is checked again.
      }
    }, SETTLED);
    return () => clearTimeout(timer);
  }, [connected, requestId]);
}

/** The cart's lines and its total. `leave` is the way back to the products, which differs between the panel and the page. */
export function CartView({ leave, className }) {
  const cart = useCartLines();
  const ready = useHydrated();
  useCheckedCart();

  if (!ready) return <Waiting />;
  if (cart.count === 0) return <EmptyCart browse={leave} />;

  const gone = cart.problems.filter((problem) => problem.kind === 'gone').map((problem) => problem.key);
  const small = cart.problems.find((problem) => problem.kind === 'minimum');
  const blocked = cart.problems.length > 0;
  return (
    <div className={cn('flex flex-1 flex-col', className)}>
      {gone.length > 0 && <GoneNotice keys={gone} />}
      <ul aria-label="Items in your cart" className="flex-1">
        {cart.lines.map((line) => (
          <Line key={line.key} line={line} />
        ))}
      </ul>
      <div className="sticky bottom-0 -mx-4 bg-white px-4 pt-3 pb-[max(1.125rem,env(safe-area-inset-bottom))] shadow-[0_-1px_0_var(--color-line)] lg:-mx-6 lg:px-6">
        <p className="flex items-baseline justify-between gap-3">
          <span className="text-base font-semibold">Total</span>
          <span aria-live="polite" className="text-[25px] leading-8 font-extrabold tracking-[-0.022em] lg:text-[28px]">
            {formatRupees(cart.total)}
          </span>
        </p>
        <p className={cn('pb-3 text-sm leading-5 text-quiet', blocked && 'font-medium text-amber')}>
          {small ? <TooSmall problem={small} /> : blocked ? 'Settle the marked items to go on.' : `${count(cart.lines.length, 'item')}. Cash on delivery, nothing to pay now.`}
        </p>
        {blocked ? (
          <Button size="lg" disabled className="w-full">
            Checkout
          </Button>
        ) : (
          <Link href="/checkout" className={buttonVariants({ size: 'lg', className: 'w-full' })}>
            Checkout
          </Link>
        )}
        {leave}
      </div>
    </div>
  );
}
