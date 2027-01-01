import type { InvoiceStatus } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { toDecimal } from '../../utils/numeric.js';

/**
 * What a customer was sold, and what each piece of it was really worth.
 *
 * A price on a bill is before the discounts. Giving back that price would hand over more
 * than was paid, so every figure here has the line's own discount and its share of the
 * bill's discount already off.
 */

type Client = Prisma.TransactionClient | typeof prisma;

const ZERO = new Prisma.Decimal(0);

/** What one sale line was paid at, kept as a fraction so no unit's price is rounded twice. */
export interface SoldRate {
  /** What was paid for the whole line, unrounded. */
  paid: Prisma.Decimal;
  /** Base units in the line. */
  baseQuantity: Prisma.Decimal;
  /** What one base unit cost the shop at that sale. */
  costPerBase: Prisma.Decimal;
}

interface RateSource {
  lineTotal: Prisma.Decimal;
  baseQuantity: Prisma.Decimal;
  conversion: Prisma.Decimal;
  purchasePrice: Prisma.Decimal;
  invoice: { total: Prisma.Decimal; discount: Prisma.Decimal };
}

function rateOf(line: RateSource): SoldRate {
  const beforeDiscount = line.invoice.total.add(line.invoice.discount);
  return {
    paid: beforeDiscount.isZero() ? ZERO : line.lineTotal.mul(line.invoice.total).div(beforeDiscount),
    baseQuantity: line.baseQuantity,
    costPerBase: line.purchasePrice.div(line.conversion),
  };
}

/** What the customer paid for one of a unit holding `conversion` base units, to the paisa. */
export function pricePer(rate: SoldRate, conversion: Prisma.Decimal): Prisma.Decimal {
  return rate.paid.mul(conversion).div(rate.baseQuantity).toDecimalPlaces(2);
}

export interface Purchases extends SoldRate {
  productId: string;
  /** Base units sold to this customer, and brought back by them, over all time. */
  bought: Prisma.Decimal;
  returned: Prisma.Decimal;
  /** The latest sale, which the rate is read from. */
  invoiceNumber: string;
  date: Date;
}

/** What a customer has bought, by product: the last price paid, how much, and how much came back. */
export async function purchasesOf(
  customerId: string,
  client: Client = prisma,
  productIds?: readonly string[],
): Promise<Map<string, Purchases>> {
  if (productIds?.length === 0) return new Map();
  const only = productIds
    ? Prisma.sql`AND item."productId" IN (${Prisma.join([...new Set(productIds)].map((id) => Prisma.sql`${id}::uuid`))})`
    : Prisma.empty;

  const sold = await client.$queryRaw<
    {
      productId: string;
      invoiceNumber: string;
      date: Date;
      total: string;
      discount: string;
      lineTotal: string;
      baseQuantity: string;
      conversion: string;
      purchasePrice: string;
      bought: string;
    }[]
  >`
    SELECT DISTINCT ON (item."productId")
      item."productId"::text      AS "productId",
      i."invoiceNumber"           AS "invoiceNumber",
      i.date                      AS "date",
      i.total::text               AS "total",
      i.discount::text            AS "discount",
      item."lineTotal"::text      AS "lineTotal",
      item."baseQuantity"::text   AS "baseQuantity",
      item.conversion::text       AS "conversion",
      item."purchasePrice"::text  AS "purchasePrice",
      (SUM(item."baseQuantity") OVER (PARTITION BY item."productId"))::text AS "bought"
    FROM "InvoiceItem" item
    JOIN "Invoice" i ON i.id = item."invoiceId"
    WHERE i."customerId" = ${customerId}::uuid AND i.status = 'POSTED'::"InvoiceStatus" ${only}
    ORDER BY item."productId", i.date DESC, i."createdAt" DESC, item.id
  `;
  const back = await client.$queryRaw<{ productId: string; quantity: string }[]>`
    SELECT item."productId"::text AS "productId", SUM(item."baseQuantity")::text AS "quantity"
    FROM "SalesReturnItem" item
    JOIN "SalesReturn" r ON r.id = item."returnId"
    WHERE r."customerId" = ${customerId}::uuid AND r.status = 'POSTED'::"SalesReturnStatus" ${only}
    GROUP BY item."productId"
  `;
  const returned = new Map(back.map((row) => [row.productId, toDecimal(row.quantity)]));

  return new Map(
    sold.map((row) => [
      row.productId,
      {
        productId: row.productId,
        invoiceNumber: row.invoiceNumber,
        date: row.date,
        bought: toDecimal(row.bought),
        returned: returned.get(row.productId) ?? ZERO,
        ...rateOf({
          lineTotal: toDecimal(row.lineTotal),
          baseQuantity: toDecimal(row.baseQuantity),
          conversion: toDecimal(row.conversion),
          purchasePrice: toDecimal(row.purchasePrice),
          invoice: { total: toDecimal(row.total), discount: toDecimal(row.discount) },
        }),
      },
    ]),
  );
}

