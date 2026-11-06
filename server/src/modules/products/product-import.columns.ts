/**
 * The columns a product import file may contain.
 *
 * One definition, three readers: the importer maps a file's headings through it,
 * the template download is built from it, and the instructions screen lists it.
 * Keeping them on the same list is what stops the instructions promising a column
 * the importer would then not recognise.
 */

export const IMPORT_COLUMN_KEYS = [
  'name',
  'sku',
  'category',
  'unit',
  'purchasePrice',
  'sellingPrice',
  'wholesalePrice',
  'barcode',
  'minimumStock',
  'openingStock',
  'description',
  'active',
  'packUnit',
  'packQuantity',
  'packPrice',
  'packBarcode',
] as const;

export type ImportColumnKey = (typeof IMPORT_COLUMN_KEYS)[number];

export interface ImportColumn {
  key: ImportColumnKey;
  /** The heading used in the template. Matching ignores case, spaces and punctuation. */
  heading: string;
  required: boolean;
  /** What goes in the cells, in a sentence a shopkeeper can act on. */
  summary: string;
  example: string;
  /** Other headings that mean the same thing, so a list exported from another system still maps. */
  aliases: string[];
  group: 'product' | 'stock' | 'pack';
}

export const IMPORT_COLUMNS: readonly ImportColumn[] = [
  {
    key: 'name',
    heading: 'Name',
    required: true,
    summary: 'The product name, 2 to 150 characters.',
    example: 'Basmati Rice 5kg',
    aliases: ['product name', 'item', 'item name', 'product'],
    group: 'product',
  },
  {
    key: 'sku',
    heading: 'SKU',
    required: true,
    summary:
      'A short code that is different for every product. Letters, numbers and . - _ / only, up to 64 characters. It is stored in capitals and is how an existing product is recognised.',
    example: 'RICE-5KG',
    aliases: ['code', 'item code', 'product code', 'product sku'],
    group: 'product',
  },
  {
    key: 'category',
    heading: 'Category',
    required: true,
    summary: 'The name of a category, spelled as it is in Settings → Categories.',
    example: 'Grains',
    aliases: ['category name', 'group'],
    group: 'product',
  },
  {
    key: 'unit',
    heading: 'Unit',
    required: false,
    summary: 'What stock is counted in — a unit from Settings → Units, such as pcs, kg or bag. Left blank it is pcs.',
    example: 'bag',
    aliases: ['base unit', 'uom', 'unit of measure'],
    group: 'product',
  },
  {
    key: 'purchasePrice',
    heading: 'Purchase Price',
    required: true,
    summary: 'What one unit costs you. A number, up to 2 decimal places, no currency sign.',
    example: '900',
    aliases: ['cost', 'cost price', 'purchase', 'buying price', 'buy price'],
    group: 'product',
  },
  {
    key: 'sellingPrice',
    heading: 'Selling Price',
    required: true,
    summary: 'What one unit sells for. A number, up to 2 decimal places.',
    example: '1100',
    aliases: ['price', 'sale price', 'sales price', 'retail price', 'sell price', 'selling'],
    group: 'product',
  },
  {
    key: 'wholesalePrice',
    heading: 'Wholesale Price',
    required: false,
    summary: 'The wholesale price of one unit, if you keep one. Leave blank if not.',
    example: '1050',
    aliases: ['wholesale', 'trade price'],
    group: 'product',
  },
  {
    key: 'barcode',
    heading: 'Barcode',
    required: false,
    summary: 'The code on the pack, letters, numbers and hyphens only. Must not be used by any other product.',
    example: '6291041500213',
    aliases: ['bar code', 'ean', 'upc'],
    group: 'product',
  },
  {
    key: 'minimumStock',
    heading: 'Minimum Stock',
    required: false,
    summary: 'Stock level at which the product shows as low. Left blank it is 0, which uses the shop-wide level.',
    example: '10',
    aliases: ['min stock', 'reorder level', 'minimum quantity', 'min qty', 'reorder'],
    group: 'stock',
  },
  {
    key: 'openingStock',
    heading: 'Opening Stock',
    required: false,
    summary:
      'How many units are on the shelf today, in the Unit above. Recorded as the product’s opening stock, once. Only for new products, and needs permission to record stock.',
    example: '120',
    aliases: ['stock', 'quantity', 'qty', 'opening', 'on hand', 'opening quantity', 'opening qty'],
    group: 'stock',
  },
  {
    key: 'description',
    heading: 'Description',
    required: false,
    summary: 'A note about the product, up to 1000 characters.',
    example: 'Long grain, aged 2 years',
    aliases: ['notes', 'details'],
    group: 'product',
  },
  {
    key: 'active',
    heading: 'Active',
    required: false,
    summary: 'Yes or No. A product that is not active cannot be sold. Left blank it is Yes.',
    example: 'Yes',
    aliases: ['status', 'is active'],
    group: 'product',
  },
  {
    key: 'packUnit',
    heading: 'Pack Unit',
    required: false,
    summary:
      'A second way of selling the product, such as a carton: the name of a unit from Settings → Units. Fill all four Pack columns, or none.',
    example: 'ctn',
    aliases: ['carton unit', 'secondary unit', 'selling unit'],
    group: 'pack',
  },
  {
    key: 'packQuantity',
    heading: 'Pack Quantity',
    required: false,
    summary: 'How many of the Unit above are in one pack. A carton of 24 is 24.',
    example: '10',
    aliases: ['pack size', 'conversion', 'units per pack', 'qty per pack', 'pack qty'],
    group: 'pack',
  },
  {
    key: 'packPrice',
    heading: 'Pack Price',
    required: false,
    summary: 'The selling price of one whole pack.',
    example: '10800',
    aliases: ['pack selling price', 'carton price'],
    group: 'pack',
  },
  {
    key: 'packBarcode',
    heading: 'Pack Barcode',
    required: false,
    summary: 'The barcode on the pack, if it has its own. Optional.',
    example: '6291041500220',
    aliases: ['carton barcode'],
    group: 'pack',
  },
];

/** How a file's heading is compared: no case, no spaces, no punctuation, no trailing asterisk. */
export function normaliseHeading(text: string): string {
  return text.toLowerCase().replace(/[\s_\-.*:()/]+/g, '');
}

const BY_HEADING: ReadonlyMap<string, ImportColumnKey> = new Map(
  IMPORT_COLUMNS.flatMap((column) =>
    [column.heading, ...column.aliases].map((heading) => [normaliseHeading(heading), column.key] as const),
  ),
);

/** Which column a heading in the file means, or null when it is not one of ours. */
export function columnForHeading(heading: string): ImportColumnKey | null {
  return BY_HEADING.get(normaliseHeading(heading)) ?? null;
}

export const HEADING_OF: Readonly<Record<ImportColumnKey, string>> = Object.fromEntries(
  IMPORT_COLUMNS.map((column) => [column.key, column.heading]),
) as Record<ImportColumnKey, string>;

/** A file larger than this is refused before it is read. */
export const IMPORT_MAX_FILE_BYTES = 5 * 1024 * 1024;
/** More rows than this are refused: one transaction should not hold a catalogue's worth of locks. */
export const IMPORT_MAX_ROWS = 2000;

/** SKUs starting like this are the template's example rows. */
export const SAMPLE_SKU_PREFIX = 'SAMPLE-';
