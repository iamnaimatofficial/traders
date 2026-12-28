import { BookingSource, BookingStatus, Prisma } from '@prisma/client';
import type { DeliveryMethod, InvoiceStatus, LineDiscountType, OrderStep } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { conflict, forbidden, notFound, unprocessable } from '../../utils/app-error.js';
import { localDateBounds, localDateKey } from '../../utils/date-range.js';
import { decimalToString } from '../../utils/numeric.js';
import { paginationMeta } from '../../utils/http.js';
import type { PaginationMeta } from '../../utils/http.js';
import { calculateInvoiceTotals } from '../invoices/invoice-totals.js';
import { ORDER_BOOKER } from '../roles/order-booker.js';
import { PERMISSIONS } from '../roles/permissions.js';
import { routeScopeFor } from '../roles/route-scope.js';
import { offerPicture } from '../storage/r2-usage.js';
import { BOOKING_LIFE_MS, CLOSED_BOOKING_KEEP_MS, ONLINE_ORDER_KEEP_MS, bookingState } from './booking.lifecycle.js';
import type { BookingState } from './booking.lifecycle.js';
import type { BookingSummaryQuery, CreateBookingInput, ListBookingsQuery, UpdateBookingInput } from './booking.schema.js';

/**
 * Order bookings.
 *
 * A booking is an order waiting for the office. It is deliberately not an
 * invoice with another status: it lives in its own tables, so stock, ledgers,
 * invoice numbers and every report are untouched by it without any of them
 * having to know it exists. Approving one (`booking.approval.ts`) is the only
 * way anything in it reaches the books.
 */

export interface Actor {
  id: string;
  permissions: string[];
}

type Tx = Prisma.TransactionClient;

const summarySelect = {
  id: true,
  number: true,
  source: true,
  delivery: true,
  cancelledByCustomer: true,
  status: true,
  bookerId: true,
  creditedBookerId: true,
  customerId: true,
  newCustomerName: true,
  newCustomerPhone: true,
  newCustomerAddress: true,
  newCustomerAreaId: true,
  subtotal: true,
  itemDiscount: true,
  discount: true,
  total: true,
  cashReceived: true,
  notes: true,
  bookedAt: true,
  receivedAt: true,
  expiresAt: true,
  closedAt: true,
  updatedAt: true,
  rejectReason: true,
  invoiceId: true,
  bookerEditedAt: true,
  booker: { select: { name: true } },
  creditedBooker: { select: { name: true } },
  closedBy: { select: { name: true } },
  customer: { select: { name: true, active: true } },
  newCustomerArea: { select: { name: true } },
  invoice: { select: { invoiceNumber: true, status: true } },
  steps: { orderBy: { step: 'asc' }, select: { step: true, at: true, by: { select: { name: true } } } },
  _count: { select: { items: true } },
} satisfies Prisma.OrderBookingSelect;

const detailSelect = {
  ...summarySelect,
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
      discountType: true,
      discountValue: true,
      discount: true,
      lineTotal: true,
      // Today's product, for what the office must be warned about.
      product: {
        select: {
          active: true,
          imagePath: true,
          currentStock: true,
          sellingPrice: true,
          baseUnitId: true,
          units: { select: { unitId: true, sellingPrice: true, active: true } },
        },
      },
    },
  },
} satisfies Prisma.OrderBookingSelect;

type SummaryRow = Prisma.OrderBookingGetPayload<{ select: typeof summarySelect }>;
type DetailRow = Prisma.OrderBookingGetPayload<{ select: typeof detailSelect }>;

export interface BookingSummary {
  id: string;
  number: string;
  state: BookingState;
  source: BookingSource;
  /** Nobody took an online order. */
  bookerId: string | null;
  bookerName: string | null;
  creditedBookerId: string | null;
  creditedBookerName: string | null;
  /** Null while the customer is one the booker asked to have opened. */
  customerId: string | null;
  customerName: string;
  customerActive: boolean;
  newCustomer: {
    name: string;
    phone: string | null;
    address: string | null;
    areaId: string | null;
    areaName: string | null;
  } | null;
  /** What the customer typed in the online shop, kept beside the customer it is matched to. Null for a booker's order. */
  online: {
    name: string;
    phone: string | null;
    address: string | null;
    delivery: DeliveryMethod;
    cancelledByCustomer: boolean;
  } | null;
  subtotal: string;
  itemDiscount: string;
  discount: string;
  total: string;
  /** Cash the booker took at the shop: a note for the office, not a payment yet. */
  cashReceived: string;
  notes: string | null;
  bookedAt: Date;
  receivedAt: Date;
  expiresAt: Date;
  closedAt: Date | null;
  updatedAt: Date;
  closedByName: string | null;
  rejectReason: string | null;
  invoiceId: string | null;
  invoiceNumber: string | null;
  invoiceStatus: InvoiceStatus | null;
  /** How far a confirmed online order has got; null while it is only confirmed. */
  step: OrderStep | null;
  /** When the booker last changed the order; null once the office has saved it since. */
  bookerEditedAt: Date | null;
  itemCount: number;
}

