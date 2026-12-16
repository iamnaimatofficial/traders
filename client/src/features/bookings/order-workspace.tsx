import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { formatMoney, formatQuantity } from '@/lib/format';
import { useMediaQuery } from '@/lib/use-media-query';
import type { ProductOption } from '@/features/stock/product-options';
import { addToCart, cartTotals } from './cart';
import type { CartLine, OrderDraft } from './cart';
import { OrderCart } from './order-cart';
import { OrderCustomer } from './order-customer';
import { ProductBrowser } from './product-browser';
import { UnitSheet } from './unit-sheet';
import type { OrderLookups } from './use-order-lookups';

/**
 * The till, for taking an order and for changing one: who it is for and the products on one side, the order on the other.
 *
 * On a phone the order is a sheet under a button that stays under the thumb.
 * `footer` is what comes to and the button that sends it.
 */
export function OrderWorkspace({
  currency,
  draft,
  onChange,
  lookups,
  footer,
  sending,
  cartOpen,
  onCartOpenChange,
}: {
  currency: string;
  draft: OrderDraft;
  onChange: (patch: Partial<OrderDraft>) => void;
  lookups: OrderLookups;
  footer: ReactNode;
  sending: boolean;
  cartOpen: boolean;
  onCartOpenChange: (open: boolean) => void;
}) {
  const wide = useMediaQuery('(min-width: 1024px)');
  const [picked, setPicked] = useState<ProductOption | null>(null);

  const inOrder = useMemo(() => {
    const byProduct = new Map<string, string>();
    for (const line of draft.lines) {
      const text = `${formatQuantity(line.quantity)} ${line.unitName}`;
      const before = byProduct.get(line.productId);
      byProduct.set(line.productId, before ? `${before}, ${text}` : text);
    }
    return byProduct;
  }, [draft.lines]);

  const totals = cartTotals(draft);

  // Nothing may change while the order is on its way: a line added then would be
  // in neither the order sent nor the one left behind.
  const held = (content: ReactNode) => (
    <fieldset disabled={sending} className="contents">
      {content}
    </fieldset>
  );

  const cart = held(<OrderCart draft={draft} currency={currency} onChange={onChange} />);
  const count = `${draft.lines.length} ${draft.lines.length === 1 ? 'item' : 'items'}`;
  const customer = held(
    <OrderCustomer
      draft={draft}
      options={lookups.customerOptions}
      areas={lookups.areaChoices}
      needsArea={lookups.needsArea}
      onChange={onChange}
    />,
  );
  const browser = held(<ProductBrowser products={lookups.products} currency={currency} onPick={setPicked} inOrder={inOrder} />);

  return (
    <>
      {wide ? (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(0,22rem)] grid-rows-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,25rem)]">
          <div className="flex min-h-0 min-w-0 flex-col gap-2.5">
            {customer}
            {browser}
          </div>
          <Card className="flex min-h-0 flex-col overflow-hidden">
            <div className="flex shrink-0 items-baseline justify-between gap-2 border-b border-line px-4 py-2.5">
              <h2 className="text-h3">Order</h2>
              <span className="text-caption text-ink-muted">{count}</span>
            </div>
            <div data-scroll className="slim-scroll relative min-h-0 flex-1 overflow-y-auto px-4">
              {cart}
            </div>
            <div className="shrink-0 border-t border-line bg-surface px-4 py-3">{footer}</div>
          </Card>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-2.5">
          {customer}
          {browser}
          {/* Reaches the edges of the screen, and stays under the thumb. */}
          <div className="sticky bottom-0 z-20 -mx-4 -mb-3 shrink-0 border-t border-line bg-surface px-4 py-2.5 md:-mx-8 md:px-8">
            <Button className="w-full justify-between" disabled={draft.lines.length === 0} onClick={() => onCartOpenChange(true)}>
              <span>
                {count}, {formatMoney(totals.total, currency)}
              </span>
              <span>View order</span>
            </Button>
          </div>
          <Dialog open={cartOpen} onClose={() => onCartOpenChange(false)} title="Order" footer={footer}>
            <div data-scroll className="px-5 py-1">
              {cart}
            </div>
          </Dialog>
        </div>
      )}

      {picked && (
        <UnitSheet
          key={picked.id}
          product={picked}
          currency={currency}
          onClose={() => setPicked(null)}
          onAdd={(line: CartLine) => {
            onChange({ lines: addToCart(draft.lines, line) });
            setPicked(null);
          }}
        />
      )}
    </>
  );
}
