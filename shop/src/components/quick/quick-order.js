'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useShallow } from 'zustand/react/shallow';
import { Repeat } from 'lucide-react';
import { useCart } from '@/stores/cart';
import { useHydrated } from '@/stores/hydrated';
import { useList } from '@/stores/list';
import { lineKey } from '@/lib/cart-lines';
import { add, formatRupees, multiply } from '@/lib/money';
import { columnsOf, lastOrderList, mostOf, packsOf, summary } from '@/lib/quick-order';
import { MAX_ITEMS } from '@/lib/stock';
import { count } from '@/lib/words';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { TooSmall } from '@/components/cart/cart-view';
import { useLastOrder } from '@/components/orders/last-order';
import { IntentLink } from '@/components/product/intent-link';
import { ProductPicture } from '@/components/product/product-picture';
import { StockLabel } from '@/components/product/stock-label';
import { Quantity } from '@/components/quantity';
import { useShop } from '@/components/shop-provider';

const ROW = 'lg:grid lg:grid-cols-[minmax(0,1fr)_repeat(var(--packs),9rem)_6.5rem] lg:items-center lg:gap-x-3 lg:px-5';

function Row({ product, columns }) {
  const mine = (items) => Object.fromEntries(product.units.map(({ id }) => lineKey(product.id, id)).filter((key) => items[key]).map((key) => [key, items[key]]));
  const wanted = useList(useShallow((state) => mine(state.wanted)));
  const items = useCart(useShallow((state) => mine(state.items)));
  const setWanted = useList((state) => state.setWanted);
  const ready = useHydrated();
  const inCart = ready ? items : {};
  const sum = add(product.units.map(({ id, price }) => multiply(price, wanted[lineKey(product.id, id)] ?? 0)));
  const soldOut = product.stock.state === 'out';

  const pack = (unit) => {
    const key = lineKey(product.id, unit.id);
    const most = mostOf(product, unit.id, inCart, wanted);
    const quantity = wanted[key] ?? 0;
    return (
      <div key={unit.id} className="flex items-center justify-between gap-3 py-1 lg:block lg:py-0">
        <p className="text-sm leading-5 text-quiet lg:pb-1">
          <strong className="text-ink max-lg:block max-lg:text-[15px]">{formatRupees(unit.price)}</strong> {unit.size > 1 ? `${unit.word} of ${unit.size}` : unit.word}
        </p>
        <div>
          <Quantity name={`${product.name}, ${unit.name}`} value={quantity} max={Math.max(most, quantity)} live onChange={(next) => setWanted(key, next)} className="w-36 inset-ring-line-strong lg:w-full" />
          {quantity > 0 && quantity >= most && most < MAX_ITEMS && <p className="pt-1 text-xs leading-4 font-semibold text-amber">That is all we have.</p>}
        </div>
      </div>
    );
  };

  return (
    <li className={cn(ROW, 'border-t border-line px-3.5 py-3.5 first:border-t-0 lg:py-3')}>
      <div className="flex items-center gap-3 max-lg:pb-2">
        <ProductPicture product={product} width={46} small className="h-14 w-11.5 shrink-0" />
        <div className="min-w-0 flex-1">
          <h2 className="leading-5 font-bold wrap-anywhere">
            <IntentLink href={`/product/${product.slug}`} className="underline-offset-3 hover:underline">
              {product.name}
            </IntentLink>
          </h2>
          <StockLabel product={product} />
        </div>
        <strong className="whitespace-nowrap lg:hidden">{sum > 0 && formatRupees(sum)}</strong>
      </div>
      {!soldOut &&
        packsOf(product).map((packs, column) => columns[column] && (
          <div key={columns[column]} className={cn('lg:flex lg:flex-col lg:gap-2', packs.length === 0 && 'max-lg:hidden')}>
            {packs.length > 0 ? packs.map(pack) : <span className="text-sm text-quiet">Not sold</span>}
          </div>
        ))}
      {soldOut && <span className="hidden text-sm text-quiet lg:col-[2/-2] lg:block">We have none left today.</span>}
      <strong className="hidden text-right font-extrabold whitespace-nowrap lg:block">{sum > 0 && formatRupees(sum)}</strong>
    </li>
  );
}

const ALL = 'all';

