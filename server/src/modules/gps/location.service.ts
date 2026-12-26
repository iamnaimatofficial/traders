import type { LocationSource, Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { conflict, notFound, unprocessable } from '../../utils/app-error.js';
import type { Actor } from '../bookings/booking.service.js';
import { getCustomer } from '../customers/customer.service.js';
import { routeScopeFor } from '../roles/route-scope.js';
import { isDuplicate } from './duplicate.js';
import { notAfter, usablePosition, validPosition } from './gps.rules.js';
import type { OrderLocationInput, SaveCustomerLocationInput } from './gps.schema.js';

/**
 * Where customers are, and where orders were taken.
 *
 * A booker may not edit customers, so this changes a location and nothing else.
 * One that is already saved is replaced only when the person was shown it and
 * agreed, and the old one is kept.
 */

const locationSelect = {
  customerId: true,
  latitude: true,
  longitude: true,
  accuracy: true,
  source: true,
  capturedAt: true,
  lastVerifiedAt: true,
} satisfies Prisma.CustomerLocationSelect;

export interface CustomerLocationView {
  customerId: string;
  latitude: number;
  longitude: number;
  /** Metres, or null for a pin placed on the map. */
  accuracy: number | null;
  source: LocationSource;
  /** Also what a replacement must name, to show which one was seen. */
  capturedAt: Date;
  lastVerifiedAt: Date;
}

/** Every saved location on the actor's rounds, for the phone to keep offline. */
export async function listCustomerLocations(actor: Actor): Promise<CustomerLocationView[]> {
  const scope = await routeScopeFor(actor);
  return prisma.customerLocation.findMany({
    where: scope ? { customer: { areaId: { in: scope } } } : {},
    select: locationSelect,
    orderBy: { customerId: 'asc' },
  });
}

export async function saveCustomerLocation(
  customerId: string,
  input: SaveCustomerLocationInput,
  actor: Actor,
): Promise<CustomerLocationView> {
  // Answers "not found" for a customer off the booker's route.
  await getCustomer(customerId, actor);

  const { latitude, longitude, source } = input;
  const accuracy = input.accuracy ?? null;
  if (!validPosition(input)) throw unprocessable('That is not a place on the map.');
  if (accuracy !== null && !usablePosition({ latitude, longitude, accuracy })) {
    throw unprocessable('The GPS signal is too weak to save this place. Move outside and try again.');
  }

  const capturedAt = notAfter(input.capturedAt, new Date());
  const place = { latitude, longitude, accuracy, source, capturedAt, capturedById: actor.id, lastVerifiedAt: capturedAt };
  const current = await prisma.customerLocation.findUnique({ where: { customerId } });

  if (!current) {
    try {
      return await prisma.customerLocation.create({ data: { customerId, ...place }, select: locationSelect });
    } catch (error) {
      if (!isDuplicate(error)) throw error;
      return repeatOrRefuse(customerId, place);
    }
  }

  if (input.replaces?.getTime() !== current.capturedAt.getTime()) return repeatOrRefuse(customerId, place);

  if (!isSamePlace(current, place)) {
    const replaced = await prisma.$transaction(async (tx) => {
      const { count } = await tx.customerLocation.updateMany({ where: { customerId, capturedAt: current.capturedAt }, data: place });
      if (count === 0) return false;
      const { lastVerifiedAt: _verified, ...old } = current;
      await tx.customerLocationHistory.create({ data: { ...old, replacedById: actor.id } });
      return true;
    });
    if (!replaced) return repeatOrRefuse(customerId, place);
  }

  return prisma.customerLocation.findUniqueOrThrow({ where: { customerId }, select: locationSelect });
}

type Place = Pick<CustomerLocationView, 'latitude' | 'longitude' | 'accuracy' | 'source'> & { capturedById: string };

const isSamePlace = (a: Place, b: Place): boolean =>
  a.latitude === b.latitude &&
  a.longitude === b.longitude &&
  a.accuracy === b.accuracy &&
  a.source === b.source &&
  a.capturedById === b.capturedById;

/**
 * What to say when there is already a location there. If it is the very one being
 * saved, this is the same save again, its answer lost or still on the way.
 * Otherwise it is refused with what is there now, so the app can show both.
 */
async function repeatOrRefuse(customerId: string, place: Place): Promise<CustomerLocationView> {
  const { capturedById, ...current } = await prisma.customerLocation.findUniqueOrThrow({
    where: { customerId },
    select: { ...locationSelect, capturedById: true },
  });
  if (isSamePlace({ ...current, capturedById }, place)) return current;
  throw conflict('This customer already has a saved location.', 'CONFLICT', { current });
}

/** Records where an order was taken. The first position stands; the order itself is not touched. */
export async function saveOrderLocation(input: OrderLocationInput, actor: Actor): Promise<{ saved: boolean }> {
  const mine = { clientRequestId: input.clientRequestId };
  // Looked for first, because the order may have been cleared since.
  if (await prisma.orderLocation.findFirst({ where: { ...mine, userId: actor.id } })) return { saved: false };

  const order = await prisma.orderBooking.findFirst({ where: { ...mine, bookerId: actor.id }, select: { id: true } });
  if (!order) throw notFound('That order was not found.');

  const position = usablePosition(input);
  if (!position) throw unprocessable('That position is not good enough to keep.');

  const { latitude, longitude, accuracy } = position;
  const { count } = await prisma.orderLocation.createMany({
    data: [{ ...mine, userId: actor.id, latitude, longitude, accuracy, recordedAt: notAfter(input.recordedAt, new Date()) }],
    skipDuplicates: true,
  });
  return { saved: count > 0 };
}
