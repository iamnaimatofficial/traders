import { Prisma } from '@prisma/client';
import { logger } from '../../config/logger.js';
import { prisma } from '../../config/prisma.js';
import { decimalToString } from '../../utils/numeric.js';
import { publishedDesign } from '../shop-design/shop-design.service.js';
import type { PublishedDesign } from '../shop-design/shop-design.service.js';
import { offerPicture } from '../storage/r2-usage.js';
import { availableStock } from './availability.js';
import { goesWith, rising } from './suggestions.service.js';

/**
 * What the online shop may know about the products.
 *
 * Every field below is seen by strangers. Costs, wholesale prices, suppliers and how
 * much is really on the shelf are left out here, not in the shop.
 */

const POPULAR_DAYS = 30;
const POPULAR_COUNT = 10;
const NEW_DAYS = 30;

export interface ShopUnit {
  id: string;
  name: string;
  /** Base units in one of these. */
  size: string;
  price: string;
}

export interface ShopProduct {
  id: string;
  slug: string;
  name: string;
  sku: string;
  barcode: string | null;
  description: string | null;
  categoryId: string;
  image: string | null;
  featured: boolean;
  /** 1 for the one in the most sales this month; null outside the first ten. */
  popular: number | null;
  /** 1 for the one whose sales grow the fastest; null when they do not. */
  rising: number | null;
  /** Added to the POS in the last 30 days. */
  isNew: boolean;
  /** Ids of products bought in the same sales, closest first. */
  goesWith: string[];
  /** Largest first. */
  units: ShopUnit[];
  /** `left`, in base units, only when it is low. */
  stock: { state: 'in' | 'low' | 'out'; left: string | null };
}

/** What the letterhead prints, so what customers already have on paper. The names of the phone lines stay in the POS. */
export interface ShopBusiness {
  name: string;
  logo: string | null;
  address: string | null;
  /** The number to call first is the first one. */
  phones: string[];
}

export interface ShopCatalogue {
  /** Null until the business is set up. */
  business: ShopBusiness | null;
  minimumOrder: string;
  categories: { id: string; name: string }[];
  products: ShopProduct[];
  /** The owner's banners and offers of today; null for the shop's own. */
  design: PublishedDesign | null;
}

/** Everything a unit needs to be priced and sold online. */
export const shopProductSelect = {
  id: true,
  name: true,
  sku: true,
  sellingPrice: true,
  baseUnitId: true,
  baseUnit: { select: { name: true } },
  units: { where: { active: true }, select: { unitId: true, conversion: true, sellingPrice: true, unit: { select: { name: true } } } },
} satisfies Prisma.ProductSelect;

/** On sale online: in use, and ticked by the owner. */
export const ONLINE: Prisma.ProductWhereInput = { active: true, showOnline: true };

export interface PricedUnit {
  id: string;
  name: string;
  conversion: Prisma.Decimal;
  price: Prisma.Decimal;
}

/** Every unit a customer may buy it in, largest first. One without a price is not for sale. */
export function unitsForSale(product: Prisma.ProductGetPayload<{ select: typeof shopProductSelect }>): PricedUnit[] {
  return [
    { id: product.baseUnitId, name: product.baseUnit.name, conversion: new Prisma.Decimal(1), price: product.sellingPrice },
    ...product.units
      .filter(({ unitId }) => unitId !== product.baseUnitId)
      .map(({ unitId, unit, conversion, sellingPrice }) => ({ id: unitId, name: unit.name, conversion, price: sellingPrice })),
  ]
    .filter(({ price }) => price.gt(0))
    .sort((a, b) => b.conversion.cmp(a.conversion));
}

/** Plain letters and numbers only, so an address looks the same wherever it is pasted. */
const plain = (value: string) =>
  value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

function addresses(products: { id: string; name: string; sku: string }[]): Map<string, string> {
  const taken = new Set<string>();
  // By id, so the same product keeps the plain address when two would share one.
  return new Map(
    [...products]
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map(({ id, name, sku }) => {
        const wanted = [plain(name), plain(sku)].filter(Boolean).join('-');
        const slug = wanted && !taken.has(wanted) ? wanted : [wanted, id].filter(Boolean).join('-');
        taken.add(slug);
        return [id, slug];
      }),
  );
}

