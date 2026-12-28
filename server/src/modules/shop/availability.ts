import { Prisma } from '@prisma/client';
import type { prisma } from '../../config/prisma.js';

/**
 * What the online shop may still sell, in base units.
 *
 * What is on the shelf, less what is promised to online orders the office has not
 * finished with: those still waiting, as they were ordered, and those saved as a draft
 * sale, as the draft now stands. A posted sale has already left the shelf, and a
 * booker's order never held any stock.
 */
export async function availableStock(
  client: Prisma.TransactionClient | typeof prisma,
  productIds?: readonly string[],
): Promise<Map<string, Prisma.Decimal>> {
  if (productIds?.length === 0) return new Map();
  const wanted = productIds
    ? Prisma.sql`WHERE p.id IN (${Prisma.join(productIds.map((id) => Prisma.sql`${id}::uuid`))})`
    : Prisma.empty;
  const rows = await client.$queryRaw<{ id: string; available: string }[]>`
    WITH held AS (
      SELECT i."productId", i.quantity * i.conversion AS quantity
      FROM "OrderBookingItem" i
      JOIN "OrderBooking" b ON b.id = i."bookingId"
      WHERE b.source = 'ONLINE' AND b.status = 'PENDING' AND b."expiresAt" > ${new Date()}
      UNION ALL
      SELECT i."productId", i."baseQuantity"
      FROM "InvoiceItem" i
      JOIN "Invoice" v ON v.id = i."invoiceId" AND v.status = 'DRAFT'
      JOIN "OrderBooking" b ON b."invoiceId" = v.id AND b.source = 'ONLINE'
    ), promised AS (
      SELECT "productId", SUM(quantity) AS quantity FROM held GROUP BY "productId"
    )
    SELECT p.id, GREATEST(p."currentStock" - COALESCE(promised.quantity, 0), 0)::text AS available
    FROM "Product" p
    LEFT JOIN promised ON promised."productId" = p.id
    ${wanted}`;
  return new Map(rows.map(({ id, available }) => [id, new Prisma.Decimal(available)]));
}