/** Part of a returned item, and the sale line it was sold on. */
export interface ReturnSource {
  invoiceItemId: string;
  baseQuantity: Prisma.Decimal;
  amount: Prisma.Decimal;
}

/**
 * Finds which sale lines returned items came from, one list for each item.
 *
 * An item brought in from a bill is that bill's. Anything else is matched to the customer's
 * newest sales that still have some of it, after the earlier returns and the bill items of
 * this one. The quantities must already be known to fit.
 */
export async function sourcesOf(
  customerId: string,
  items: readonly { productId: string; invoiceItemId: string | null; baseQuantity: Prisma.Decimal; lineTotal: Prisma.Decimal }[],
  client: Client,
): Promise<ReturnSource[][]> {
  const wanted = new Map<string, Prisma.Decimal>();
  for (const item of items) wanted.set(item.productId, (wanted.get(item.productId) ?? ZERO).add(item.baseQuantity));
  const loose = [...new Set(items.filter((item) => !item.invoiceItemId).map((item) => item.productId))];

  // Only as many of the newest lines as could be needed: a walk-in customer has thousands.
  const rows =
    loose.length === 0
      ? []
      : await client.$queryRaw<{ id: string; productId: string; left: string }[]>`
          WITH wanted ("productId", quantity) AS (
            VALUES ${Prisma.join(loose.map((id) => Prisma.sql`(${id}::uuid, ${wanted.get(id)!.toString()}::numeric)`))}
          ), open_lines AS (
            SELECT
              item.id, item."productId", i.date, i."createdAt",
              item."baseQuantity" - COALESCE((
                SELECT SUM(source."baseQuantity")
                FROM "SalesReturnSource" source
                JOIN "SalesReturnItem" back ON back.id = source."returnItemId"
                JOIN "SalesReturn" r ON r.id = back."returnId"
                WHERE source."invoiceItemId" = item.id AND r.status = 'POSTED'::"SalesReturnStatus"
              ), 0) AS "left"
            FROM "InvoiceItem" item
            JOIN "Invoice" i ON i.id = item."invoiceId"
            WHERE i."customerId" = ${customerId}::uuid
              AND i.status = 'POSTED'::"InvoiceStatus"
              AND item."productId" IN (SELECT "productId" FROM wanted)
          ), newest AS (
            SELECT *, SUM("left") OVER (PARTITION BY "productId" ORDER BY date DESC, "createdAt" DESC, id) - "left" AS "newer"
            FROM open_lines
            WHERE "left" > 0
          )
          SELECT newest.id::text AS "id", newest."productId"::text AS "productId", newest."left"::text AS "left"
          FROM newest
          JOIN wanted ON wanted."productId" = newest."productId"
          WHERE newest."newer" < wanted.quantity
          ORDER BY newest.date DESC, newest."createdAt" DESC, newest.id
        `;
  const open = rows.map((row) => ({ ...row, left: toDecimal(row.left) }));
  for (const item of items) {
    const own = item.invoiceItemId ? open.find((line) => line.id === item.invoiceItemId) : undefined;
    if (own) own.left = own.left.sub(item.baseQuantity);
  }

  return items.map((item) => {
    if (item.invoiceItemId) return [{ invoiceItemId: item.invoiceItemId, baseQuantity: item.baseQuantity, amount: item.lineTotal }];
    const sources: ReturnSource[] = [];
    let missing = item.baseQuantity;
    let unshared = item.lineTotal;
    for (const line of open) {
      if (missing.lte(0)) break;
      if (line.productId !== item.productId || line.left.lte(0)) continue;
      const taken = Prisma.Decimal.min(line.left, missing);
      line.left = line.left.sub(taken);
      missing = missing.sub(taken);
      // The last one takes what is left, so the parts add up to the line.
      const amount = missing.isZero()
        ? unshared
        : Prisma.Decimal.min(item.lineTotal.mul(taken).div(item.baseQuantity).toDecimalPlaces(2), unshared);
      unshared = unshared.sub(amount);
      sources.push({ invoiceItemId: line.id, baseQuantity: taken, amount });
    }
    if (missing.gt(0)) throw new Error(`Returned goods do not match a sale: ${item.productId} is ${missing.toString()} short.`);
    return sources;
  });
}

