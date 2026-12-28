import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { cleanDetails, cleanOrders } from '@/lib/saved-orders';
import { savedOnDevice } from './saved';

// Orders placed on this device. Later the POS keeps them, and this holds only the secret that opens each one.

const MOST = 50;

const newestFirst = (orders) => orders.toSorted((a, b) => Date.parse(b.placedAt) - Date.parse(a.placedAt)).slice(0, MOST);

export const useOrders = create(
  persist(
    (set) => ({
      orders: [],
      details: null,

      add: (...added) =>
        set(({ orders }) => ({ orders: newestFirst([...orders, ...added.filter((order) => !orders.some((each) => each.requestId === order.requestId))]) })),

      cancel: (number) =>
        set(({ orders }) => ({
          orders: orders.map((order) =>
            order.number === number && order.status === 'pending'
              ? { ...order, status: 'cancelled', history: [...order.history, { status: 'cancelled', at: new Date().toISOString() }] }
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
