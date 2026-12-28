import { BookingStatus, InvoiceStatus, PaymentPartyType, Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { forbidden, notFound } from '../../utils/app-error.js';
import { localDateBounds, localDateKey } from '../../utils/date-range.js';
import { decimalToString } from '../../utils/numeric.js';
import { bookingState } from '../bookings/booking.lifecycle.js';
import { getBusinessTimezone } from '../business/business.service.js';
import { PERMISSIONS } from '../roles/permissions.js';
import type { Permission } from '../roles/permissions.js';
import { offerPicture } from '../storage/r2-usage.js';

/**
 * One person's work over a span of days.
 *
 * Everybody sees their own. Somebody else's opens only for a person who manages
 * users, and then shows only the kinds of record their own permissions already
 * let them see: a profile is another way in to the same records, never a wider one.
 * A kind that may not be seen is `null`, which is not the same as none.
 */

export interface WorkTotal {
  count: number;
  total: string;
}

export interface WorkEntry {
  id: string;
  kind: 'sale' | 'payment' | 'order' | 'visit' | 'expense';
  at: Date;
  title: string;
  detail: string | null;
  amount: string | null;
}

export interface Profile {
  person: {
    id: string;
    name: string;
    roleName: string;
    phone: string | null;
    email: string | null;
    joiningDate: Date;
    lastLoginAt: Date | null;
    picturePath: string | null;
  };
  /** The shop's days covered, both included, as `YYYY-MM-DD`. */
  from: string;
  to: string;
  sales: WorkTotal | null;
  received: WorkTotal | null;
  orders: WorkTotal | null;
  visits: number | null;
  expenses: WorkTotal | null;
  /** Newest first, across every kind the viewer may see. */
  recent: WorkEntry[];
  /** Whether the viewer may see this person's day on the map. */
  map: boolean;
}

const RECENT = 15;
const ZERO = new Prisma.Decimal(0);

const totalOf = (count: number, sum: Prisma.Decimal | null): WorkTotal => ({ count, total: decimalToString(sum ?? ZERO) });

export async function profile(
  viewer: { id: string; permissions: readonly string[] },
  userId: string,
  asked: { from?: string | undefined; to?: string | undefined },
): Promise<Profile> {
  const own = viewer.id === userId;
  const holds = (...permissions: Permission[]) => permissions.some((permission) => viewer.permissions.includes(permission));
  if (!own && !holds(PERMISSIONS.USERS_MANAGE)) throw forbidden('Only your own profile is open to you.');
  const may = (...permissions: Permission[]) => own || holds(...permissions);

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      phone: true,
      email: true,
      joiningDate: true,
      lastLoginAt: true,
      imagePath: true,
      role: { select: { name: true, permissions: { select: { permission: true } } } },
    },
  });
  if (!user) throw notFound('That person was not found.');

  const timeZone = await getBusinessTimezone();
  const now = new Date();
  const to = asked.to ?? localDateKey(now, timeZone);
  const from = asked.from ?? to;
  const { start, end } = localDateBounds(from, to, timeZone);
  const range = { ...(start ? { gte: start } : {}), ...(end ? { lt: end } : {}) };

  const sales = may(PERMISSIONS.INVOICES_VIEW)
    ? ({ status: InvoiceStatus.POSTED, date: range, OR: [{ createdById: userId }, { orderBookerId: userId }] } satisfies Prisma.InvoiceWhereInput)
    : null;
  // Money counts for whoever collected it; with nobody named, for whoever recorded it.
  const received = may(PERMISSIONS.PAYMENTS_VIEW)
    ? ({
        partyType: PaymentPartyType.CUSTOMER,
        date: range,
        OR: [{ receivedById: userId }, { receivedById: null, createdById: userId }],
      } satisfies Prisma.PaymentWhereInput)
    : null;
  const orders = may(PERMISSIONS.BOOKINGS_REVIEW)
    ? ({ bookerId: userId, bookedAt: range } satisfies Prisma.OrderBookingWhereInput)
    : null;
  const visits = may(PERMISSIONS.STAFF_LOCATE) ? ({ userId, checkInAt: range } satisfies Prisma.CustomerVisitWhereInput) : null;
  const expenses = may(PERMISSIONS.EXPENSES_VIEW, PERMISSIONS.EXPENSES_MANAGE)
    ? ({ createdById: userId, date: range } satisfies Prisma.ExpenseWhereInput)
    : null;

  const [saleSum, saleRows, moneySum, moneyRows, orderRows, visitCount, visitRows, expenseSum, expenseRows] = await Promise.all([
    sales ? prisma.invoice.aggregate({ where: sales, _count: true, _sum: { total: true } }) : null,
    sales
      ? prisma.invoice.findMany({
          where: sales,
          orderBy: { date: 'desc' },
          take: RECENT,
          select: { id: true, invoiceNumber: true, date: true, total: true, customer: { select: { name: true } } },
        })
      : [],
    received ? prisma.payment.aggregate({ where: received, _count: true, _sum: { amount: true } }) : null,
    received
      ? prisma.payment.findMany({
          where: received,
          orderBy: { date: 'desc' },
          take: RECENT,
          select: { id: true, date: true, amount: true, paymentMethod: true, customer: { select: { name: true } } },
        })
      : [],
    // All of them: whether a waiting order has lapsed is decided here, not in the query.
    orders
      ? prisma.orderBooking.findMany({
          where: { ...orders, status: { in: [BookingStatus.PENDING, BookingStatus.APPROVED] } },
          orderBy: { bookedAt: 'desc' },
          select: {
            id: true,
            number: true,
            bookedAt: true,
            total: true,
            status: true,
            expiresAt: true,
            newCustomerName: true,
            customer: { select: { name: true } },
          },
        })
      : [],
    visits ? prisma.customerVisit.count({ where: visits }) : null,
    visits
      ? prisma.customerVisit.findMany({
          where: visits,
          orderBy: { checkInAt: 'desc' },
          take: RECENT,
          select: { id: true, checkInAt: true, customer: { select: { name: true } } },
        })
      : [],
    expenses ? prisma.expense.aggregate({ where: expenses, _count: true, _sum: { amount: true } }) : null,
    expenses
      ? prisma.expense.findMany({
          where: expenses,
          orderBy: { date: 'desc' },
          take: RECENT,
          select: { id: true, date: true, amount: true, notes: true, category: { select: { name: true } } },
        })
      : [],
  ]);

  const counted = orderRows.filter((order) => {
    const state = bookingState(order, now);
    return state === 'PENDING' || state === 'APPROVED';
  });

  const recent: WorkEntry[] = [
    ...saleRows.map((row) => ({
      id: row.id,
      kind: 'sale' as const,
      at: row.date,
      title: row.invoiceNumber,
      detail: row.customer.name,
      amount: decimalToString(row.total),
    })),
    ...moneyRows.map((row) => ({
      id: row.id,
      kind: 'payment' as const,
      at: row.date,
      title: `Money received (${row.paymentMethod})`,
      detail: row.customer?.name ?? null,
      amount: decimalToString(row.amount),
    })),
    ...counted.slice(0, RECENT).map((row) => ({
      id: row.id,
      kind: 'order' as const,
      at: row.bookedAt,
      title: row.number,
      detail: row.customer?.name ?? row.newCustomerName,
      amount: decimalToString(row.total),
    })),
    ...visitRows.map((row) => ({
      id: row.id,
      kind: 'visit' as const,
      at: row.checkInAt,
      title: 'Shop visit',
      detail: row.customer.name,
      amount: null,
    })),
    ...expenseRows.map((row) => ({
      id: row.id,
      kind: 'expense' as const,
      at: row.date,
      title: row.category.name,
      detail: row.notes,
      amount: decimalToString(row.amount),
    })),
  ]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, RECENT);

  const books = user.role.permissions.some(({ permission }) => permission === PERMISSIONS.ORDERS_BOOK);

  return {
    person: {
      id: user.id,
      name: user.name,
      roleName: user.role.name,
      phone: user.phone,
      email: user.email,
      joiningDate: user.joiningDate,
      lastLoginAt: user.lastLoginAt,
      picturePath: offerPicture(user.imagePath),
    },
    from,
    to,
    sales: saleSum ? totalOf(saleSum._count, saleSum._sum.total) : null,
    received: moneySum ? totalOf(moneySum._count, moneySum._sum.amount) : null,
    orders: orders
      ? totalOf(counted.length, counted.reduce((sum, { total }) => sum.plus(total), ZERO))
      : null,
    visits: visitCount,
    expenses: expenseSum ? totalOf(expenseSum._count, expenseSum._sum.amount) : null,
    recent,
    map: books && holds(PERMISSIONS.STAFF_LOCATE),
  };
}
