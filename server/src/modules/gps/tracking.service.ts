import type { Prisma, TrackingEndReason } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { conflict, notFound, unprocessable } from '../../utils/app-error.js';
import { localDateBounds, localDateKey } from '../../utils/date-range.js';
import type { Actor } from '../bookings/booking.service.js';
import { getBusinessTimezone } from '../business/business.service.js';
import { isDuplicate } from './duplicate.js';
import { GPS, judgePoint, notAfter, sessionLimit, traceRoute } from './gps.rules.js';
import type { Refusal, Trace, TracePoint } from './gps.rules.js';
import type { EndSessionInput, LocationBatchInput, StartSessionInput } from './gps.schema.js';
import { listVisits } from './visit.service.js';
import type { VisitView } from './visit.service.js';

/**
 * Working days and the route walked in them.
 *
 * The phone is often offline, so everything here may arrive late, twice, or out
 * of order, and has to mean the same thing however it arrives.
 */

const sessionSelect = {
  id: true,
  clientId: true,
  startedAt: true,
  endedAt: true,
  endReason: true,
} satisfies Prisma.TrackingSessionSelect;

const traceSelect = {
  latitude: true,
  longitude: true,
  accuracy: true,
  recordedAt: true,
} satisfies Prisma.LocationPointSelect;

export interface SessionView {
  id: string;
  clientId: string;
  startedAt: Date;
  endedAt: Date | null;
  endReason: TrackingEndReason | null;
}

async function findOwnSession(clientId: string, actor: Actor): Promise<SessionView | null> {
  return prisma.trackingSession.findFirst({ where: { clientId, userId: actor.id }, select: sessionSelect });
}

/**
 * Deletes the detailed points of days past their keeping time, storing each
 * day's distance first. A few days at a time: it runs while somebody waits.
 */
export async function purgeOldPoints(now: Date = new Date()): Promise<number> {
  const days = await prisma.trackingSession.findMany({
    where: { startedAt: { lt: new Date(now.getTime() - GPS.KEEP_MS) }, points: { some: {} } },
    select: { id: true, points: { select: traceSelect } },
    orderBy: { startedAt: 'asc' },
    take: 10,
  });
  for (const { id, points } of days) {
    await prisma.$transaction([
      // Only the first time, so clearing the same day twice at once cannot store zero.
      prisma.trackingSession.updateMany({
        where: { id, distanceMetres: null },
        data: { distanceMetres: traceRoute(points).distanceMetres },
      }),
      prisma.locationPoint.deleteMany({ where: { sessionId: id } }),
    ]);
  }
  return days.length;
}

/**
 * The last moment that can belong to a day.
 *
 * Only the person ending it settles that. A day closed for them, or still open,
 * runs until their next day starts or its 16 hours are up: what was known when
 * it was closed may be only what had reached the server by then.
 */
async function lastMomentOf(session: SessionView, userId: string): Promise<Date> {
  if (session.endReason === 'USER') return sessionLimit(session);
  const next = await prisma.trackingSession.findFirst({
    where: { userId, startedAt: { gt: session.startedAt } },
    orderBy: { startedAt: 'asc' },
    select: { startedAt: true },
  });
  return sessionLimit({ startedAt: session.startedAt, endedAt: next?.startedAt ?? null });
}

/**
 * Makes room for a day that starts at `startedAt`: closes the one left open, at
 * the last moment it is known to have been running. Says false when the open day
 * is the newer of the two, and the arriving one is an older day coming in late.
 */
async function closeOlderDay(tx: Prisma.TransactionClient, userId: string, startedAt: Date): Promise<boolean> {
  const open = await tx.trackingSession.findFirst({
    where: { userId, endedAt: null },
    select: {
      id: true,
      startedAt: true,
      points: { select: { recordedAt: true }, orderBy: { recordedAt: 'desc' }, take: 1 },
    },
  });
  if (!open) return true;
  if (open.startedAt > startedAt) return false;

  const last = open.points[0]?.recordedAt ?? open.startedAt;
  const limit = sessionLimit({ startedAt: open.startedAt, endedAt: startedAt });
  await tx.trackingSession.updateMany({
    // Only if still open, so an end arriving at this moment stands.
    where: { id: open.id, endedAt: null },
    data: { endedAt: notAfter(last < open.startedAt ? open.startedAt : last, limit), endReason: 'REPLACED' },
  });
  return true;
}

