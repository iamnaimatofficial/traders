'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { useCart } from './cart';
import { useOrders } from './orders';

const never = () => () => {};

/** False while the page is still the one the server sent, which knows nothing of this device's cart and orders. */
export const useHydrated = () => useSyncExternalStore(never, () => true, () => false);

/** Empties a cart whose order was placed, if the customer left before the "Order placed" page could do it. */
export function dropSentCart() {
  const { requestId, clear } = useCart.getState();
  if (requestId && useOrders.getState().orders.some((order) => order.requestId === requestId)) clear();
}

/** Follows a cart or order that changes in another tab. */
export function KeepTabsTogether() {
  useEffect(() => {
    dropSentCart();
    const follow = ({ key }) => {
      for (const store of [useCart, useOrders]) if (key === null || key === store.persist.getOptions().name) store.persist.rehydrate();
    };
    window.addEventListener('storage', follow);
    return () => window.removeEventListener('storage', follow);
  }, []);
  return null;
}