export interface BillLine extends SoldRate {
  invoiceItemId: string;
  productId: string;
  productName: string;
  sku: string;
  /** The unit it was sold in, as the bill has it. */
  unitName: string;
  conversion: Prisma.Decimal;
  /** Base units of it not returned yet. */
  left: Prisma.Decimal;
  /** What was paid for those. Returning all that is left gives back exactly this. */
  leftAmount: Prisma.Decimal;
}

export interface Bill {
  id: string;
  invoiceNumber: string;
  date: Date;
  status: InvoiceStatus;
  customerId: string;
  customerName: string;
  lines: BillLine[];
}

/** Bills with what is left to return on each line, after the returns already made. */
export async function loadBills(invoiceIds: readonly string[], client: Client = prisma): Promise<Bill[]> {
  if (invoiceIds.length === 0) return [];
  const invoices = await client.invoice.findMany({
    where: { id: { in: [...invoiceIds] } },
    select: {
      id: true,
      invoiceNumber: true,
      date: true,
      status: true,
      total: true,
      discount: true,
      customer: { select: { id: true, name: true } },
      items: {
        select: {
          id: true,
          productId: true,
          productName: true,
          sku: true,
          unitName: true,
          conversion: true,
          baseQuantity: true,
          purchasePrice: true,
          lineTotal: true,
        },
        orderBy: [{ productName: 'asc' }, { id: 'asc' }],
      },
    },
  });
  // Goods brought back without the bill were priced from another sale, so they count here
  // at what this one charged for them: what is left must still be worth its own price.
  const back = await client.$queryRaw<{ invoiceItemId: string; quantity: string; looseQuantity: string; billAmount: string }[]>`
    SELECT
      source."invoiceItemId"::text AS "invoiceItemId",
      SUM(source."baseQuantity")::text AS "quantity",
      COALESCE(SUM(source."baseQuantity") FILTER (WHERE item."invoiceItemId" IS NULL), 0)::text AS "looseQuantity",
      COALESCE(SUM(source.amount) FILTER (WHERE item."invoiceItemId" IS NOT NULL), 0)::text AS "billAmount"
    FROM "SalesReturnSource" source
    JOIN "SalesReturnItem" item ON item.id = source."returnItemId"
    JOIN "SalesReturn" r ON r.id = item."returnId"
    JOIN "InvoiceItem" sold ON sold.id = source."invoiceItemId"
    WHERE r.status = 'POSTED'::"SalesReturnStatus"
      AND sold."invoiceId" IN (${Prisma.join(invoiceIds.map((id) => Prisma.sql`${id}::uuid`))})
    GROUP BY 1
  `;
  const returned = new Map(back.map((row) => [row.invoiceItemId, row]));

  return invoices.map((invoice) => {
    // Shared out on the running total, so the lines' paid amounts add up to the bill's
    // total to the paisa however the discount divides.
    let running = ZERO;
    const lines = invoice.items.map((item) => {
      const rate = rateOf({ ...item, invoice });
      const before = running.toDecimalPlaces(2);
      running = running.add(rate.paid);
      const back = returned.get(item.id);
      return {
        ...rate,
        invoiceItemId: item.id,
        productId: item.productId,
        productName: item.productName,
        sku: item.sku,
        unitName: item.unitName,
        conversion: item.conversion,
        left: item.baseQuantity.sub(back?.quantity ?? ZERO),
        leftAmount: back
          ? Prisma.Decimal.max(
              running.toDecimalPlaces(2).sub(before).sub(back.billAmount).sub(pricePer(rate, toDecimal(back.looseQuantity))),
              ZERO,
            )
          : running.toDecimalPlaces(2).sub(before),
      };
    });
    return {
      id: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      date: invoice.date,
      status: invoice.status,
      customerId: invoice.customer.id,
      customerName: invoice.customer.name,
      lines,
    };
  });
}
