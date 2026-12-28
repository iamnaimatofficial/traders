'use client';

import { createContext, use } from 'react';
import { useCart } from '@/stores/cart';
import { buildCart } from '@/lib/cart-lines';

const Shop = createContext(null);

export const ShopProvider = ({ products, settings, children }) => <Shop value={{ products, settings }}>{children}</Shop>;

export const useShop = () => use(Shop);

/** The cart with today's prices and stock. */
export function useCartLines() {
  const { products } = useShop();
  const items = useCart((state) => state.items);
  return buildCart(items, products);
}
