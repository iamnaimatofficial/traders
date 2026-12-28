'use client';

import { use, useEffect } from 'react';
import Link from 'next/link';
import { Check } from 'lucide-react';
import { useCart } from '@/stores/cart';
import { useHydrated } from '@/stores/hydrated';
import { useOrders } from '@/stores/orders';
import { formatWhen } from '@/lib/dates';
import { buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Slip } from '@/components/slip';
import { KeepFresh } from './keep-fresh';
import { OrderLines, OrderTotal } from './order-lines';
import { OrdersView } from './orders-view';
import { SaveLink } from './save-link';
import { StatusPill } from './status-pill';

export function OrderPlaced({ params }) {
  const { number } = use(params);
  const ready = useHydrated();
  const order = useOrders((state) => state.orders.find((each) => each.number === number));
  const requestId = useCart((state) => state.requestId);
  const clear = useCart((state) => state.clear);

  // The cart is emptied here, once its order is safely on this page. A cart started since then is left alone.
  useEffect(() => {
    if (order && order.requestId === requestId) clear();
  }, [order, requestId, clear]);

  if (!ready) return <Skeleton className="h-80" />;
  if (!order) return <OrdersView number={number} />;

  return (
    <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[1.1fr_1fr] lg:items-start lg:gap-12">
      <div className="flex flex-col items-center gap-3 text-center lg:items-start lg:gap-4.5 lg:text-left">
        <span className="grid size-16 place-items-center rounded-full bg-mint text-navy lg:size-17">
          <Check aria-hidden="true" className="size-9" />
        </span>
        <h1 className="text-[30px] leading-9 font-extrabold tracking-[-0.028em] lg:text-[42px] lg:leading-12 lg:tracking-[-0.032em]">Order placed</h1>
        <p className="max-w-75 text-base leading-6 text-quiet lg:max-w-110 lg:text-lg lg:leading-7">The shop will check it and confirm. There is nothing to pay now.</p>
        <div className="panel flex w-full max-w-120 items-center justify-between gap-4 px-4 py-3.5 text-left lg:px-5 lg:py-4.5">
          <p className="text-sm leading-5 text-quiet">
            Order number
            <strong className="block text-[21px] leading-7 tracking-[-0.012em] text-ink lg:text-2xl lg:leading-7.5">{order.number}</strong>
            {formatWhen(order.placedAt)}
          </p>
          <StatusPill order={order} />
        </div>
        <SaveLink order={order} />
        <div className="flex gap-3 max-lg:hidden">
          <Link href={`/orders/${order.number}`} className={buttonVariants({ size: 'lg' })}>
            Track order
          </Link>
          <Link href="/" className={buttonVariants({ size: 'lg', variant: 'outline' })}>
            Continue shopping
          </Link>
        </div>
      </div>
      <KeepFresh />
      <Slip className="lg:px-5 lg:pt-4.5">
        <h2 className="pt-2.5 text-[17px] leading-6 font-bold lg:pt-0 lg:text-[19px]">Order summary</h2>
        <OrderLines lines={order.lines} />
        <OrderTotal order={order} />
      </Slip>
      <div className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-2 gap-2.5 bg-white px-4 pt-3 pb-[max(1.125rem,env(safe-area-inset-bottom))] shadow-[0_-1px_0_var(--color-line)] lg:hidden">
        <Link href="/" className={buttonVariants({ variant: 'outline' })}>
          Keep shopping
        </Link>
        <Link href={`/orders/${order.number}`} className={buttonVariants()}>
          Track order
        </Link>
      </div>
    </div>
  );
}