export function QuickOrder({ categories }) {
  const { products, minimumOrder } = useShop();
  const [category, setCategory] = useState(ALL);
  const router = useRouter();
  const ready = useHydrated();
  const { wanted, fill } = useList();
  const items = useCart((state) => state.items);
  const addList = useCart((state) => state.addList);
  const last = useLastOrder();

  const shown = products.filter((product) => category === ALL || product.category.slug === category);
  const columns = columnsOf(shown);
  const { lines, total, missing } = summary(wanted, ready ? items : {}, products, minimumOrder);
  const none = lines.length === 0;

  const enough = none ? null : missing > 0 ? (
    <p className="text-sm leading-5 font-semibold text-amber">
      <TooSmall problem={{ missing, minimum: minimumOrder }} />
    </p>
  ) : (
    minimumOrder > 0 && <p className="text-sm leading-5 font-semibold text-leaf">Over the smallest order of {formatRupees(minimumOrder)}</p>
  );
  const addAll = (
    <Button
      variant="next"
      size="lg"
      disabled={none}
      className="w-full"
      onClick={() => {
        addList(Object.fromEntries(lines.map(({ key, quantity }) => [key, quantity])));
        fill({});
        router.push('/cart');
      }}
    >
      Add all to cart
    </Button>
  );

  return (
    <main id="main" style={{ '--packs': columns.filter(Boolean).length }} className="flex flex-1 flex-col lg:wrap lg:gap-5 lg:pt-7 lg:pb-16">
      <div className="flex flex-wrap items-end justify-between gap-3 px-4 pt-3.5 pb-3 lg:p-0">
        <div>
          <h1 className="title-page max-lg:sr-only">Quick order</h1>
          <p className="text-quiet">
            Type how many you want of each pack<span className="max-lg:hidden">, then add everything at once</span>.
          </p>
        </div>
        {last && (
          <Button variant="outline" size="sm" onClick={() => fill(lastOrderList(last.lines, products, wanted, items))}>
            <Repeat aria-hidden="true" />
            Fill in my last order
          </Button>
        )}
      </div>
      <div role="group" aria-label="Category" className="no-bar flex shrink-0 gap-2 overflow-x-auto px-4 py-1 pb-3 lg:flex-wrap lg:p-0">
        {[{ slug: ALL, name: 'All products' }, ...categories].map(({ slug, name }) => (
          <button
            key={slug}
            type="button"
            aria-pressed={slug === category}
            onClick={() => setCategory(slug)}
            className={cn('min-h-11 shrink-0 rounded-control bg-white px-4 font-semibold inset-ring inset-ring-line-strong', slug === category ? 'bg-navy text-white inset-ring-navy' : 'hover:bg-tint')}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="flex flex-1 flex-col xl:grid xl:grid-cols-[minmax(0,1fr)_18rem] xl:items-start xl:gap-6">
        <div className="border-line bg-white max-lg:border-y lg:rounded-card lg:border">
          <div aria-hidden="true" className={cn(ROW, 'hidden rounded-t-card bg-tint py-3 text-sm font-bold')}>
            <span>Product</span>
            {columns.filter(Boolean).map((name) => (
              <span key={name}>{name}</span>
            ))}
            <span className="text-right">Amount</span>
          </div>
          <ul aria-label="Products">
            {shown.map((product) => (
              <Row key={product.id} product={product} columns={columns} />
            ))}
          </ul>
        </div>
        <aside aria-label="Your list" className="sticky bottom-0 mt-auto border-t border-line bg-white px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] xl:top-24 xl:bottom-auto xl:mt-0 xl:rounded-card xl:border xl:border-t-6 xl:border-t-yellow xl:p-5">
          <h2 className="text-[19px] leading-6.5 font-extrabold max-xl:sr-only">Your list</h2>
          {none && <p className="pt-1 pb-3 text-quiet max-xl:hidden">Nothing yet. Type a number next to a product.</p>}
          <ul className="max-h-[40svh] overflow-y-auto max-xl:hidden">
            {lines.map(({ key, product, unit, quantity, sum }) => (
              <li key={key} className="flex justify-between gap-3 border-t border-line py-2.5 first:border-t-0">
                <span className="min-w-0">
                  <strong className="block leading-5 wrap-anywhere">{product.name}</strong>
                  <span className="text-sm text-quiet">{count(quantity, unit.word)}</span>
                </span>
                <strong className="whitespace-nowrap">{formatRupees(sum)}</strong>
              </li>
            ))}
          </ul>
          <p aria-live="polite" className="flex items-baseline justify-between gap-3 border-line pb-1 xl:border-t xl:pt-3.5 xl:pb-2.5">
            <strong className="text-[17px] font-extrabold max-xl:text-[15px] max-xl:font-medium max-xl:text-quiet">
              <span className="xl:hidden">{count(lines.length, 'item')}</span>
              <span className="max-xl:hidden">Total</span>
            </strong>
            <strong className="text-[22px] leading-7.5 font-extrabold xl:text-2xl">{formatRupees(total)}</strong>
          </p>
          {enough}
          <div className="pt-2.5 xl:pt-3.5">{addAll}</div>
        </aside>
      </div>
    </main>
  );
}
