'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { Check, ShoppingCart, Trash2, TriangleAlert } from 'lucide-react';
import { checkCart } from '@/app/checkout/actions';
import { useCart } from '@/stores/cart';
import { useHydrated } from '@/stores/hydrated';
import { formatRupees } from '@/lib/money';
import { count } from '@/lib/words';
import { cn } from '@/lib/utils';
import { Button, buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { RepeatLastOrder } from '@/components/orders/last-order';
import { ProductPicture } from '@/components/product/product-picture';
import { Quantity } from '@/components/quantity';
import { useCartLines, useShop } from '@/components/shop-provider';
import { Total } from '@/components/total';
import { CartSuggestions } from './cart-suggestions';

function Line({ line, wide }) {
  const { key, product, unit, quantity, sum, room, problem } = line;
  const setQuantity = useCart((state) => state.setQuantity);
  return (
    <li className={cn('flex gap-3 border-t border-line py-3.5 first:border-t-0', wide && 'lg:items-center lg:gap-5 lg:py-4')}>
      <Link href={`/product/${product.slug}`} aria-label={`See ${product.name}`} className={cn('h-17.5 w-15 shrink-0', wide && 'lg:h-21 lg:w-18')}>
        <ProductPicture product={product} width={72} small className="size-full" />
      </Link>
      <div className={cn('grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2', wide && 'lg:flex lg:gap-5')}>
        <div className={cn('min-w-0', wide && 'lg:flex-1')}>
          <p className="text-base leading-5.5 font-bold wrap-anywhere">{product.name}</p>
          <p className="text-quiet">
            {unit.name}, {formatRupees(unit.price)}
          </p>
          {problem ? (
            <div role="alert" className="flex flex-wrap items-center gap-x-3 text-sm leading-5 font-semibold text-amber">
              {problem.left === null ? `We do not have ${quantity}. Choose fewer.` : problem.left > 0 ? `You asked for ${quantity}. Only ${problem.left} ${problem.left === 1 ? 'is' : 'are'} left.` : quantity === 1 ? 'We have none left.' : `You asked for ${quantity}. We have none left.`}
              {problem.left !== null && (
                <button type="button" onClick={() => setQuantity(key, problem.left)} className="min-h-11 font-bold underline underline-offset-3">
                  {problem.left > 0 ? `Change to ${problem.left}` : 'Remove it'}
                </button>
              )}
            </div>
          ) : (
            quantity >= room && <p className="text-sm leading-5 font-semibold text-amber">That is all we have.</p>
          )}
        </div>
        <Quantity name={`${product.name}, ${unit.name}`} value={quantity} max={room} onChange={(next) => setQuantity(key, next)} className="w-33 shrink-0 max-[22.4rem]:col-span-2" />
        <strong className={cn('text-right text-[17px] whitespace-nowrap max-[22.4rem]:col-span-2', wide && 'lg:min-w-24')}>{formatRupees(sum)}</strong>
        <button type="button" aria-label={`Remove ${product.name}, ${unit.name}`} onClick={() => setQuantity(key, 0)} className={cn('col-start-2 row-start-1 -mt-2.5 -mr-2.5 grid size-11 place-items-center self-start justify-self-end rounded-control text-quiet hover:bg-tint hover:text-ink', wide && 'lg:mt-0 lg:self-center')}>
          <Trash2 aria-hidden="true" className="size-5" strokeWidth={1.7} />
        </button>
      </div>
    </li>
  );
}

function GoneNotice({ keys }) {
  const setQuantity = useCart((state) => state.setQuantity);
  return (
    <div role="alert" className="my-3 flex gap-2.5 rounded-control bg-amber-tint px-3.5 py-3 text-[15px] leading-5.25 text-amber">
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

/**
 * The cart's lines and its total. `leave` is the way back to the products. On its own page (`wide`) a computer has room
 * for the summary beside the lines; in the panel it stays at the bottom.
 */
export function CartView({ leave, wide = false }) {
  const cart = useCartLines();
  const ready = useHydrated();
  const { minimumOrder } = useShop();
  useCheckedCart();

  if (!ready) return <Waiting />;
  if (cart.count === 0) return <EmptyCart browse={leave} />;

  const gone = cart.problems.filter((problem) => problem.kind === 'gone').map((problem) => problem.key);
  const small = cart.problems.find((problem) => problem.kind === 'minimum');
  const blocked = cart.problems.length > 0;
  return (
    <div className={cn('flex flex-1 flex-col', wide && 'gap-7 lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-x-6 lg:gap-y-12')}>
      <div className={cn(!wide && 'flex-1', wide && 'panel px-3.5 lg:px-6')}>
        {gone.length > 0 && <GoneNotice keys={gone} />}
        <ul aria-label="Items in your cart">
          {cart.lines.map((line) => (
            <Line key={line.key} line={line} wide={wide} />
          ))}
        </ul>
        {wide && <div className="border-t border-line py-2 max-lg:hidden">{leave}</div>}
      </div>
      <div className={cn(wide ? 'lg:col-span-2 lg:row-start-2' : 'pt-2 pb-6')}>
        <CartSuggestions wide={wide} />
      </div>
      <section
        aria-label="Order summary"
        className={cn('sticky bottom-0 -mx-4 border-t border-line bg-white px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]', wide ? 'mt-auto lg:static lg:mx-0 lg:mt-0 lg:rounded-card lg:border lg:p-6' : 'lg:-mx-6 lg:px-6')}
      >
        {wide && (
          <div className="max-lg:hidden">
            <h2 className="pb-3.5 text-[19px] leading-6.5 font-extrabold">Summary</h2>
            <dl className="mb-3 grid grid-cols-[1fr_auto] gap-y-2 border-b border-line pb-3 [&_dd]:text-right [&_dt]:text-quiet">
              <dt>{count(cart.lines.length, 'item')}</dt>
              <dd>{formatRupees(cart.total)}</dd>
              <dt>Pay</dt>
              <dd>Cash on delivery</dd>
            </dl>
          </div>
        )}
        <Total amount={formatRupees(cart.total)} aria-live="polite" />
        <p className={cn('flex items-center gap-2 pt-1 pb-3 text-sm leading-5 font-semibold lg:py-3', blocked ? 'text-amber' : 'text-leaf')}>
          {!blocked && <Check aria-hidden="true" className="size-4.5 shrink-0" strokeWidth={2.4} />}
          <span>{small ? <TooSmall problem={small} /> : blocked ? 'Settle the marked items to go on.' : minimumOrder > 0 ? `Over the smallest order of ${formatRupees(minimumOrder)}` : 'Ready to order'}</span>
        </p>
        {blocked ? (
          <Button size="lg" disabled className="w-full">
            Go to checkout
          </Button>
        ) : (
          <Link href="/checkout" className={buttonVariants({ variant: 'next', size: 'lg', className: 'w-full' })}>
            Go to checkout
          </Link>
        )}
        <p className={cn('pt-2.5 text-center text-sm leading-5 text-quiet', !wide && 'max-lg:hidden')}>Nothing to pay now.</p>
        {!wide && leave}
      </section>
    </div>
  );
}
