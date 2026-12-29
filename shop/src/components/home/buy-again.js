'use client';

import { useOrders } from '@/stores/orders';
import { useHydrated } from '@/stores/hydrated';
import { lineKey } from '@/lib/cart-lines';
import { formatWhen } from '@/lib/dates';
import { boughtWith } from '@/lib/suggest';
import { count } from '@/lib/words';
import { cn } from '@/lib/utils';
import { ProductLine } from '@/components/product/product-line';
import { useShop } from '@/components/shop-provider';
import { SectionTitle } from './section-title';

const MOST = 3;

/** What was bought on this device, newest first, as far as it can be bought again today. */
function boughtBefore(orders, products) {
  const found = new Map();
  for (const order of orders) {
    for (const { key, quantity } of order.lines) {
      const product = products.find(({ id, stock }) => stock.state !== 'out' && key.startsWith(`${id}:`));
      const unit = product?.units.find(({ id }) => key === lineKey(product.id, id));
      if (unit && !found.has(product.id)) found.set(product.id, { product, unit, quantity, order });
    }
  }
  return [...found.values()].slice(0, MOST);
}

/** What the customer had before may stand in another list too; what others bought with it may not. */
export function BuyAgain({ shown }) {
  const { products } = useShop();
  const orders = useOrders((state) => state.orders);
  const again = boughtBefore(useHydrated() ? orders : [], products);
  if (again.length === 0) return null;
  const together = boughtWith(again.map(({ product }) => product.id), products, MOST - 1, shown);
  const oneOrder = again.every(({ order }) => order === again[0].order);
  return (
    <section>
      <SectionTitle title="Buy again" note={oneOrder ? `From your order of ${formatWhen(again[0].order.placedAt)}` : 'From your last orders'} href="/orders" link="See my orders" />
      <div className={cn('grid gap-3 lg:gap-6', together.length > 0 && 'lg:grid-cols-[3fr_2fr]')}>
        <ul className="panel px-3.5 lg:px-5">
          {again.map(({ product, unit, quantity }) => (
            <ProductLine key={product.id} product={product} unit={unit} note={`${count(quantity, unit.word)} last time`} label="Add again" first={quantity} />
          ))}
        </ul>
        {together.length > 0 && (
          <div className="rounded-card bg-tint px-3.5 pt-4 pb-1 lg:px-5">
            <h3 className="text-[17px] leading-6 font-extrabold">Often bought with these</h3>
            <p className="pb-1 text-sm leading-5 text-quiet">Other customers put them in the same order.</p>
            <ul>
              {together.map((product) => (
                <ProductLine key={product.id} product={product} />
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