export interface BookingLineView {
  productId: string;
  productName: string;
  unitId: string;
  unitName: string;
  conversion: string;
  quantity: string;
  unitPrice: string;
  discountType: LineDiscountType;
  discountValue: string;
  discount: string;
  lineTotal: string;
  /** Today's list price for this unit. */
  listPrice: string;
  /** Today's stock, in base units. */
  inStock: string;
  productActive: boolean;
  unitActive: boolean;
  imagePath: string | null;
}

export interface BookingView extends BookingSummary {
  /** Whether the booker to be credited can still be credited. True when none is. */
  creditedBookerCanBook: boolean;
  /** Every step it has reached, in order. */
  steps: { step: OrderStep; at: Date; byName: string | null }[];
  items: BookingLineView[];
}

function toSummary(row: SummaryRow): BookingSummary {
  return {
    id: row.id,
    number: row.number,
    state: bookingState(row),
    source: row.source,
    bookerId: row.bookerId,
    bookerName: row.booker?.name ?? null,
    creditedBookerId: row.creditedBookerId,
    creditedBookerName: row.creditedBooker?.name ?? null,
    customerId: row.customerId,
    customerName: row.customer?.name ?? row.newCustomerName ?? '',
    customerActive: row.customer?.active ?? true,
    newCustomer:
      row.customerId === null && row.newCustomerName !== null
        ? {
            name: row.newCustomerName,
            phone: row.newCustomerPhone,
            address: row.newCustomerAddress,
            areaId: row.newCustomerAreaId,
            areaName: row.newCustomerArea?.name ?? null,
          }
        : null,
    online:
      row.source === BookingSource.ONLINE
        ? {
            name: row.newCustomerName ?? '',
            phone: row.newCustomerPhone,
            address: row.newCustomerAddress,
            delivery: row.delivery ?? 'DELIVER',
            cancelledByCustomer: row.cancelledByCustomer,
          }
        : null,
    subtotal: decimalToString(row.subtotal),
    itemDiscount: decimalToString(row.itemDiscount),
    discount: decimalToString(row.discount),
    total: decimalToString(row.total),
    cashReceived: decimalToString(row.cashReceived),
    notes: row.notes,
    bookedAt: row.bookedAt,
    receivedAt: row.receivedAt,
    expiresAt: row.expiresAt,
    closedAt: row.closedAt,
    updatedAt: row.updatedAt,
    closedByName: row.closedBy?.name ?? null,
    rejectReason: row.rejectReason,
    invoiceId: row.invoiceId,
    invoiceNumber: row.invoice?.invoiceNumber ?? null,
    invoiceStatus: row.invoice?.status ?? null,
    step: row.steps.at(-1)?.step ?? null,
    bookerEditedAt: row.bookerEditedAt,
    itemCount: row._count.items,
  };
}

function toLineView(item: DetailRow['items'][number]): BookingLineView {
  const { product } = item;
  const isBase = item.unitId === product.baseUnitId;
  const unit = isBase ? undefined : product.units.find((candidate) => candidate.unitId === item.unitId);
  return {
    productId: item.productId,
    productName: item.productName,
    unitId: item.unitId,
    unitName: item.unitName,
    conversion: decimalToString(item.conversion),
    quantity: decimalToString(item.quantity),
    unitPrice: decimalToString(item.unitPrice),
    discountType: item.discountType,
    discountValue: decimalToString(item.discountValue),
    discount: decimalToString(item.discount),
    lineTotal: decimalToString(item.lineTotal),
    listPrice: decimalToString(unit?.sellingPrice ?? product.sellingPrice),
    inStock: decimalToString(product.currentStock),
    productActive: product.active,
    unitActive: isBase || (unit?.active ?? false),
    imagePath: offerPicture(product.imagePath),
  };
}

