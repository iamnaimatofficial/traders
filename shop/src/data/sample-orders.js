import { buildCart } from '@/lib/cart-lines';

// One order in every status, to look at the pages with. Offered only while the shop is on sample data.

const HOUR = 3_600_000;

const SAMPLES = [
  ['TEST-000418', 'dispatched', 'deliver', 26, { 'nimko:carton': 3, 'slim:carton': 2, 'straw:carton': 2, 'mirchi:carton': 1 }, ['pending', 'confirmed', 'processing', 'ready', 'dispatched']],
  ['TEST-000415', 'ready', 'collect', 30, { 'challa:carton': 2, 'bugles:packet': 24 }, ['pending', 'confirmed', 'ready']],
  ['TEST-000412', 'processing', 'deliver', 50, { 'salty:carton': 4 }, ['pending', 'confirmed', 'processing']],
  ['TEST-000409', 'confirmed', 'deliver', 54, { 'orange:carton': 1, 'choco:carton': 1 }, ['pending', 'confirmed']],
  ['TEST-000402', 'delivered', 'deliver', 260, { 'nimko:carton': 2, 'degi:carton': 2, 'orange:carton': 1 }, ['pending', 'confirmed', 'processing', 'ready', 'dispatched', 'delivered']],
  ['TEST-000391', 'cancelled', 'deliver', 430, { 'biryani:carton': 2 }, ['pending', 'cancelled']],
];

export function sampleOrders(products, now = Date.now()) {
  return SAMPLES.map(([number, status, how, hoursAgo, items, path]) => {
    const placed = now - hoursAgo * HOUR;
    const { lines, total } = buildCart(items, products);
    return {
      number,
      requestId: `sample-${number}`,
      status,
      how,
      name: 'Sample customer',
      phone: '03000000000',
      address: how === 'deliver' ? 'Sample address' : '',
      notes: '',
      placedAt: new Date(placed).toISOString(),
      history: path.map((step, index) => ({ status: step, at: new Date(placed + index * 2 * HOUR).toISOString() })),
      lines: lines.map(({ key, product, unit, quantity, sum }) => ({ key, name: product.name, slug: product.slug, image: product.image, tint: product.tint, unitName: unit.id, price: unit.price, quantity, sum })),
      total,
    };
  });
}