export interface StartSessionResult {
  session: SessionView;
  /** So the app can tell when the phone's clock is wrong. */
  serverTime: Date;
  replayed: boolean;
}

export async function startSession(input: StartSessionInput, actor: Actor): Promise<StartSessionResult> {
  // Two starts at the same moment: the database lets one through, and the other
  // comes round again to find it.
  for (let attempt = 1; ; attempt += 1) {
    const existing = await findOwnSession(input.clientId, actor);
    if (existing) return { session: existing, serverTime: new Date(), replayed: true };

    try {
      const now = new Date();
      const startedAt = notAfter(input.startedAt, now);
      const session = await prisma.$transaction(async (tx) => {
        const current = await closeOlderDay(tx, actor.id, startedAt);
        return tx.trackingSession.create({
          data: {
            clientId: input.clientId,
            userId: actor.id,
            startedAt,
            // An older day arriving late is closed already; its points and its real end move this.
            ...(current ? {} : { endedAt: startedAt, endReason: 'REPLACED' as const }),
            deviceModel: input.deviceModel ?? null,
            appVersion: input.appVersion ?? null,
          },
          select: sessionSelect,
        });
      });

      await tidyUp();
      return { session, serverTime: new Date(), replayed: false };
    } catch (error) {
      if (!isDuplicate(error)) throw error;
      const taken = await prisma.trackingSession.findUnique({
        where: { clientId: input.clientId },
        select: { userId: true },
      });
      if (taken && taken.userId !== actor.id) throw conflict('That day was already started from another account.');
      if (attempt >= 3) throw error;
    }
  }
}

/**
 * Housekeeping after a new day starts. There is no background job to do it where
 * this runs without a permanent process, and it must never stop somebody starting work.
 */
async function tidyUp(): Promise<void> {
  try {
    const days = await purgeOldPoints();
    if (days > 0) logger.info({ days }, 'Old location points deleted');
  } catch (error) {
    logger.error({ err: error }, 'Could not tidy old location points');
  }
}

export async function endSession(
  input: EndSessionInput,
  actor: Actor,
): Promise<{ session: SessionView; serverTime: Date }> {
  const session = await findOwnSession(input.clientId, actor);
  if (!session) throw notFound('That working day was not found.');
  if (session.endReason === 'USER') return { session, serverTime: new Date() };

  const limit = notAfter(new Date(), await lastMomentOf(session, actor.id));
  const endedAt = input.endedAt < session.startedAt ? session.startedAt : notAfter(input.endedAt, limit);
  // Only if they have not ended it, so an end sent twice at once keeps the first time.
  await prisma.trackingSession.updateMany({
    where: { id: session.id, OR: [{ endReason: null }, { endReason: 'REPLACED' }] },
    data: { endedAt, endReason: 'USER' },
  });

  const ended = await prisma.trackingSession.findUniqueOrThrow({ where: { id: session.id }, select: sessionSelect });
  return { session: ended, serverTime: new Date() };
}

export interface BatchResult {
  saved: string[];
  /** Already here from an earlier send. The phone may forget these too. */
  repeated: string[];
  refused: { id: string; reason: Refusal }[];
  serverTime: Date;
}

