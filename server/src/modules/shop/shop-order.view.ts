import type { DeliveryMethod, OrderStep, Prisma } from '@prisma/client';
import { decimalToString } from '../../utils/numeric.js';
import { bookingState } from '../bookings/booking.lifecycle.js';

/**
 * An online order as its customer sees it.
 *
 * Built field by field: the booking and its sale also hold the registered customer's
 * name, who handled the order and what the goods cost, and none of that is theirs.
 */

export type ShopOrderStatus = 'pending' | 'confirmed' | 'processing' | 'ready' | 'dispatched' | 'delivered' | 'cancelled';

const STEPS = ['PROCESSING', 'READY', 'DISPATCHED', 'DELIVERED'] as const satisfies readonly OrderStep[];

export const shopOrderSelect = {
  id: true,
  number: true,
  status: true,
  delivery: true,
  newCustomerName: true,
  newCustomerPhone: true,
  newCustomerAddress: true,
  notes: true,
  receivedAt: true,
  expiresAt: true,
  closedAt: true,
  shopEditedAt: true,
  cancelledByCustomer: true,
  rejectReason: true,
  subtotal: true,
  itemDiscount: true,
  discount: true,
  total: true,
  items: {
    orderBy: { position: 'asc' },
    select: {
      productId: true,
      productName: true,
      unitId: true,
      unitName: true,
      conversion: true,
      quantity: true,
      unitPrice: true,
      lineTotal: true,
    },
  },
  steps: { select: { step: true, at: true } },
  invoice: {
    select: {
      status: true,
      updatedAt: true,
      discount: true,
      total: true,
      customerTransactions: { select: { createdAt: true }, orderBy: { createdAt: 'asc' } },
      items: {
        select: {
          productId: true,
          productName: true,
          unitName: true,
          conversion: true,
          quantity: true,
          unitPrice: true,
          lineTotal: true,
          product: { select: { baseUnitId: true, baseUnit: { select: { name: true } }, units: { select: { unitId: true, unit: { select: { name: true } } } } } },
        },
      },
    },
  },
} satisfies Prisma.OrderBookingSelect;

type Row = Prisma.OrderBookingGetPayload<{ select: typeof shopOrderSelect }>;

export interface ShopOrderLine {
  productId: string;
  /** Null when that unit has since been taken off the product. */
  unitId: string | null;
  name: string;
  unitName: string;
  size: string;
  quantity: string;
  price: string;
  sum: string;
}

export interface ShopOrder {
  number: string;
  status: ShopOrderStatus;
  delivery: DeliveryMethod;
  name: string;
  phone: string;
  address: string | null;
  notes: string | null;
  placedAt: string;
  /** Taken off the whole order by the shop. */
  discount: string;
  total: string;
  /** What is in it is no longer what the customer sent. */
  changedByShop: boolean;
  cancelledBy: 'customer' | 'shop' | null;
  /** Why the shop turned it down, in its own words. */
  reason: string | null;
  history: { status: ShopOrderStatus; at: string }[];
  lines: ShopOrderLine[];
}

interface Happened extends Pick<Row, 'status' | 'receivedAt' | 'expiresAt' | 'closedAt' | 'steps'> {
  invoice: Pick<NonNullable<Row['invoice']>, 'status' | 'updatedAt' | 'customerTransactions'> | null;
}

/** Everything that has happened to it, oldest first. The last one is its status. */
export function orderHistory(order: Happened, now: Date = new Date()): ShopOrder['history'] {
  const { invoice, receivedAt, expiresAt } = order;
  const closedAt = order.closedAt ?? receivedAt;
  const history: { status: ShopOrderStatus; at: Date }[] = [{ status: 'pending', at: receivedAt }];

  const state = bookingState(order, now);
  if (state === 'EXPIRED') history.push({ status: 'cancelled', at: expiresAt });
  if (state === 'REJECTED') history.push({ status: 'cancelled', at: closedAt });
  // A draft is not a sale yet, so nothing has been promised to the customer.
  if (state === 'APPROVED' && invoice?.status !== 'DRAFT') {
    // The sale's first entry in the ledger is when it was posted; the last, when it was undone.
    const entries = invoice?.customerTransactions ?? [];
    history.push({ status: 'confirmed', at: entries[0]?.createdAt ?? closedAt });
    for (const step of STEPS) {
      const reached = order.steps.find((each) => each.step === step);
      if (reached) history.push({ status: step.toLowerCase() as ShopOrderStatus, at: reached.at });
    }
    if (invoice?.status === 'CANCELLED') history.push({ status: 'cancelled', at: entries.at(-1)?.createdAt ?? invoice.updatedAt });
  }
  return history.map(({ status, at }) => ({ status, at: at.toISOString() }));
}

/** What is in the order now: what was really sold once there is a sale, for the office may have changed the draft. */
function contents(row: Row): Pick<ShopOrder, 'lines' | 'discount' | 'total'> {
  const line = ({ productId, productName, unitName, conversion, quantity, unitPrice, lineTotal }: Omit<Row['items'][number], 'unitId'>, unitId: string | null) => ({
    productId,
    unitId,
    name: productName,
    unitName,
    size: decimalToString(conversion),
    quantity: decimalToString(quantity),
    price: decimalToString(unitPrice),
    sum: decimalToString(lineTotal),
  });
  if (!row.invoice || row.invoice.status === 'DRAFT') {
    return { discount: decimalToString(row.discount), total: decimalToString(row.total), lines: row.items.map((item) => line(item, item.unitId)) };
  }
  // A sale keeps the unit's name, not its id; the names are unique.
  const unitOf = ({ unitName, product }: NonNullable<Row['invoice']>['items'][number]) =>
    product.baseUnit.name === unitName ? product.baseUnitId : (product.units.find(({ unit }) => unit.name === unitName)?.unitId ?? null);
  const position = ({ productId, unitName }: { productId: string; unitName: string }) => {
    const index = row.items.findIndex((item) => item.productId === productId && item.unitName === unitName);
    return index < 0 ? row.items.length : index;
  };
  return {
    discount: decimalToString(row.invoice.discount),
    total: decimalToString(row.invoice.total),
    lines: [...row.invoice.items].sort((a, b) => position(a) - position(b)).map((item) => line(item, unitOf(item))),
  };
}

export function toShopOrder(row: Row, now: Date = new Date()): ShopOrder {
  const history = orderHistory(row, now);
  const { status } = history.at(-1)!;
  const { lines, discount, total } = contents(row);
  return {
    number: row.number,
    status,
    delivery: row.delivery ?? 'DELIVER',
    name: row.newCustomerName ?? '',
    phone: row.newCustomerPhone ?? '',
    address: row.newCustomerAddress,
    notes: row.notes,
    placedAt: row.receivedAt.toISOString(),
    discount,
    total,
    changedByShop: row.shopEditedAt !== null || total !== decimalToString(row.total),
    cancelledBy: status !== 'cancelled' ? null : row.cancelledByCustomer ? 'customer' : 'shop',
    reason: status === 'cancelled' && !row.cancelledByCustomer ? row.rejectReason : null,
    history,
    lines,
  };
}
