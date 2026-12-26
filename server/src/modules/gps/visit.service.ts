import type { NoOrderReason, Prisma, VisitPlace } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { conflict, notFound } from '../../utils/app-error.js';
import type { Actor } from '../bookings/booking.service.js';
import { routeScopeFor } from '../roles/route-scope.js';
import { isDuplicate } from './duplicate.js';
import { GPS, checkPlace, notAfter, usablePosition } from './gps.rules.js';
import type { CheckInInput, CheckOutInput } from './gps.schema.js';

/**
 * Calls on customers.
 *
 * A visit exists because somebody checked in. The position is evidence beside
 * it, never the cause: nothing here is created from a route passing a shop.
 *
 * A second visit can be opened while one is still open. The app allows only one
 * at a time, and refusing a check-in that waited on an offline phone would lose
 * a call that really happened. For the same reason a visit is kept when the
 * customer has since left the booker's route, but then it says nothing about them.
 */

const visitSelect = {
  id: true,
  clientId: true,
  customer: { select: { id: true, name: true, areaId: true } },
  checkInAt: true,
  checkOutAt: true,
  place: true,
  distanceMetres: true,
  noOrderReason: true,
  noOrderNote: true,
  orderRequestIds: true,
} satisfies Prisma.CustomerVisitSelect;

export interface VisitView {
  id: string;
  clientId: string;
  /** The name is null for a customer who is not on the booker's route now. */
  customer: { id: string; name: string | null };
  checkInAt: Date;
  checkOutAt: Date | null;
  place: VisitPlace;
  distanceMetres: number | null;
  noOrderReason: NoOrderReason | null;
  noOrderNote: string | null;
  /** The `clientRequestId` of each order taken. */
  orderRequestIds: string[];
}

type VisitRow = Prisma.CustomerVisitGetPayload<{ select: typeof visitSelect }>;

/** The areas a booker is confined to, or null when they are not. */
type Scope = string[] | null;

const inScope = (areaId: string | null, scope: Scope): boolean => !scope || (areaId !== null && scope.includes(areaId));

const toView = ({ customer: { id, name, areaId }, ...visit }: VisitRow, scope: Scope): VisitView => ({
  ...visit,
  customer: { id, name: inScope(areaId, scope) ? name : null },
});

const findOwnVisit = (clientId: string, actor: Actor): Promise<VisitRow | null> =>
  prisma.customerVisit.findFirst({ where: { clientId, userId: actor.id }, select: visitSelect });

export async function checkIn(input: CheckInInput, actor: Actor): Promise<{ visit: VisitView; replayed: boolean }> {
  const scope = await routeScopeFor(actor);
  const existing = await findOwnVisit(input.clientId, actor);
  if (existing) return { visit: toView(existing, scope), replayed: true };

  const customer = await prisma.customer.findUnique({
    where: { id: input.customerId },
    select: { id: true, areaId: true },
  });
  if (!customer) throw notFound('That customer was not found.');
  const [saved, session] = await Promise.all([
    prisma.customerLocation.findUnique({ where: { customerId: customer.id } }),
    input.sessionClientId
      ? prisma.trackingSession.findFirst({
          where: { clientId: input.sessionClientId, userId: actor.id },
          select: { id: true },
        })
      : null,
  ]);
  const position = usablePosition(input.position);
  const checkInAt = notAfter(input.checkInAt, new Date());
  const { place, distanceMetres } = inScope(customer.areaId, scope)
    ? checkPlace(position, saved)
    : { place: 'NOT_ON_ROUTE' as const, distanceMetres: null };

  try {
    const visit = await prisma.customerVisit.create({
      data: {
        clientId: input.clientId,
        userId: actor.id,
        customerId: customer.id,
        sessionId: session?.id ?? null,
        checkInAt,
        checkInLatitude: position?.latitude ?? null,
        checkInLongitude: position?.longitude ?? null,
        checkInAccuracy: position?.accuracy ?? null,
        place,
        distanceMetres,
      },
      select: visitSelect,
    });
    if (place === 'AT_SHOP' && position && position.accuracy <= GPS.DISTANCE_ACCURACY_M) {
      await prisma.customerLocation.updateMany({
        where: { customerId: customer.id, lastVerifiedAt: { lt: checkInAt } },
        data: { lastVerifiedAt: checkInAt },
      });
    }
    return { visit: toView(visit, scope), replayed: false };
  } catch (error) {
    if (!isDuplicate(error)) throw error;
    const visit = await findOwnVisit(input.clientId, actor);
    if (!visit) throw conflict('That visit was already recorded from another account.');
    return { visit: toView(visit, scope), replayed: true };
  }
}

export async function checkOut(input: CheckOutInput, actor: Actor): Promise<VisitView> {
  const scope = await routeScopeFor(actor);
  const visit = await findOwnVisit(input.clientId, actor);
  if (!visit) throw notFound('That visit was not found.');
  if (visit.checkOutAt) return toView(visit, scope);

  const position = usablePosition(input.position);
  const checkOutAt = notAfter(input.checkOutAt, new Date());
  // Only if still open, so a check-out sent twice at once keeps the first answer.
  await prisma.customerVisit.updateMany({
    where: { id: visit.id, checkOutAt: null },
    data: {
      checkOutAt: checkOutAt < visit.checkInAt ? visit.checkInAt : checkOutAt,
      checkOutLatitude: position?.latitude ?? null,
      checkOutLongitude: position?.longitude ?? null,
      checkOutAccuracy: position?.accuracy ?? null,
      noOrderReason: input.noOrderReason ?? null,
      noOrderNote: input.noOrderNote ?? null,
      orderRequestIds: input.orderRequestIds,
    },
  });
  const closed = await prisma.customerVisit.findUniqueOrThrow({ where: { id: visit.id }, select: visitSelect });
  return toView(closed, scope);
}

/** The actor's own visits that began in a span of time, in order. */
export async function listVisits(actor: Actor, from: Date | undefined, before: Date | undefined): Promise<VisitView[]> {
  const [scope, rows] = await Promise.all([
    routeScopeFor(actor),
    prisma.customerVisit.findMany({
      where: { userId: actor.id, checkInAt: { gte: from, lt: before } },
      orderBy: { checkInAt: 'asc' },
      select: visitSelect,
    }),
  ]);
  return rows.map((row) => toView(row, scope));
}
