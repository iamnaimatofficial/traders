'use client';

import { createContext, use } from 'react';
import { NO_PICTURE } from '@/lib/pos-products';
import { useCart } from '@/stores/cart';
import { buildCart } from '@/lib/cart-lines';

const Shop = createContext(null);

export const ShopProvider = ({ products, minimumOrder, settings, children }) => <Shop value={{ products, minimumOrder, settings }}>{children}</Shop>;

export const useShop = () => use(Shop);

/** The cart with today's prices and stock. */
export function useCartLines() {
  const { products, minimumOrder } = useShop();
  const items = useCart((state) => state.items);
  const found = useCart((state) => (state.found?.requestId === state.requestId ? state.found.problems : undefined));
  return buildCart(items, products, minimumOrder, found);
}

/** What is in an order, as it is sold today: for its picture. The order itself may be from before the picture changed. */
export function useLineProduct() {
  const { products } = useShop();
  return ({ key }) => products.find((product) => product.id === key.split(':')[0]) ?? { image: NO_PICTURE, category: { name: '' } };
}
