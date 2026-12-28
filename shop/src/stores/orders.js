import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { cleanDetails, cleanOrders } from '@/lib/saved-orders';
import { savedOnDevice } from './saved';

// Orders placed on this device, as they were when last asked about, so they open without internet.
// The POS keeps the real ones. `secret` is what opens an order there.

const MOST = 50;

const newestFirst = (orders) => orders.toSorted((a, b) => Date.parse(b.placedAt) - Date.parse(a.placedAt)).slice(0, MOST);

export const useOrders = create(
  persist(
    (set) => ({
      orders: [],
      details: null,

      add: (...added) =>
        set(({ orders }) => ({ orders: newestFirst([...orders, ...added.filter((order) => !orders.some((each) => each.requestId === order.requestId))]) })),

      /** What the shop says about orders now. One found by its number and phone is new to this device. */
      save: (fresh) =>
        set(({ orders }) => {
          const byNumber = new Map(orders.map((order) => [order.number, order]));
          for (const { requestId: _, ...order } of fresh) byNumber.set(order.number, { requestId: `found-${order.number}`, ...byNumber.get(order.number), ...order });
          return { orders: newestFirst([...byNumber.values()]) };
        }),

      /** On samples only: with a POS it is the shop that cancels. */
      cancel: (number) =>
        set(({ orders }) => ({
          orders: orders.map((order) =>
            order.number === number && order.status === 'pending'
              ? { ...order, status: 'cancelled', cancelledBy: 'customer', history: [...order.history, { status: 'cancelled', at: new Date().toISOString() }] }
              : order,
          ),
        })),

      remember: (details) => set({ details }),
    }),
    {
      name: 'shop-orders',
      version: 1,
      storage: savedOnDevice,
      partialize: ({ orders, details }) => ({ orders, details }),
      merge: (saved, current) => ({
        ...current,
        orders: newestFirst(cleanOrders(saved?.orders)),
        details: cleanDetails(saved?.details),
      }),
    },
  ),
);
