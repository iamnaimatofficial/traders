'use client';

import { use, useEffect, useState } from 'react';
import Link from 'next/link';
import { Phone, ReceiptText, Repeat, TriangleAlert } from 'lucide-react';
import { readOrders } from '@/app/orders/actions';
import { sampleOrders } from '@/data/sample-orders';
import { useOrders } from '@/stores/orders';
import { useHydrated } from '@/stores/hydrated';
import { formatWhen } from '@/lib/dates';
import { formatRupees } from '@/lib/money';
import { isFinished, orderProgress } from '@/lib/order-progress';
import { count } from '@/lib/words';
import { cn } from '@/lib/utils';
import { Button, buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Pictures } from '@/components/product/pictures';
import { useShop } from '@/components/shop-provider';
import { Slip } from '@/components/slip';
import { CancelOrder } from './cancel-order';
import { OrderAgain } from './last-order';
import { KeepFresh } from './keep-fresh';
import { OrderLines, OrderTotal } from './order-lines';
import { OrderSteps } from './order-steps';
import { SaveLink } from './save-link';
import { StatusPill } from './status-pill';

const H2 = 'text-[19px] leading-6 font-bold tracking-[-0.016em] lg:text-base lg:leading-5.5';

const Card = ({ order, open }) => (
  <li className={cn('panel relative flex flex-col gap-3 p-4 hover:inset-ring hover:inset-ring-line-strong', open && 'lg:inset-ring-2 lg:inset-ring-navy')}>
    <div className="flex items-start justify-between gap-3">
      <div className="text-sm leading-5 text-quiet">
        <Link href={`/orders/${order.number}`} aria-current={open ? 'page' : undefined} className="block text-base leading-5.5 font-bold text-ink after:absolute after:inset-0 after:rounded-card">
          {order.number}
        </Link>
        {formatWhen(order.placedAt)}
      </div>
      <StatusPill order={order} />
    </div>
    <div className="flex items-center justify-between gap-3">
      <Pictures lines={order.lines} />
      <strong className="text-lg leading-6 tracking-[-0.013em]">{formatRupees(order.total)}</strong>
    </div>
    {isFinished(order) && (
      <OrderAgain order={order} variant="outline" size="sm" className="relative z-10 lg:hidden">
        Order again<span className="sr-only">: {order.number}</span>
      </OrderAgain>
    )}
  </li>
);

function Detail({ order, className }) {
  const { settings } = useShop();
  const { say, steps } = orderProgress(order);
  const call = settings.phone && (
    <a href={`tel:${settings.phone}`} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
      <Phone aria-hidden="true" />
      Call the shop
    </a>
  );
  return (
    <section aria-label={`Order ${order.number}`} className={cn('flex min-w-0 flex-col gap-4 lg:gap-5', className)}>
      <div className="panel px-4 pt-4.5 pb-1 lg:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-4 lg:pb-5.5">
          <div>
            <h2 className="text-[19px] leading-6 font-bold tracking-[-0.016em] lg:text-[22px] lg:leading-7">{say}</h2>
            <p className="pt-0.5 text-[15px] leading-5.5 text-quiet">
              {order.number}, {count(order.lines.length, 'item')}
            </p>
            {order.reason && <p className="pt-1 text-[15px] leading-5.5 wrap-anywhere">Reason: {order.reason}</p>}
          </div>
          <div className="max-lg:hidden">{call}</div>
        </div>
        <OrderSteps steps={steps} />
      </div>
      {order.changedByShop && (
        <p className="flex gap-2.5 rounded-xl bg-amber-tint px-3.5 py-3 text-[15px] leading-5.25 text-amber">
          <TriangleAlert aria-hidden="true" className="size-5 shrink-0" />
          <span>
            <strong>The shop changed this order.</strong> The items and the total below are the new ones.
          </span>
        </p>
      )}
      <Slip className="lg:px-5 lg:pt-4">
        <h2 className="pt-2.5 text-[17px] leading-6 font-bold lg:pt-0 lg:text-[19px]">Items</h2>
        <OrderLines lines={order.lines} />
        <OrderTotal order={order} />
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 pt-2 text-[15px] leading-5.5 [&_dt]:text-quiet">
          <dt>{order.how === 'collect' ? 'Collect' : 'Deliver to'}</dt>
          <dd className="wrap-anywhere">{order.how === 'collect' ? 'From our shop' : order.address}</dd>
          <dt>Name</dt>
          <dd className="wrap-anywhere">{order.name}</dd>
          <dt>Phone</dt>
          <dd>{order.phone}</dd>
          {order.notes && (
            <>
              <dt>Notes</dt>
              <dd className="wrap-anywhere">{order.notes}</dd>
            </>
          )}
        </dl>
      </Slip>
      <div className="flex flex-wrap gap-2.5 max-lg:*:flex-1 lg:gap-3">
        <OrderAgain order={order}>
          <Repeat aria-hidden="true" />
          Order again
        </OrderAgain>
        {order.status === 'pending' && <CancelOrder order={order} />}
        <div className="flex lg:hidden *:flex-1 empty:hidden">{call}</div>
      </div>
      <SaveLink order={order} />
    </section>
  );
}

