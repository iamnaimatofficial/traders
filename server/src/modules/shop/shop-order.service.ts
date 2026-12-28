import { BookingSource, BookingStatus, Prisma } from '@prisma/client';
import { logger } from '../../config/logger.js';
import { prisma } from '../../config/prisma.js';
import { conflict, notFound } from '../../utils/app-error.js';
import { decimalToString } from '../../utils/numeric.js';
import { ONLINE_ORDER_LIFE_MS, bookingState } from '../bookings/booking.lifecycle.js';
import { lockBooking, priceBooking, takeBookingNumber } from '../bookings/booking.service.js';
import { availableStock } from './availability.js';
import { ONLINE, lowLevelOf, shopProductSelect, unitsForSale } from './catalogue.service.js';
import { orderSecret, secretOpens } from './order-secret.js';
import { shopOrderSelect, toShopOrder, type ShopOrder } from './shop-order.view.js';
import type { CartItem, FindOrderInput, OrderKey, PlaceOrderInput } from './shop.schema.js';

type Tx = Prisma.TransactionClient;

/**
 * Why a cart cannot be ordered as it is. `left` counts that line's own unit; it is null
 * while there is plenty, because how much is on the shelf is not for strangers.
 */
export type CartProblem =
  | { kind: 'gone'; productId: string; unitId: string }
  | { kind: 'less'; productId: string; unitId: string; left: number | null }
  | { kind: 'price'; total: string }
  | { kind: 'minimum'; minimum: string; total: string };

const ZERO = new Prisma.Decimal(0);

/** Today's price and stock for every line. Prices come from here and nowhere else. */
async function readCart(client: Tx | typeof prisma, items: CartItem[]) {
  const ids = [...new Set(items.map(({ productId }) => productId))];
  const [rows, left, business] = [
    await client.product.findMany({ where: { ...ONLINE, id: { in: ids } }, select: { ...shopProductSelect, minimumStock: true } }),
    await availableStock(client, ids),
    await client.business.findFirst({ select: { lowStockThreshold: true }, orderBy: { createdAt: 'asc' } }),
  ];
  const units = new Map(rows.map((row) => [row.id, unitsForSale(row)]));
  const low = new Set(rows.filter((row) => (left.get(row.id) ?? ZERO).lte(lowLevelOf(row, business))).map(({ id }) => id));

  const problems: CartProblem[] = [];
  const priced: { item: CartItem; price: Prisma.Decimal }[] = [];
  for (const item of items) {
    const { productId, unitId, quantity } = item;
    const unit = units.get(productId)?.find(({ id }) => id === unitId);
    if (!unit) {
      problems.push({ kind: 'gone', productId, unitId });
      continue;
    }
    priced.push({ item, price: unit.price });
    const remaining = left.get(productId) ?? ZERO;
    const possible = remaining.div(unit.conversion).floor().toNumber();
    if (quantity > possible) problems.push({ kind: 'less', productId, unitId, left: possible === 0 || low.has(productId) ? possible : null });
    // The product's next unit gets what this one really leaves.
    left.set(productId, remaining.minus(unit.conversion.mul(Math.min(quantity, possible))));
  }
  const total = priced.reduce((sum, { item, price }) => sum.plus(price.mul(item.quantity)), ZERO);
  return { problems, priced, total };
}

async function belowMinimum(client: Tx | typeof prisma, total: Prisma.Decimal): Promise<CartProblem[]> {
  const business = await client.business.findFirst({ select: { onlineMinimumOrder: true }, orderBy: { createdAt: 'asc' } });
  const minimum = business?.onlineMinimumOrder ?? ZERO;
  return total.lt(minimum) ? [{ kind: 'minimum', minimum: decimalToString(minimum), total: decimalToString(total) }] : [];
}

export async function checkCart(items: CartItem[]): Promise<{ problems: CartProblem[]; total: string }> {
  const { problems, total } = await readCart(prisma, items);
  return { problems: problems.length ? problems : await belowMinimum(prisma, total), total: decimalToString(total) };
}

export interface OpenedOrder {
  order: ShopOrder;
  secret: string;
}

/** What the customer types about themself, as an order keeps it. */
const detailsOf = ({ delivery, name, phone, address, notes }: PlaceOrderInput) => ({
  delivery,
  newCustomerName: name,
  newCustomerPhone: phone,
  newCustomerAddress: delivery === 'DELIVER' ? (address ?? null) : null,
  notes: notes ?? null,
});

const open = (row: Parameters<typeof toShopOrder>[0]): OpenedOrder => ({ order: toShopOrder(row), secret: orderSecret(row.id) });

/**
 * The order this was sent for before, if it was. A customer who never saw the answer may
 * have put their address or phone right before sending it again, so those are taken over
 * as long as nobody in the office has touched the order.
 */
