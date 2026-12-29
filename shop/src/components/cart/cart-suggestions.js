'use client';

import { useHydrated } from '@/stores/hydrated';
import { suggestFor } from '@/lib/suggest';
import { cn } from '@/lib/utils';
import { SectionTitle } from '@/components/home/section-title';
import { ProductLine } from '@/components/product/product-line';
import { ProductRow } from '@/components/product/product-card';
import { useCartLines, useShop } from '@/components/shop-provider';

const WHY = {
  together: { title: 'Often bought with what is in your cart', note: 'Counted from past orders' },
  best: { title: 'Best sellers this month', note: 'In the most orders over the last 30 days' },
  featured: { title: 'Featured' },
};

/** Something that goes with the cart. On a phone and in the panel two short lines, so the way to checkout stays near. */
export function CartSuggestions({ wide }) {
  const { products } = useShop();
  const { lines } = useCartLines();
  const { why, products: found } = suggestFor(lines.map(({ product }) => product.id), products, 5);
  if (!useHydrated() || lines.length === 0 || found.length === 0) return null;
  return (
    <section>
      <SectionTitle {...WHY[why]} />
      <ul className={cn('panel px-3.5', wide && 'lg:hidden')}>
        {found.slice(0, 2).map((product) => (
          <ProductLine key={product.id} product={product} />
        ))}
      </ul>
      {wide && (
        <div className="max-lg:hidden">
          <ProductRow products={found} />
        </div>
      )}
    </section>
  );
}
