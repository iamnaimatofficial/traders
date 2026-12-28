// Sample products, used until the shop is connected to the POS.
// Names, SKUs and packet prices are real. Carton sizes, stock, barcodes and pictures are made up.

const LOW_STOCK = 240;

export const sampleCategories = [
  { slug: 'nimko-and-papar', name: 'Nimko and papar' },
  { slug: 'slanty-and-sticks', name: 'Slanty and sticks' },
  { slug: 'croakers', name: 'Croakers' },
  { slug: 'bugles-and-rings', name: 'Bugles and rings' },
];

const slugOf = (name) => name.toLowerCase().replaceAll("'", '').replace(/[^a-z0-9]+/g, '-');

const sample = (id, name, sku, category, price, perCarton, left, tint, popular) => ({
  id,
  slug: slugOf(name),
  name,
  sku,
  barcode: `TEST${sku.slice(-3)}`,
  category: sampleCategories.find((each) => each.slug === category),
  image: `/products/${id}.svg`,
  tint,
  popular,
  units: [
    { id: 'carton', word: 'carton', name: `Carton of ${perCarton}`, size: perCarton, price: price * perCarton },
    { id: 'packet', word: 'packet', name: 'Single packet', size: 1, price },
  ],
  stock: { state: left === 0 ? 'out' : left <= LOW_STOCK ? 'low' : 'in', left },
});

export const sampleProducts = [
  // id, name, SKU, category, packet price, packets in a carton, packets left, picture colour, place in Popular
  sample('nimko', 'Spicy Nimko', 'WOOW-SN-001', 'nimko-and-papar', 10, 60, 2640, '#ffedd0', 1),
  sample('slanty', 'Meri Slanty', 'WOOW-MS-003', 'slanty-and-sticks', 10, 60, 200, '#fff3c7', 2),
  sample('straw', 'Croakers, Strawberry', 'WOOW-CS-014', 'croakers', 20, 48, 1200, '#ffe8f0', 3),
  sample('bugles', 'Fish\'O Bugles, Sweet and Spicy', 'WOOW-FBS-010', 'bugles-and-rings', 10, 60, 1320, '#ffeed5', 4),
  sample('mirchi', 'De Mirchi Papar', 'WOOW-DM-017', 'nimko-and-papar', 20, 48, 960, '#ffe2bb', 5),
  sample('degi', 'Degi Papar', 'WOOW-DP-002', 'nimko-and-papar', 10, 60, 1800, '#fff4dd', null),
  sample('challa', 'Mazay Ka Challa', 'WOOW-MC-004', 'bugles-and-rings', 10, 60, 1560, '#fff2cf', null),
  sample('kabab', 'Tandoori Kabab', 'WOOW-TK-006', 'slanty-and-sticks', 10, 60, 0, '#ffe6d0', null),
  sample('slim', 'Karari Slim Sticks', 'WOOW-KSS-007', 'slanty-and-sticks', 10, 60, 1500, '#fff2ca', null),
  sample('choco', 'Croakers, Chocolate', 'WOOW-CC-013', 'croakers', 20, 48, 230, '#f8eada', null),
  sample('orange', 'Croakers, Orange', 'WOOW-CO-015', 'croakers', 20, 48, 1440, '#ffefd8', null),
  sample('salad', '3 Idiots, Salad Maza', 'WOOW-3I-016', 'slanty-and-sticks', 20, 48, 1104, '#f6fada', null),
  sample('salty', 'Fish\'O Bugles, Simple Salty', 'WOOW-FBS-011', 'bugles-and-rings', 10, 60, 1980, '#fff6e1', null),
  sample('biryani', 'Dum Biryani', 'WOOW-DB-008', 'nimko-and-papar', 10, 60, 1260, '#ffecc7', null),
  sample('hoops', 'Piyazzz French Onion Hoops', 'WOOW-PFOH-019', 'bugles-and-rings', 20, 48, 0, '#f5eeff', null),
];
