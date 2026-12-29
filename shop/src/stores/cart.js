import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { cleanItems } from '@/lib/cart-lines';
import { isId, newId } from '@/lib/ids';
import { addTo } from '@/lib/quick-order';
import { savedOnDevice } from './saved';

// Holds { 'nimko:carton': 3 } and nothing about prices: those always come from the products.
// `requestId` belongs to this exact cart, so sending it twice is still one order.
// `found` is what the POS said is wrong with it. That is about one cart at one moment, so it is not saved.

const withItems = (items) => ({ items, requestId: Object.keys(items).length ? newId() : null });

export const useCart = create(
  persist(
    (set) => ({
      items: {},
      requestId: null,
      found: null,

      setQuantity: (key, quantity) =>
        set(({ items }) => {
          if ((items[key] ?? 0) === quantity) return {};
          const { [key]: _, ...rest } = items;
          return withItems(quantity > 0 ? cleanItems({ ...items, [key]: quantity }) : rest);
        }),

      /** Puts an earlier order in the cart. Nothing already there is lost, and doing it twice adds nothing. */
      addOrder: (ordered) =>
        set(({ items }) => {
          const next = { ...items };
          for (const [key, quantity] of Object.entries(cleanItems(ordered))) next[key] = Math.max(next[key] ?? 0, quantity);
          return withItems(next);
        }),

      /** Adds a Quick order list on top of what is in the cart. */
      addList: (wanted) => set(({ items }) => withItems(cleanItems(addTo(items, cleanItems(wanted))))),

      note: (requestId, problems) => set({ found: { requestId, problems } }),

      clear: () => set(withItems({})),
    }),
    {
      name: 'shop-cart',
      version: 1,
      storage: savedOnDevice,
      partialize: ({ items, requestId }) => ({ items, requestId }),
      merge: (saved, current) => {
        const items = cleanItems(saved?.items);
        const { requestId } = withItems(items);
        return { ...current, items, requestId: requestId && isId(saved.requestId) ? saved.requestId : requestId };
      },
    },
  ),
);
