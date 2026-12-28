import { Prisma } from '@prisma/client';
import type { NoOrderReason, VisitPlace } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { notFound } from '../../utils/app-error.js';
import { localDateKey } from '../../utils/date-range.js';
import { decimalToString } from '../../utils/numeric.js';
import { bookingState } from '../bookings/booking.lifecycle.js';
import type { BookingState } from '../bookings/booking.lifecycle.js';
import { getBusinessTimezone } from '../business/business.service.js';
import { ADMINISTRATOR_SLUG, PERMISSIONS } from '../roles/permissions.js';
import { GPS, sessionLimit, staffState } from './gps.rules.js';
import type { Position, StaffState } from './gps.rules.js';
import { dayBounds, routeOf } from './tracking.service.js';
import type { DayRoute } from './tracking.service.js';

/**
 * The office's view of the bookers' working days.
 *
 * It shows what a working day recorded and nothing else: somebody who has not
 * started has no position here, whatever their phone sent on another day.
 */

const lastSelect = {
  latitude: true,
  longitude: true,
  accuracy: true,
  battery: true,
  mocked: true,
  recordedAt: true,
} satisfies Prisma.LocationPointSelect;

export interface StaffMember {
  userId: string;
  name: string;
  state: StaffState;
  startedAt: Date | null;
  endedAt: Date | null;
  last: Prisma.LocationPointGetPayload<{ select: typeof lastSelect }> | null;
  /** Orders that count: waiting or confirmed, as on the office's order list. */
  orders: number;
  total: string;
  cashReceived: string;
  visits: number;
  /** The shop they are checked in at now. */
  visiting: { customerName: string; since: Date } | null;
}

export interface StaffBoard {
  /** The shop's day, as `YYYY-MM-DD`. */
  date: string;
  serverTime: Date;
  totals: { working: number; orders: number; total: string; cashReceived: string; visits: number };
  staff: StaffMember[];
}

const ZERO = new Prisma.Decimal(0);
const counts = (state: BookingState): boolean => state === 'PENDING' || state === 'APPROVED';

/** Begun, not ended, and not past the limit: also one from last night that is still going on. */
const running = (now: Date) => ({ endedAt: null, startedAt: { gt: new Date(now.getTime() - GPS.SESSION_MS), lte: now } });

export async function staffBoard(): Promise<StaffBoard> {
  const now = new Date();
  const date = localDateKey(now, await getBusinessTimezone());
  const { start, end } = await dayBounds(date);

  const [sessions, bookings, calledAt] = await Promise.all([
    prisma.trackingSession.findMany({
      where: { OR: [{ startedAt: { gte: start, lt: end } }, running(now)] },
      orderBy: { startedAt: 'desc' },
      select: { id: true, userId: true, startedAt: true, endedAt: true },
    }),
    prisma.orderBooking.findMany({
      // The staff's own orders: one from the online shop was taken by nobody.
      where: { source: 'BOOKER', bookedAt: { gte: start, lt: end } },
      select: { bookerId: true, status: true, expiresAt: true, total: true, cashReceived: true },
    }),
    prisma.customerVisit.findMany({
      where: { OR: [{ checkInAt: { gte: start, lt: end } }, { checkOutAt: null, session: running(now) }] },
      orderBy: { checkInAt: 'desc' },
      select: { userId: true, checkInAt: true, checkOutAt: true, customer: { select: { name: true } } },
    }),
  ]);
  // One begun before midnight is where somebody is now, but counts for yesterday.
  const visits = calledAt.filter(({ checkInAt }) => checkInAt >= start);
  const taken = bookings.filter((booking) => counts(bookingState(booking, now)));

  const users = await prisma.user.findMany({
    where: {
      OR: [
        // An administrator may book too, but is listed only on a day they did.
        { active: true, role: { slug: { not: ADMINISTRATOR_SLUG }, permissions: { some: { permission: PERMISSIONS.ORDERS_BOOK } } } },
        // So the figures below always add up to the totals.
        { id: { in: [...sessions, ...visits].map(({ userId }) => userId).concat(taken.flatMap(({ bookerId }) => bookerId ?? [])) } },
      ],
    },
    orderBy: { name: 'asc' },
    select: { id: true, name: true },
  });

  const staff = await Promise.all(
    users.map(async ({ id, name }): Promise<StaffMember> => {
      const day = sessions.find(({ userId }) => userId === id) ?? null;
      // One look at the index for each person, never a read of the whole day.
      const last = day
        ? await prisma.locationPoint.findFirst({ where: { sessionId: day.id }, orderBy: { recordedAt: 'desc' }, select: lastSelect })
        : null;
      const state = staffState(day, last?.recordedAt ?? null, now);
      const orders = taken.filter(({ bookerId }) => bookerId === id);
      const open = state === 'WORKING' || state === 'SILENT' ? calledAt.find(({ userId, checkOutAt }) => userId === id && !checkOutAt) : undefined;
      return {
        userId: id,
        name,
        state,
        startedAt: day?.startedAt ?? null,
        endedAt: day && state === 'ENDED' ? (day.endedAt ?? sessionLimit(day)) : null,
        last,
        orders: orders.length,
        ...money(orders),
        visits: visits.filter(({ userId }) => userId === id).length,
        visiting: open ? { customerName: open.customer.name, since: open.checkInAt } : null,
      };
    }),
  );

  return {
    date,
    serverTime: now,
    totals: {
      working: staff.filter(({ state }) => state === 'WORKING' || state === 'SILENT').length,
      orders: taken.length,
      ...money(taken),
      visits: visits.length,
    },
    staff,
  };
}