export async function saveBatch(input: LocationBatchInput, actor: Actor): Promise<BatchResult> {
  const session = await findOwnSession(input.sessionClientId, actor);
  if (!session) throw notFound('That working day was not found.');

  const now = new Date();
  const points = [...new Map(input.points.map((point) => [point.id, point])).values()];
  const known = new Set(
    (await prisma.locationPoint.findMany({ where: { id: { in: points.map(({ id }) => id) } }, select: { id: true } })).map(
      ({ id }) => id,
    ),
  );

  const limit = await lastMomentOf(session, actor.id);
  const window = { startedAt: session.startedAt, endedAt: limit };
  const refused: BatchResult['refused'] = [];
  const fresh = points.filter((point) => {
    if (known.has(point.id)) return false;
    const reason = judgePoint(point, window, now);
    if (reason) refused.push({ id: point.id, reason });
    return !reason;
  });

  if (fresh.length > 0) {
    // The same batch arriving twice at once is settled by the point's own ID.
    await prisma.locationPoint.createMany({
      data: fresh.map((point) => ({ ...point, sessionId: session.id, receivedAt: now })),
      skipDuplicates: true,
    });
  }

  if (session.endReason === 'REPLACED') {
    // It was closed on what was known then, and now more is. Repeats count too, in
    // case the first send stored its points and got no further.
    const refusedIds = new Set(refused.map(({ id }) => id));
    const times = points.filter(({ id }) => !refusedIds.has(id)).map(({ recordedAt }) => recordedAt.getTime());
    const latest = notAfter(new Date(Math.max(session.startedAt.getTime(), ...times)), limit);
    await prisma.trackingSession.updateMany({
      where: { id: session.id, endReason: 'REPLACED', endedAt: { lt: latest } },
      data: { endedAt: latest },
    });
  }

  return { saved: fresh.map(({ id }) => id), repeated: [...known], refused, serverTime: new Date() };
}

export async function myLocation(actor: Actor): Promise<TracePoint | null> {
  // By way of the latest day, so it never has to look through everybody's points.
  const day = await prisma.trackingSession.findFirst({
    where: { userId: actor.id, points: { some: {} } },
    orderBy: { startedAt: 'desc' },
    select: { points: { select: traceSelect, orderBy: { recordedAt: 'desc' }, take: 1 } },
  });
  return day?.points[0] ?? null;
}

/** A calendar day in the shop's time zone, as the instants that bound it. */
export async function dayBounds(date: string): Promise<{ start: Date; end: Date }> {
  const timeZone = await getBusinessTimezone();
  const { start, end } = localDateBounds(date, date, timeZone);
  // Without this, 31 February would quietly mean 3 March.
  if (!start || !end || localDateKey(start, timeZone) !== date) throw unprocessable('Choose a real date.', { fieldErrors: { date: ['Choose a real date.'] } });
  return { start, end };
}

export interface DayRoute {
  distanceMetres: number;
  sessions: (SessionView & Trace)[];
  points: TracePoint[];
}

/** The working days somebody started in a span of time, and the way they went. */
export async function routeOf(userId: string, start: Date, end: Date): Promise<DayRoute> {
  const rows = await prisma.trackingSession.findMany({
    where: { userId, startedAt: { gte: start, lt: end } },
    orderBy: { startedAt: 'asc' },
    select: { ...sessionSelect, distanceMetres: true, points: { select: traceSelect, orderBy: { recordedAt: 'asc' } } },
  });

  const sessions = rows.map(({ points, ...session }) => {
    const trace = traceRoute(points, session);
    // The stored figure is the one that outlives the points.
    return { ...session, gaps: trace.gaps, distanceMetres: session.distanceMetres ?? trace.distanceMetres };
  });

  return {
    distanceMetres: sessions.reduce((sum, session) => sum + session.distanceMetres, 0),
    sessions,
    points: rows.flatMap(({ points }) => points),
  };
}

export interface DayHistory extends DayRoute {
  date: string;
  visits: VisitView[];
}

/** One calendar day of the actor's own. A working day belongs to the date it started on. */
export async function myHistory(date: string, actor: Actor): Promise<DayHistory> {
  const { start, end } = await dayBounds(date);
  const [route, visits] = await Promise.all([routeOf(actor.id, start, end), listVisits(actor, start, end)]);
  return { date, ...route, visits };
}
