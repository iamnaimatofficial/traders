import { create } from 'zustand';

/** What is typed on the Quick order page and not in the cart yet. It waits while the customer looks at a product, and is gone when the shop is closed. */
export const useList = create((set) => ({
  wanted: {},
  setWanted: (key, quantity) =>
    set(({ wanted: { [key]: _, ...rest } }) => ({ wanted: quantity > 0 ? { ...rest, [key]: quantity } : rest })),
  fill: (wanted) => set({ wanted }),
}));