function money(orders: { total: Prisma.Decimal; cashReceived: Prisma.Decimal }[]): { total: string; cashReceived: string } {
  return {
    total: decimalToString(orders.reduce((sum, { total }) => sum.plus(total), ZERO)),
    cashReceived: decimalToString(orders.reduce((sum, { cashReceived }) => sum.plus(cashReceived), ZERO)),
  };
}

export interface StaffDay extends DayRoute {
  userId: string;
  name: string;
  date: string;
  visits: {
    id: string;
    customer: { id: string; name: string };
    checkInAt: Date;
    checkOutAt: Date | null;
    place: VisitPlace;
    distanceMetres: number | null;
    noOrderReason: NoOrderReason | null;
    noOrderNote: string | null;
    position: Position | null;
  }[];
  orders: {
    id: string;
    number: string;
    customerName: string;
    total: string;
    state: BookingState;
    bookedAt: Date;
    position: Position | null;
  }[];
}

/** One person's day: the way they went, the shops they called at and the orders they took. */
export async function staffDay(userId: string, date: string): Promise<StaffDay> {
  const { start, end } = await dayBounds(date);
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
  if (!user) throw notFound('That person was not found.');

  const now = new Date();
  // The same day the board shows: today's may have begun last night.
  const lastNight =
    now >= start && now < end
      ? await prisma.trackingSession.findFirst({
          where: { AND: [{ userId, startedAt: { lt: start } }, running(now)] },
          orderBy: { startedAt: 'desc' },
          select: { startedAt: true },
        })
      : null;

  const [route, visits, bookings] = await Promise.all([
    routeOf(userId, lastNight?.startedAt ?? start, end),
    prisma.customerVisit.findMany({
      where: { userId, checkInAt: { gte: start, lt: end } },
      orderBy: { checkInAt: 'asc' },
      select: {
        id: true,
        customer: { select: { id: true, name: true } },
        checkInAt: true,
        checkOutAt: true,
        checkInLatitude: true,
        checkInLongitude: true,
        place: true,
        distanceMetres: true,
        noOrderReason: true,
        noOrderNote: true,
      },
    }),
    prisma.orderBooking.findMany({
      where: { bookerId: userId, bookedAt: { gte: start, lt: end } },
      orderBy: { bookedAt: 'asc' },
      select: {
        id: true,
        number: true,
        clientRequestId: true,
        customer: { select: { name: true } },
        newCustomerName: true,
        total: true,
        status: true,
        expiresAt: true,
        bookedAt: true,
      },
    }),
  ]);
  const places = new Map(
    (
      await prisma.orderLocation.findMany({
        where: { clientRequestId: { in: bookings.map(({ clientRequestId }) => clientRequestId) } },
        select: { clientRequestId: true, latitude: true, longitude: true },
      })
    ).map(({ clientRequestId, ...position }) => [clientRequestId, position]),
  );

  return {
    userId,
    name: user.name,
    date,
    ...route,
    visits: visits.map(({ checkInLatitude: latitude, checkInLongitude: longitude, ...visit }) => ({
      ...visit,
      position: latitude !== null && longitude !== null ? { latitude, longitude } : null,
    })),
    orders: bookings.map(({ clientRequestId, customer, newCustomerName, status, expiresAt, total, ...booking }) => ({
      ...booking,
      customerName: customer?.name ?? newCustomerName ?? '',
      total: decimalToString(total),
      state: bookingState({ status, expiresAt }),
      position: places.get(clientRequestId) ?? null,
    })),
  };
}
