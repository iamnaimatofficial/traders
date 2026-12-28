'use client';

import { useEffect } from 'react';
import { readOrders } from '@/app/orders/actions';
import { isFinished } from '@/lib/order-progress';
import { useOrders } from '@/stores/orders';
import { useShop } from '@/components/shop-provider';

const EVERY = 60_000;

/** Asks how this device's orders stand: when the page opens, when the customer comes back to it, and each minute it is looked at. */
export function KeepFresh() {
  const { connected } = useShop().settings;

  useEffect(() => {
    if (!connected) return;
    let asking = false;
    const ask = async (all) => {
      const { orders, save } = useOrders.getState();
      const wanted = orders.filter((order) => order.secret && (all || !isFinished(order)));
      if (asking || document.hidden || wanted.length === 0) return;
      asking = true;
      try {
        const answer = await readOrders(wanted.map(({ number, secret }) => ({ number, secret })));
        if (answer.orders) save(answer.orders);
      } catch {
        // No internet. What was saved stays on the page, and the next minute asks again.
      }
      asking = false;
    };
    const open = () => ask(false);
    ask(true);
    const timer = setInterval(open, EVERY);
    document.addEventListener('visibilitychange', open);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', open);
    };
  }, [connected]);

  return null;
}