/** A saved link brings its secret after the #. It is used once, then taken out of the address bar. */
function useSavedLink(number) {
  const { connected } = useShop().settings;
  const [state, setState] = useState('opening');
  useEffect(() => {
    const secret = window.location.hash.slice(1);
    const open = async () => {
      if (!connected || !number || !secret) return 'done';
      const answer = await readOrders([{ number, secret }]).catch(() => ({ failed: true }));
      if (answer.failed) return 'failed';
      useOrders.getState().save(answer.orders.map((order) => ({ ...order, secret })));
      window.history.replaceState(null, '', window.location.pathname);
      return 'done';
    };
    open().then(setState);
  }, [connected, number]);
  return state;
}

const NotReached = () => (
  <div role="alert" className="panel flex flex-col items-center gap-3.5 px-5 py-14 text-center">
    <p className="max-w-90 text-base leading-6 text-quiet">
      <strong className="block text-[19px] leading-7 text-ink">We could not reach the shop.</strong>
      Check your internet connection and try again.
    </p>
    <Button onClick={() => window.location.reload()}>Try again</Button>
  </div>
);

function NoOrders({ unknown }) {
  const { products, settings } = useShop();
  const add = useOrders((state) => state.add);
  return (
    <div className="panel flex flex-col items-center gap-3.5 px-5 py-14 text-center lg:py-20">
      <ReceiptText aria-hidden="true" className="size-12 text-line-strong" strokeWidth={1.5} />
      <p className="max-w-90 text-base leading-6 text-quiet">
        <strong className="block text-[19px] leading-7 text-ink">{unknown ? 'That order is not on this device.' : 'No orders yet.'}</strong>
        {unknown ? 'Check the order number, or look for the order with your phone number.' : 'Orders you place on this device show here, with every step.'}
      </p>
      <Link href={unknown ? '/orders/find' : '/products'} className={buttonVariants()}>
        {unknown ? 'Find an order' : 'See products'}
      </Link>
      {!settings.connected && (
        <Button variant="quiet" size="sm" onClick={() => add(...sampleOrders(products))}>
          Add sample orders
        </Button>
      )}
    </div>
  );
}

const Waiting = () => (
  <div role="status" aria-busy="true" aria-label="Opening your orders" className="grid gap-4 lg:grid-cols-[22rem_1fr] lg:gap-7">
    <div className="flex flex-col gap-3">
      <Skeleton className="h-34" />
      <Skeleton className="h-34" />
    </div>
    <Skeleton className="h-80 max-lg:hidden" />
  </div>
);

/** A list on a phone, with each order on its own page. On a computer the list stays beside the open order. */
export function OrdersView({ number = null }) {
  const ready = useHydrated();
  const orders = useOrders((state) => state.orders);
  const link = useSavedLink(number);

  if (!ready) return <Waiting />;
  const chosen = number && orders.find((order) => order.number === number);
  if (number && !chosen && link === 'opening') return <Waiting />;
  if (number && !chosen && link === 'failed') return <NotReached />;
  if (!orders.length || (number && !chosen)) return <NoOrders unknown={Boolean(number)} />;

  const current = orders.filter((order) => !isFinished(order));
  const earlier = orders.filter(isFinished);
  const shown = chosen || current[0] || earlier[0];

  return (
    <div className="lg:grid lg:grid-cols-[22rem_1fr] lg:items-start lg:gap-7">
      <KeepFresh />
      <div className={cn('flex flex-col gap-3', number && 'max-lg:hidden')}>
        {[
          ['Current', current],
          ['Earlier', earlier],
        ].map(
          ([title, list]) =>
            list.length > 0 && (
              <section key={title} className="flex flex-col gap-3 pb-2.5">
                <h2 className={H2}>{title}</h2>
                <ul className="flex flex-col gap-3">
                  {list.map((order) => (
                    <Card key={order.number} order={order} open={order === shown} />
                  ))}
                </ul>
              </section>
            ),
        )}
        <Link href="/orders/find" className={buttonVariants({ variant: 'quiet', size: 'sm', className: 'self-center lg:-ml-2 lg:self-start lg:px-2' })}>
          Find an order from another phone
        </Link>
      </div>
      <Detail key={shown.number} order={shown} className={cn(!number && 'max-lg:hidden')} />
    </div>
  );
}

export const OneOrder = ({ params }) => <OrdersView number={use(params).number} />;
