'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Repeat } from 'lucide-react';
import { useCart } from '@/stores/cart';
import { useOrders } from '@/stores/orders';
import { useHydrated } from '@/stores/hydrated';
import { stillSold } from '@/lib/cart-lines';
import { formatWhen } from '@/lib/dates';
import { formatRupees } from '@/lib/money';
import { count } from '@/lib/words';
import { Button, buttonVariants } from '@/components/ui/button';
import { Pictures } from '@/components/product/pictures';
import { useShop } from '@/components/shop-provider';

export const useLastOrder = () => {
  const ready = useHydrated();
  const last = useOrders((state) => state.orders[0]);
  return ready ? last : undefined;
};

export function OrderAgain({ order, children, ...props }) {
  const router = useRouter();
  const { products } = useShop();
  const addOrder = useCart((state) => state.addOrder);
  return (
    <Button
      onClick={() => {
        addOrder(stillSold(order.lines, products));
        router.push('/cart');
      }}
      {...props}
    >
      {children ?? 'Order again'}
    </Button>
  );
}

/** In the banner, for a customer who has ordered before. */
export function RepeatLastOrder(props) {
  const order = useLastOrder();
  return order ? (
    <OrderAgain order={order} {...props}>
      <Repeat aria-hidden="true" />
      Repeat last order
    </OrderAgain>
  ) : null;
}

export function LastOrder() {
  const order = useLastOrder();
  if (!order) return null;
  return (
    <section aria-label="Your last order" className="panel flex flex-wrap items-center gap-x-6 gap-y-3 px-4 py-4 lg:px-5">
      <div className="flex flex-1 basis-55 items-start justify-between gap-3 text-sm leading-5 text-quiet lg:text-[15px]">
        <div>
          <h2 className="text-[17px] leading-6 font-bold text-ink lg:text-lg">Your last order</h2>
          {formatWhen(order.placedAt)}, {count(order.lines.length, 'item')}, {formatRupees(order.total)}
        </div>
      </div>
      <Pictures lines={order.lines} />
      <div className="flex gap-2.5 max-lg:w-full max-lg:*:flex-1">
        <Link href={`/orders/${order.number}`} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
          Track it
        </Link>
        <OrderAgain order={order} size="sm" />
      </div>
    </section>
  );
}
