import type { ProductOption } from '@/features/stock/product-options';
import type { OutboxSale } from './outbox-store';

/**
 * Stock as the counter should see it while sales are waiting to sync: what the
 * server last reported, less what has been sold on this device since and not yet
 * sent.
 *
 * Without this, a counter selling offline would see the same "12 bags
 * available" all afternoon while handing them out. It stays advisory, like the
 * stock hint it feeds: the server checks stock again when each sale arrives, and
 * a sale that finds the shelf empty is set aside for review rather than posted.
 *
 * Sales already synced are not subtracted: the next fetch of the products
 * includes them.
 */
export function subtractQueuedSales(products: ProductOption[], sales: OutboxSale[]): ProductOption[] {
  const pending = sales.filter((sale) => sale.status === 'waiting' || sale.status === 'sending');
  if (pending.length === 0) return products;

  const byId = new Map(products.map((product) => [product.id, product]));
  const sold = new Map<string, number>();
  for (const sale of pending) {
    // A booked order is not a sale: the goods are still on the shelf.
    if (sale.kind === 'booking') continue;
    for (const item of sale.payload.items) {
      const product = byId.get(item.productId);
      if (!product) continue;
      const unit = item.unitId && item.unitId !== product.baseUnitId ? product.units.find((candidate) => candidate.unitId === item.unitId) : undefined;
      const conversion = unit ? Number(unit.conversion) : 1;
      const quantity = Number(item.quantity) * (Number.isFinite(conversion) && conversion > 0 ? conversion : 1);
      if (Number.isFinite(quantity)) sold.set(product.id, (sold.get(product.id) ?? 0) + quantity);
    }
  }
  if (sold.size === 0) return products;

  return products.map((product) => {
    const out = sold.get(product.id);
    if (!out) return product;
    const remaining = Math.round((Number(product.currentStock) - out) * 1000) / 1000;
    return { ...product, currentStock: String(remaining) };
  });
}
