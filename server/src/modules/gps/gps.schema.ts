import { LocationSource, NoOrderReason } from '@prisma/client';
import { z } from 'zod';
import { localDateField, optionalText } from '../../utils/query.js';
import { GPS } from './gps.rules.js';

/**
 * What the field app sends.
 *
 * No shape here has a user in it. Whose day, visit or order it is comes from the
 * session, and anything else the phone claims is dropped.
 */

const clientId = z.string().guid('That identifier is not valid.');
/** Not `z.coerce.date()`, which reads an empty value as 1970. */
const instant = z
  .string()
  .datetime({ offset: true, message: 'Use a full date and time.' })
  .transform((value) => new Date(value));

export const startSessionSchema = z.object({
  clientId,
  startedAt: instant,
  deviceModel: optionalText(100, 'Phone model'),
  appVersion: optionalText(30, 'App version'),
});
export type StartSessionInput = z.infer<typeof startSessionSchema>;

export const endSessionSchema = z.object({ clientId, endedAt: instant });
export type EndSessionInput = z.infer<typeof endSessionSchema>;

/** A reading the phone may not have, or may report as nonsense. Never a reason to lose the point. */
const reading = (min: number, max: number) => z.number().min(min).max(max).nullish().catch(null);

/**
 * One recorded point. Nothing but a missing ID fails the request: anything else
 * that is wrong becomes a value the service refuses by itself, with a reason, so
 * one bad point cannot hold up the rest. (A phone writes `NaN` as null.)
 */
const pointSchema = z.object({
  id: clientId,
  latitude: z.number().catch(Number.NaN),
  longitude: z.number().catch(Number.NaN),
  /** Unknown accuracy is the worst accuracy. */
  accuracy: z.number().catch(Number.POSITIVE_INFINITY),
  recordedAt: instant.catch(() => new Date(Number.NaN)),
  speed: reading(0, 1000),
  heading: reading(0, 360),
  altitude: reading(-1000, 20_000),
  battery: reading(0, 100).transform((value) => (value == null ? value : Math.trunc(value))),
  mocked: z.boolean().catch(false),
});

export const locationBatchSchema = z.object({
  sessionClientId: clientId,
  points: z
    .array(pointSchema)
    .min(1, 'Send at least one point.')
    .max(GPS.BATCH_MAX, `Send at most ${GPS.BATCH_MAX} points at a time.`),
});
export type LocationBatchInput = z.infer<typeof locationBatchSchema>;

export const historyQuerySchema = z.object({ date: localDateField });

/** Judged by the service: a visit with a poor position is still a visit. */
const position = z
  .object({ latitude: z.number(), longitude: z.number(), accuracy: z.number() })
  .nullish()
  .catch(null);

export const checkInSchema = z.object({
  clientId,
  customerId: z.string().guid('Choose a valid customer.'),
  sessionClientId: clientId.nullish(),
  checkInAt: instant,
  position,
});
export type CheckInInput = z.infer<typeof checkInSchema>;

export const checkOutSchema = z
  .object({
    clientId,
    checkOutAt: instant,
    position,
    orderRequestIds: z.array(clientId).max(50, 'Too many orders for one visit.').default([]),
    noOrderReason: z.enum(NoOrderReason).nullish(),
    noOrderNote: optionalText(300, 'Note'),
  })
  .refine((value) => value.orderRequestIds.length > 0 !== Boolean(value.noOrderReason), {
    path: ['noOrderReason'],
    message: 'Say why there was no order, or name the order taken.',
  })
  .refine((value) => value.noOrderReason !== 'OTHER' || Boolean(value.noOrderNote), {
    path: ['noOrderNote'],
    message: 'Write the reason.',
  });
export type CheckOutInput = z.infer<typeof checkOutSchema>;

export const saveCustomerLocationSchema = z
  .object({
    latitude: z.number(),
    longitude: z.number(),
    accuracy: z.number().nullish(),
    source: z.enum(LocationSource),
    capturedAt: instant,
    /** The `capturedAt` of the location the person was shown and agreed to replace. */
    replaces: instant.nullish(),
  })
  .refine((value) => value.source === 'MAP' || value.accuracy != null, {
    path: ['accuracy'],
    message: 'A GPS position needs its accuracy.',
  });
export type SaveCustomerLocationInput = z.infer<typeof saveCustomerLocationSchema>;

export const orderLocationSchema = z.object({
  /** The order's own `clientRequestId`. */
  clientRequestId: clientId,
  latitude: z.number(),
  longitude: z.number(),
  accuracy: z.number(),
  recordedAt: instant,
});
export type OrderLocationInput = z.infer<typeof orderLocationSchema>;