/** At or under this a product is low, and only then may a customer know how much there is. */
export const lowLevelOf = (product: { minimumStock: Prisma.Decimal }, business: { lowStockThreshold: Prisma.Decimal } | null) =>
  product.minimumStock.gt(0) ? product.minimumStock : (business?.lowStockThreshold ?? new Prisma.Decimal(0));

async function popularity(): Promise<Map<string, number>> {
  const since = new Date(Date.now() - POPULAR_DAYS * 86_400_000);
  const rows = await prisma.$queryRaw<{ productId: string }[]>`
    SELECT i."productId"
    FROM "InvoiceItem" i
    JOIN "Invoice" v ON v.id = i."invoiceId" AND v.status = 'POSTED' AND v.date >= ${since}
    JOIN "Product" p ON p.id = i."productId" AND p.active AND p."showOnline"
    GROUP BY i."productId"
    ORDER BY COUNT(DISTINCT v.id) DESC, i."productId"
    LIMIT ${POPULAR_COUNT}`;
  return new Map(rows.map(({ productId }, index) => [productId, index + 1]));
}

/** Prices and stock must reach the shop, also when what sells well cannot be counted. */
const orNothing = <T>(counted: Promise<Map<string, T>>) =>
  counted.catch((error: unknown) => {
    logger.error({ err: error }, 'Suggestions for the online shop could not be counted');
    return new Map<string, T>();
  });

export async function shopCatalogue(): Promise<ShopCatalogue> {
  const [business, rows, available, popular, faster, pairs] = await Promise.all([
    prisma.business.findFirst({
      select: {
        name: true,
        logoPath: true,
        address: true,
        phones: { select: { number: true }, orderBy: { sortOrder: 'asc' } },
        onlineMinimumOrder: true,
        lowStockThreshold: true,
        timezone: true,
      },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.product.findMany({
      where: ONLINE,
      select: {
        ...shopProductSelect,
        barcode: true,
        description: true,
        categoryId: true,
        category: { select: { id: true, name: true } },
        imagePath: true,
        featured: true,
        minimumStock: true,
        createdAt: true,
      },
      orderBy: [{ featured: 'desc' }, { name: 'asc' }, { id: 'asc' }],
    }),
    availableStock(prisma),
    orNothing(popularity()),
    orNothing(rising()),
    orNothing(goesWith()),
  ]);

  const none = new Prisma.Decimal(0);
  const slugs = addresses(rows);
  const newSince = Date.now() - NEW_DAYS * 86_400_000;
  const products = rows.flatMap((row) => {
    const units = unitsForSale(row);
    if (units.length === 0) return [];
    const left = available.get(row.id) ?? none;
    const state = left.lt(units.at(-1)!.conversion) ? 'out' : left.lte(lowLevelOf(row, business)) ? 'low' : 'in';
    return [
      {
        id: row.id,
        slug: slugs.get(row.id)!,
        name: row.name,
        sku: row.sku,
        barcode: row.barcode,
        description: row.description,
        categoryId: row.categoryId,
        image: offerPicture(row.imagePath),
        featured: row.featured,
        popular: popular.get(row.id) ?? null,
        rising: faster.get(row.id) ?? null,
        isNew: row.createdAt.getTime() > newSince,
        // The pairs are up to an hour old, so one of them may have left the shop since.
        goesWith: (pairs.get(row.id) ?? []).filter((id) => slugs.has(id)),
        units: units.map(({ id, name, conversion, price }) => ({
          id,
          name,
          size: decimalToString(conversion),
          price: decimalToString(price),
        })),
        stock: { state, left: state === 'low' ? decimalToString(left) : null },
      } satisfies ShopProduct,
    ];
  });

  const shown = new Set(products.map(({ categoryId }) => categoryId));
  const categories = [...new Map(rows.map(({ category }) => [category.id, category])).values()]
    .filter(({ id }) => shown.has(id))
    .sort((a, b) => a.name.localeCompare(b.name));
  const design = await publishedDesign(business?.timezone, {
    categories: shown,
    products: new Set(products.map(({ id }) => id)),
    canBeBought: new Set(products.filter(({ stock }) => stock.state !== 'out').map(({ id }) => id)),
  });
  return {
    business: business && { name: business.name, logo: offerPicture(business.logoPath), address: business.address, phones: business.phones.map(({ number }) => number) },
    minimumOrder: decimalToString(business?.onlineMinimumOrder ?? none),
    categories,
    products,
    design,
  };
}
