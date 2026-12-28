// What the POS answers to GET /api/shop/catalogue, in the shape its own tests hold it to.

export const PCS = '11111111-1111-4111-8111-111111111111';
export const CTN = '22222222-2222-4222-8222-222222222222';
export const BOX = '33333333-3333-4333-8333-333333333333';

export const SNACKS = 'aaaaaaaa-0000-4000-8000-000000000001';
export const DRINKS = 'aaaaaaaa-0000-4000-8000-000000000002';

export const NIMKO = 'bbbbbbbb-0000-4000-8000-000000000001';
export const JUICE = 'bbbbbbbb-0000-4000-8000-000000000002';
export const WATER = 'bbbbbbbb-0000-4000-8000-000000000003';

const product = (id, name, sku, categoryId, more) => ({
  id,
  slug: `${name}-${sku}`.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
  name,
  sku,
  barcode: null,
  description: null,
  categoryId,
  image: null,
  featured: false,
  popular: null,
  units: [{ id: PCS, name: 'pcs', size: '1', price: '10' }],
  stock: { state: 'in', left: null },
  ...more,
});

export const posAnswer = {
  minimumOrder: '1000',
  categories: [
    { id: DRINKS, name: 'Cold drinks' },
    { id: SNACKS, name: 'Snacks' },
  ],
  products: [
    product(NIMKO, 'Spicy Nimko', 'SN-1', SNACKS, {
      image: '/uploads/products/nimko.webp',
      popular: 1,
      units: [
        { id: CTN, name: 'ctn', size: '60', price: '600' },
        { id: BOX, name: 'Box', size: '12', price: '125.5' },
        { id: PCS, name: 'pcs', size: '1', price: '12.5' },
      ],
      stock: { state: 'low', left: '61' },
    }),
    product(JUICE, 'Mango Juice', 'MJ-1', DRINKS, { image: 'https://pictures.example/juice.webp', featured: true }),
    product(WATER, 'Water', 'W-1', DRINKS, { stock: { state: 'out', left: null } }),
  ],
};