async function findReplay(input: PlaceOrderInput): Promise<OpenedOrder | null> {
  const where = { clientRequestId: input.requestId };
  const row = await prisma.orderBooking.findUnique({ where, select: { source: true, ...shopOrderSelect } });
  if (!row) return null;
  if (row.source !== BookingSource.ONLINE) throw conflict('This order could not be placed. Open your cart and try again.');
  const details = detailsOf(input);
  if ((Object.keys(details) as (keyof typeof details)[]).every((field) => details[field] === row[field])) return open(row);

  return prisma.$transaction(async (tx) => {
    await lockBooking(tx, row.id);
    const now = await tx.orderBooking.findUniqueOrThrow({ where, select: shopOrderSelect });
    if (bookingState(now) !== 'PENDING' || now.shopEditedAt) return open(now);
    return open(await tx.orderBooking.update({ where, data: details, select: shopOrderSelect }));
  });
}

/**
 * Takes an online order: a booking like a booker's, with nobody as its booker.
 *
 * The products are locked while their stock is read, so of two customers after the last
 * carton one gets it. A sale locks products before the business too, so neither can hold
 * what the other waits for. The lock leaves room for a booking being written beside it,
 * which only needs the products to go on existing.
 */
export async function placeOrder(input: PlaceOrderInput): Promise<OpenedOrder & { replayed: boolean }> {
  const replay = await findReplay(input);
  if (replay) return { ...replay, replayed: true };

  try {
    const row = await prisma.$transaction(async (tx) => {
      const ids = [...new Set(input.items.map(({ productId }) => productId))].sort();
      await tx.$queryRaw`
        SELECT id FROM "Product" WHERE id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
        ORDER BY id FOR NO KEY UPDATE`;

      // Sent twice at once: the second waited for the first here, and must not be told that its own order took the stock.
      if (await tx.orderBooking.count({ where: { clientRequestId: input.requestId } })) return null;

      const { problems, priced, total } = await readCart(tx, input.items);
      if (problems.length === 0) {
        if (!total.eq(input.expectedTotal)) problems.push({ kind: 'price', total: decimalToString(total) });
        problems.push(...(await belowMinimum(tx, total)));
      }
      if (problems.length) throw conflict('Your order needs another look.', 'CONFLICT', { problems });

      const { money, rows } = await priceBooking(
        tx,
        priced.map(({ item, price }) => ({
          productId: item.productId,
          unitId: item.unitId,
          quantity: String(item.quantity),
          unitPrice: price.toFixed(2),
          discountType: 'AMOUNT' as const,
          discountValue: '0',
        })),
        '0',
      );
      const number = await takeBookingNumber(tx);
      const now = new Date();
      return tx.orderBooking.create({
        data: {
          number,
          clientRequestId: input.requestId,
          source: BookingSource.ONLINE,
          ...detailsOf(input),
          bookedAt: now,
          receivedAt: now,
          expiresAt: new Date(now.getTime() + ONLINE_ORDER_LIFE_MS),
          ...money,
          items: { create: rows },
        },
        select: shopOrderSelect,
      });
    });
    if (row) {
      logger.info({ bookingId: row.id, number: row.number }, 'Online order placed');
      return { ...open(row), replayed: false };
    }
  } catch (error) {
    // Two copies whose products did not make them queue: the unique index refuses the second.
    if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error;
  }
  const first = await findReplay(input);
  if (!first) throw conflict('This order could not be placed. Open your cart and try again.');
  return { ...first, replayed: true };
}

/** The orders these secrets open. One that does not match is left out, not explained. */
export async function readOrders(keys: OrderKey[]): Promise<ShopOrder[]> {
  const rows = await prisma.orderBooking.findMany({
    where: { source: BookingSource.ONLINE, number: { in: keys.map(({ number }) => number) } },
    select: shopOrderSelect,
    orderBy: { receivedAt: 'desc' },
  });
  return rows.filter((row) => keys.some(({ number, secret }) => number === row.number && secretOpens(row.id, secret))).map((row) => toShopOrder(row));
}

const NOT_FOUND = 'We could not find that order. Check the number and the phone.';

export async function findOrder({ number, phone }: FindOrderInput): Promise<OpenedOrder> {
  const row = await prisma.orderBooking.findFirst({
    where: { source: BookingSource.ONLINE, number, newCustomerPhone: phone },
    select: shopOrderSelect,
  });
  if (!row) throw notFound(NOT_FOUND);
  return open(row);
}

export async function cancelOrder({ number, secret }: OrderKey): Promise<ShopOrder> {
  const found = await prisma.orderBooking.findFirst({ where: { source: BookingSource.ONLINE, number }, select: { id: true } });
  if (!found || !secretOpens(found.id, secret)) throw notFound(NOT_FOUND);

  return prisma.$transaction(async (tx) => {
    await lockBooking(tx, found.id);
    const row = await tx.orderBooking.findUniqueOrThrow({ where: { id: found.id }, select: shopOrderSelect });
    const state = bookingState(row);
    if (state === 'APPROVED') {
      // Its sale was cancelled: there is nothing left to cancel.
      if (row.invoice?.status === 'CANCELLED') return toShopOrder(row);
      throw conflict('The shop has already started on this order. Call the shop to cancel it.');
    }
    if (state !== 'PENDING') return toShopOrder(row);
    logger.info({ bookingId: row.id, number: row.number }, 'Online order cancelled by the customer');
    return toShopOrder(
      await tx.orderBooking.update({
        where: { id: row.id },
        data: { status: BookingStatus.REJECTED, cancelledByCustomer: true, closedAt: new Date() },
        select: shopOrderSelect,
      }),
    );
  });
}