async function canBeCredited(bookerId: string | null, client: Tx | typeof prisma = prisma): Promise<boolean> {
  if (bookerId === null) return true;
  return (await client.user.count({ where: { id: bookerId, ...ORDER_BOOKER } })) > 0;
}

async function toView(row: DetailRow): Promise<BookingView> {
  return {
    ...toSummary(row),
    creditedBookerCanBook: await canBeCredited(row.creditedBookerId),
    steps: row.steps.map(({ step, at, by }) => ({ step, at, byName: by?.name ?? null })),
    items: row.items.map(toLineView),
  };
}

const reviews = (actor: Actor): boolean => actor.permissions.includes(PERMISSIONS.BOOKINGS_REVIEW);

export async function getBooking(id: string, actor: Actor): Promise<BookingView> {
  const row = await prisma.orderBooking.findUnique({ where: { id }, select: detailSelect });
  // "Not found" for somebody else's order too: the two must look the same, or
  // the endpoint tells one booker what another is selling.
  if (!row || (!reviews(actor) && row.bookerId !== actor.id)) throw notFound('That order was not found.');
  return toView(row);
}

/** Locks one booking for the rest of the transaction, so two decisions about it queue. */
export async function lockBooking(tx: Tx, id: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "OrderBooking" WHERE id = ${id}::uuid FOR UPDATE`;
}

/** Who is asking: the office reads a refusal differently from the booker whose order it is. */
export type Viewer = 'office' | 'booker';

const ADDED_TO_A_SALE = 'This order has already been added to a sale';
const CONTACT_ADMIN = 'If there is any issue, contact the admin.';

/** Refuses any change to a booking that is no longer waiting. */
export function assertWaiting(booking: { source: BookingSource; status: BookingStatus; expiresAt: Date }, viewer: Viewer = 'office'): void {
  const state = bookingState(booking);
  if (state === 'PENDING') return;
  if (viewer === 'booker') {
    if (state === 'APPROVED') throw conflict(`${ADDED_TO_A_SALE}, so it can no longer be changed. ${CONTACT_ADMIN}`);
    if (state === 'EXPIRED') {
      throw conflict('This order has expired, so it can no longer be changed. Take the order again if the customer still wants it.');
    }
    throw conflict('This order was rejected by the office, so it can no longer be changed.');
  }
  if (state === 'EXPIRED') {
    throw conflict(
      booking.source === BookingSource.ONLINE
        ? 'This order has expired. Ask the customer to order again.'
        : 'This order has expired. Ask the order booker to send it again.',
    );
  }
  throw conflict(`This order was already ${state === 'APPROVED' ? 'approved' : 'rejected'}.`);
}

/**
 * Refuses to write over, or approve, a version of the order the sender has not seen.
 *
 * The last save was the booker's while `bookerEditedAt` is set (the office clears
 * it when it saves), so the refusal can say who changed the order.
 */
export function assertUnchanged(
  booking: { updatedAt: Date; bookerEditedAt: Date | null },
  expected: string | undefined,
  viewer: Viewer = 'office',
): void {
  if (expected === undefined || booking.updatedAt.getTime() === Date.parse(expected)) return;
  const bookerChangedIt = booking.bookerEditedAt !== null;
  if (viewer === 'booker') {
    throw conflict(
      bookerChangedIt
        ? 'This order was changed from another screen. Open it again to see the latest, then make your change.'
        : 'The office changed this order after you opened it. Open it again to see the latest, then make your change.',
    );
  }
  throw conflict(
    bookerChangedIt
      ? 'The order booker edited this order after you opened it. Reload the order to see the changes, then check it again.'
      : 'Someone else changed this order. Load their changes and check it again.',
  );
}

/** Cash taken at the shop cannot be more than the order comes to. */
function assertCashWithinTotal(cash: Prisma.Decimal.Value, total: Prisma.Decimal.Value): void {
  if (new Prisma.Decimal(cash).greaterThan(new Prisma.Decimal(total))) {
    const message = 'Cash received cannot be more than the order total.';
    throw unprocessable(message, { fieldErrors: { cashReceived: [message] } });
  }
}

interface ResolvedLine {
  productName: string;
  unitId: string;
  unitName: string;
  conversion: Prisma.Decimal;
}

/**
 * The product and unit behind each booked line.
 *
 * Looser than the invoice's own check on purpose: a product or unit retired
 * since the booker's device last saw it is accepted and flagged to the office,
 * because refusing would lose an order the booker took in good faith. Approval
 * runs the invoice rules, which refuse it there.
 */
async function resolveBookingLines(
  tx: Tx,
  items: { productId: string; unitId?: string }[],
): Promise<ResolvedLine[]> {
  const products = await tx.product.findMany({
    where: { id: { in: items.map((item) => item.productId) } },
    select: {
      id: true,
      name: true,
      baseUnitId: true,
      baseUnit: { select: { name: true } },
      units: { select: { unitId: true, conversion: true, unit: { select: { name: true } } } },
    },
  });
  const byId = new Map(products.map((product) => [product.id, product]));

  return items.map((item, index) => {
    const product = byId.get(item.productId);
    if (!product) {
      throw unprocessable(`Line ${index + 1}: that product was not found.`, {
        fieldErrors: { [`items.${index}.productId`]: ['Choose a product from the list.'] },
      });
    }
    if (!item.unitId || item.unitId === product.baseUnitId) {
      return {
        productName: product.name,
        unitId: product.baseUnitId,
        unitName: product.baseUnit.name,
        conversion: new Prisma.Decimal(1),
      };
    }
    const unit = product.units.find((candidate) => candidate.unitId === item.unitId);
    if (!unit) {
      throw unprocessable(`Line ${index + 1}: ${product.name} is not sold in that unit.`, {
        fieldErrors: { [`items.${index}.unitId`]: ['Choose one of the product’s units.'] },
      });
    }
    return { productName: product.name, unitId: unit.unitId, unitName: unit.unit.name, conversion: unit.conversion };
  });
}

/** The lines and money of a booking, worked out here and never taken from the device. */
export async function priceBooking(tx: Tx, items: CreateBookingInput['items'], discount: string) {
  const resolved = await resolveBookingLines(tx, items);
  const totals = calculateInvoiceTotals(items, discount, '0');
  return {
    money: {
      subtotal: totals.subtotal,
      itemDiscount: totals.itemDiscount,
      discount: totals.discount,
      total: totals.total,
    },
    rows: items.map((item, position) => {
      const line = totals.lines[position]!;
      const sold = resolved[position]!;
      return {
        position,
        productId: item.productId,
        ...sold,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        discountType: line.discountType,
        discountValue: line.discountValue,
        discount: line.discount,
        lineTotal: line.lineTotal,
      };
    }),
  };
}

async function assertCustomerExists(tx: Tx, customerId: string): Promise<{ areaId: string | null }> {
  const customer = await tx.customer.findUnique({ where: { id: customerId }, select: { areaId: true } });
  if (!customer) throw notFound('That customer was not found.');
  return customer;
}

/**
 * A booker on a route books only for that route, for an existing customer and a
 * new one alike. `scope` is the routes they are confined to, or null for none.
 */
async function assertBookableCustomer(
  tx: Tx,
  input: Pick<CreateBookingInput, 'customerId' | 'newCustomer'>,
  scope: string[] | null,
): Promise<void> {
  const areaId = input.customerId
    ? (await assertCustomerExists(tx, input.customerId)).areaId
    : (input.newCustomer?.areaId ?? null);

  if (scope && (areaId === null || !scope.includes(areaId))) {
    const field = input.customerId ? 'customerId' : 'newCustomer.areaId';
    const message = input.customerId
      ? 'That customer is not on your route. Choose a customer from your own routes.'
      : 'Choose one of your own area routes for the new customer.';
    throw unprocessable(message, { fieldErrors: { [field]: [message] } });
  }

  if (!input.customerId && areaId !== null) {
    const area = await tx.recoveryArea.findUnique({ where: { id: areaId }, select: { id: true } });
    if (!area) throw unprocessable('That area no longer exists. Choose another area.');
  }
}

/** The next order number. Counted in the same transaction, so two orders never share one. */
export async function takeBookingNumber(tx: Tx): Promise<string> {
  const business = await tx.business.findFirst({ select: { id: true }, orderBy: { createdAt: 'asc' } });
  if (!business) throw conflict('Business settings have not been initialised. Complete first-run setup.');
  const { nextBookingNumber } = await tx.business.update({
    where: { id: business.id },
    data: { nextBookingNumber: { increment: 1 } },
    select: { nextBookingNumber: true },
  });
  return `BK-${String(nextBookingNumber - 1).padStart(6, '0')}`;
}

export interface CreateBookingResult {
  booking: BookingView;
  replayed: boolean;
}

async function findReplay(clientRequestId: string, actor: Actor): Promise<CreateBookingResult | null> {
  const existing = await prisma.orderBooking.findUnique({
    where: { clientRequestId },
    select: { id: true, bookerId: true },
  });
  if (!existing) return null;
  if (existing.bookerId !== actor.id) throw conflict('That order was already sent from another account.');
  return { booking: await getBooking(existing.id, actor), replayed: true };
}

export async function createBooking(input: CreateBookingInput, actor: Actor): Promise<CreateBookingResult> {
  const replay = await findReplay(input.clientRequestId, actor);
  if (replay) return replay;

  try {
    const id = await prisma.$transaction(async (tx) => {
      await assertBookableCustomer(tx, input, await routeScopeFor(actor));
      const priced = await priceBooking(tx, input.items, input.discount);
      assertCashWithinTotal(input.cashReceived, priced.money.total);

      const number = await takeBookingNumber(tx);
      const now = new Date();
      const booking = await tx.orderBooking.create({
        data: {
          number,
          clientRequestId: input.clientRequestId,
          bookerId: actor.id,
          creditedBookerId: actor.id,
          customerId: input.customerId ?? null,
          newCustomerName: input.newCustomer?.name ?? null,
          newCustomerPhone: input.newCustomer?.phone ?? null,
          newCustomerAddress: input.newCustomer?.address ?? null,
          newCustomerAreaId: input.newCustomer?.areaId ?? null,
          notes: input.notes ?? null,
          cashReceived: input.cashReceived,
          // A device clock can be wrong; an order was not taken in the future.
          bookedAt: input.bookedAt && input.bookedAt < now ? input.bookedAt : now,
          receivedAt: now,
          expiresAt: new Date(now.getTime() + BOOKING_LIFE_MS),
          ...priced.money,
          items: { create: priced.rows },
        },
        select: { id: true, number: true },
      });

      logger.info({ bookingId: booking.id, number: booking.number, by: actor.id }, 'Order booked');
      return booking.id;
    });

    return { booking: await getBooking(id, actor), replayed: false };
  } catch (error) {
    // The same order arriving twice at once: the unique index refuses the
    // second, which then answers with the first.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const existing = await findReplay(input.clientRequestId, actor);
      if (existing) return existing;
    }
    throw error;
  }
}

/** Deletes closed and expired bookings older than the keeping time. Invoices are not touched. */
export async function purgeOldBookings(now: Date = new Date()): Promise<number> {
  const old = (source: BookingSource, keep: number): Prisma.OrderBookingWhereInput[] => {
    const before = new Date(now.getTime() - keep);
    return [
      { source, status: { not: BookingStatus.PENDING }, closedAt: { lt: before } },
      { source, status: BookingStatus.PENDING, expiresAt: { lt: before } },
    ];
  };
  const { count } = await prisma.orderBooking.deleteMany({
    where: { OR: [...old(BookingSource.BOOKER, CLOSED_BOOKING_KEEP_MS), ...old(BookingSource.ONLINE, ONLINE_ORDER_KEEP_MS)] },
  });
  return count;
}

const waitingWhere = (now: Date = new Date()) => ({ status: BookingStatus.PENDING, expiresAt: { gt: now } });

export async function listBookings(
  query: ListBookingsQuery,
  actor: Actor,
): Promise<{ rows: BookingSummary[]; meta: PaginationMeta }> {
  // Also done hourly where the server stays running; a serverless host has no
  // jobs, so the list tidies up as it is read.
  await purgeOldBookings();

  const day = query.date ? await shopDay(query.date) : null;
  const where: Prisma.OrderBookingWhereInput = {
    ...whoseWhere(actor, query.whose),
    ...(query.status === 'waiting' ? waitingWhere() : {}),
    ...(query.source === 'all' ? {} : { source: query.source === 'online' ? BookingSource.ONLINE : BookingSource.BOOKER }),
    ...(day ? { bookedAt: { gte: day.start, lt: day.end } } : {}),
  };

  const [rows, total] = await prisma.$transaction([
    prisma.orderBooking.findMany({
      where,
      select: summarySelect,
      // What is waiting is read oldest first, the one closest to expiring on top.
      orderBy: { receivedAt: query.status === 'waiting' ? 'asc' : 'desc' },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.orderBooking.count({ where }),
  ]);

  return { rows: rows.map(toSummary), meta: paginationMeta(total, query.page, query.pageSize) };
}

/**
 * A booker never sees anybody else's orders, whatever the request asks for; the
 * office sees everyone's unless it asks for its own.
 */
function whoseWhere(actor: Actor, whose: 'mine' | 'everyone'): Prisma.OrderBookingWhereInput {
  return reviews(actor) && whose === 'everyone' ? {} : { bookerId: actor.id };
}

/**
 * A day of the shop's calendar as the instants that bound it. "The 14th" starts
 * hours before UTC midnight in Karachi, so a day taken from the server's own
 * clock would put a late order on the wrong one.
 */
async function shopDay(date: string | undefined): Promise<{ date: string; start: Date; end: Date }> {
  const business = await prisma.business.findFirst({ select: { timezone: true }, orderBy: { createdAt: 'asc' } });
  const timeZone = business?.timezone ?? 'Asia/Karachi';
  const key = date ?? localDateKey(new Date(), timeZone);
  const { start, end } = localDateBounds(key, key, timeZone);
  if (!start || !end) throw unprocessable('Choose a real date.', { fieldErrors: { date: ['Choose a real date.'] } });
  return { date: key, start, end };
}

export interface BookingDaySummary {
  /** The shop's day this is for, as `YYYY-MM-DD`. */
  date: string;
  /** Orders that count: still waiting, or already a sale. */
  orders: number;
  waiting: number;
  confirmed: number;
  /** Turned down by the office or run out. Not in any figure here. */
  notCounted: number;
  /** What the counted orders come to. */
  total: string;
  /** What the booker took on them. */
  cashReceived: string;
  /** What is left to pay on them, never below nothing on any one. */
  leftToPay: string;
  /**
   * What was sold, counted in each kind of unit, largest first. Cartons and pieces
   * are different things to count, so they are never added into one number: a
   * booker who sold 3 cartons and 5 pieces sold "3 carton" and "5 pcs".
   */
  units: { unitName: string; quantity: string }[];
  customers: { name: string; orders: number; total: string; cashReceived: string }[];
  products: { productName: string; unitName: string; quantity: string; amount: string }[];
}

/**
 * A day of orders, added up for the booker who took them.
 *
 * An order the office turned down, or one that ran out before anybody dealt with
 * it, was never a sale, so it is left out of every figure and only counted aside:
 * cash and units reported for orders that fell through would not be the day the
 * booker had.
 */
export async function bookingDaySummary(query: BookingSummaryQuery, actor: Actor): Promise<BookingDaySummary> {
  const day = await shopDay(query.date);
  const rows = await prisma.orderBooking.findMany({
    where: { ...whoseWhere(actor, query.whose), bookedAt: { gte: day.start, lt: day.end } },
    select: {
      status: true,
      expiresAt: true,
      total: true,
      cashReceived: true,
      customerId: true,
      newCustomerName: true,
      customer: { select: { name: true } },
      items: { select: { productId: true, productName: true, unitId: true, unitName: true, quantity: true, lineTotal: true } },
    },
  });

  const zero = new Prisma.Decimal(0);
  let waiting = 0;
  let confirmed = 0;
  let notCounted = 0;
  let total = zero;
  let cashReceived = zero;
  let leftToPay = zero;
  // By the unit's name, as it was when the order was taken: two products sold by the carton are cartons.
  const units = new Map<string, Prisma.Decimal>();
  const customers = new Map<string, { name: string; orders: number; total: Prisma.Decimal; cashReceived: Prisma.Decimal }>();
  const products = new Map<string, { productName: string; unitName: string; quantity: Prisma.Decimal; amount: Prisma.Decimal }>();

  for (const row of rows) {
    const state = bookingState(row);
    if (state !== 'PENDING' && state !== 'APPROVED') {
      notCounted += 1;
      continue;
    }
    if (state === 'APPROVED') confirmed += 1;
    else waiting += 1;

    total = total.plus(row.total);
    cashReceived = cashReceived.plus(row.cashReceived);
    leftToPay = leftToPay.plus(Prisma.Decimal.max(row.total.minus(row.cashReceived), zero));

    // A shop not yet registered is told apart by its name, so one booked twice is one line.
    const name = row.customer?.name ?? row.newCustomerName ?? '';
    const customerKey = row.customerId ?? `new:${name.toLowerCase()}`;
    const customer = customers.get(customerKey) ?? { name, orders: 0, total: zero, cashReceived: zero };
    customers.set(customerKey, {
      name,
      orders: customer.orders + 1,
      total: customer.total.plus(row.total),
      cashReceived: customer.cashReceived.plus(row.cashReceived),
    });

    for (const item of row.items) {
      units.set(item.unitName, (units.get(item.unitName) ?? zero).plus(item.quantity));
      const key = `${item.productId}:${item.unitId}`;
      const product = products.get(key) ?? {
        productName: item.productName,
        unitName: item.unitName,
        quantity: zero,
        amount: zero,
      };
      products.set(key, {
        ...product,
        quantity: product.quantity.plus(item.quantity),
        amount: product.amount.plus(item.lineTotal),
      });
    }
  }

  return {
    date: day.date,
    orders: waiting + confirmed,
    waiting,
    confirmed,
    notCounted,
    total: decimalToString(total),
    cashReceived: decimalToString(cashReceived),
    leftToPay: decimalToString(leftToPay),
    units: [...units.entries()]
      .sort(([nameA, quantityA], [nameB, quantityB]) => quantityB.comparedTo(quantityA) || nameA.localeCompare(nameB))
      .map(([unitName, quantity]) => ({ unitName, quantity: decimalToString(quantity) })),
    customers: [...customers.values()]
      .sort((a, b) => b.total.comparedTo(a.total) || a.name.localeCompare(b.name))
      .map((row) => ({
        name: row.name,
        orders: row.orders,
        total: decimalToString(row.total),
        cashReceived: decimalToString(row.cashReceived),
      })),
    products: [...products.values()]
      .sort((a, b) => a.productName.localeCompare(b.productName) || a.unitName.localeCompare(b.unitName))
      .map((row) => ({
        productName: row.productName,
        unitName: row.unitName,
        quantity: decimalToString(row.quantity),
        amount: decimalToString(row.amount),
      })),
  };
}

export function countWaitingBookings(): Promise<number> {
  return prisma.orderBooking.count({ where: waitingWhere() });
}

interface Contents {
  discount: Prisma.Decimal;
  items: { productId: string; unitId: string; quantity: Prisma.Decimal; unitPrice: Prisma.Decimal; discountValue: Prisma.Decimal; discountType: LineDiscountType }[];
}

function sameContents(a: Contents, b: Contents): boolean {
  const written = ({ discount, items }: Contents) =>
    JSON.stringify([
      discount.toFixed(),
      ...items
        .map((item) => [item.productId, item.unitId, item.quantity.toFixed(), item.unitPrice.toFixed(), item.discountType, item.discountValue.toFixed()].join())
        .sort(),
    ]);
  return written(a) === written(b);
}

/**
 * Changing a waiting order: the office any, a booker their own.
 *
 * The office wins a clash. An order the office has made a sale of, or let expire,
 * is closed to the booker; one the booker changed while the office was looking
 * at it is refused to the office, who is told to read it again. Either way the
 * lock below decides who was first, and nothing is half written.
 */
export async function updateBooking(id: string, input: UpdateBookingInput, actor: Actor): Promise<BookingView> {
  const office = reviews(actor);
  // Who is credited with the sale is for the office to say.
  if (!office && input.bookerId !== undefined) {
    throw forbidden('Only the office can change who is credited with the sale.');
  }
  const viewer: Viewer = office ? 'office' : 'booker';

  await prisma.$transaction(async (tx) => {
    await lockBooking(tx, id);
    const booking = await tx.orderBooking.findUnique({
      where: { id },
      select: {
        source: true,
        bookerId: true,
        status: true,
        expiresAt: true,
        updatedAt: true,
        bookerEditedAt: true,
        discount: true,
        total: true,
        cashReceived: true,
        items: {
          orderBy: { position: 'asc' },
          select: {
            productId: true,
            unitId: true,
            quantity: true,
            unitPrice: true,
            discountType: true,
            discountValue: true,
          },
        },
      },
    });
    // "Not found" for somebody else's order too, as when reading one.
    if (!booking || (!office && booking.bookerId !== actor.id)) throw notFound('That order was not found.');
    assertWaiting(booking, viewer);
    assertUnchanged(booking, input.expectedUpdatedAt, viewer);

    if (input.customerId || input.newCustomer) {
      await assertBookableCustomer(tx, input, office ? null : await routeScopeFor(actor));
    }
    if (input.bookerId && !(await canBeCredited(input.bookerId, tx))) {
      throw unprocessable('That user cannot be credited as the order booker.', {
        fieldErrors: { bookerId: ['Choose an active user whose role can book orders.'] },
      });
    }

    let repriced: Awaited<ReturnType<typeof priceBooking>> | undefined;
    if (input.items !== undefined || input.discount !== undefined) {
      const items =
        input.items ??
        booking.items.map((item) => ({
          productId: item.productId,
          unitId: item.unitId,
          quantity: item.quantity.toString(),
          unitPrice: item.unitPrice.toString(),
          discountType: item.discountType,
          discountValue: item.discountValue.toString(),
        }));
      repriced = await priceBooking(tx, items, input.discount ?? booking.discount.toString());
    }

    // The office may take an order below the cash the booker took; a booker may not say so.
    if (!office && (input.cashReceived !== undefined || repriced)) {
      assertCashWithinTotal(input.cashReceived ?? booking.cashReceived, repriced?.money.total ?? booking.total);
    }

    // The customer sees an online order as it is now, so they are told when it is no longer what they sent.
    const contentsChanged =
      booking.source === BookingSource.ONLINE &&
      repriced !== undefined &&
      !sameContents(booking, { discount: repriced.money.discount, items: repriced.rows });

    await tx.orderBooking.update({
      where: { id },
      data: {
        ...(contentsChanged ? { shopEditedAt: new Date() } : {}),
        ...(input.customerId === undefined ? {} : { customerId: input.customerId }),
        ...(input.newCustomer === undefined
          ? {}
          : {
              customerId: null,
              newCustomerName: input.newCustomer.name,
              newCustomerPhone: input.newCustomer.phone ?? null,
              newCustomerAddress: input.newCustomer.address ?? null,
              newCustomerAreaId: input.newCustomer.areaId ?? null,
            }),
        ...(input.bookerId === undefined ? {} : { creditedBookerId: input.bookerId }),
        ...(input.notes === undefined ? {} : { notes: input.notes }),
        ...(input.cashReceived === undefined ? {} : { cashReceived: input.cashReceived }),
        ...(repriced ? { ...repriced.money, items: { deleteMany: {}, create: repriced.rows } } : {}),
        // The booker's own change is marked for the office; the office saving it clears the mark.
        bookerEditedAt: booking.bookerId === actor.id ? new Date() : null,
      },
    });
    logger.info({ bookingId: id, by: actor.id }, 'Order booking changed');
  });

  return getBooking(id, actor);
}

/**
 * Removing an order: a booker their own, the office anybody's. Waiting, rejected
 * or expired, it never became a sale and may go. Once it is a sale or a draft, it stays.
 */
export async function deleteBooking(id: string, actor: Actor): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await lockBooking(tx, id);
    const booking = await tx.orderBooking.findUnique({
      where: { id },
      select: { source: true, bookerId: true, status: true },
    });
    if (!booking || (booking.bookerId !== actor.id && !reviews(actor))) throw notFound('That order was not found.');
    if (booking.source === BookingSource.ONLINE) throw conflict('Reject this order instead, so the customer can see it.');
    if (booking.status === BookingStatus.APPROVED) {
      throw conflict(
        reviews(actor)
          ? 'This order is already a sale, so it cannot be deleted.'
          : `${ADDED_TO_A_SALE}, so it cannot be deleted. ${CONTACT_ADMIN}`,
      );
    }
    await tx.orderBooking.delete({ where: { id } });
    logger.info({ bookingId: id, by: actor.id }, 'Order booking deleted');
  });
}

export async function rejectBooking(id: string, reason: string, actor: Actor): Promise<BookingView> {
  await prisma.$transaction(async (tx) => {
    await lockBooking(tx, id);
    const booking = await tx.orderBooking.findUnique({ where: { id }, select: { source: true, status: true, expiresAt: true } });
    if (!booking) throw notFound('That order was not found.');
    assertWaiting(booking);
    await tx.orderBooking.update({
      where: { id },
      data: { status: BookingStatus.REJECTED, rejectReason: reason, closedAt: new Date(), closedById: actor.id },
    });
    logger.info({ bookingId: id, by: actor.id }, 'Order booking rejected');
  });

  return getBooking(id, actor);
}
