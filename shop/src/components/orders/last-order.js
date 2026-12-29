'use client';

import { useRouter } from 'next/navigation';
import { Repeat } from 'lucide-react';
import { useCart } from '@/stores/cart';
import { useOrders } from '@/stores/orders';
import { useHydrated } from '@/stores/hydrated';
import { stillSold } from '@/lib/cart-lines';
import { Button } from '@/components/ui/button';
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
