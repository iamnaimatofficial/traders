/**
 * The rules for recorded positions, kept apart from the database so they can be
 * read and tested on their own.
 */

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export const GPS = {
  /** Points in one upload. */
  BATCH_MAX: 200,
  /** A vaguer point than this is not kept. */
  MAX_ACCURACY_M: 100,
  /** A vaguer point than this is kept but not measured from. */
  DISTANCE_ACCURACY_M: 50,
  /** How far ahead a phone's clock may run. */
  FUTURE_MS: 5 * MINUTE_MS,
  /** Points taken just before the start or just after the end still belong to the day. */
  GRACE_MS: MINUTE_MS,
  /** How long a point may wait on an offline phone. */
  LATE_MS: 7 * DAY_MS,
  /** The longest working day, so a forgotten End day does not follow somebody home. */
  SESSION_MS: 16 * HOUR_MS,
  /** Silence longer than this is shown as a gap and never filled in. */
  GAP_MS: 10 * MINUTE_MS,
  /** How near the saved location counts as being at the shop. */
  AT_SHOP_M: 100,
  /** Less movement than this is the receiver drifting. */
  MIN_MOVE_M: 20,
  /** Metres a second (about 200 km/h); anything faster is a bad fix. */
  MAX_SPEED_MS: 55,
  /** How long a day's detailed points are kept. */
  KEEP_MS: 90 * DAY_MS,
} as const;

export interface Position {
  latitude: number;
  longitude: number;
}

export interface MeasuredPosition extends Position {
  accuracy: number;
}

export interface TracePoint extends MeasuredPosition {
  recordedAt: Date;
}

export type Refusal = 'BAD_TIME' | 'BAD_COORDINATES' | 'POOR_ACCURACY' | 'FUTURE_TIME' | 'TOO_OLD' | 'OUTSIDE_SESSION';

const EARTH_RADIUS_M = 6_371_000;
const radians = (degrees: number): number => (degrees * Math.PI) / 180;

/** Straight-line distance over the ground (haversine). */
export function metresBetween(a: Position, b: Position): number {
  const h =
    Math.sin(radians(b.latitude - a.latitude) / 2) ** 2 +
    Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) * Math.sin(radians(b.longitude - a.longitude) / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** 0,0 is a real place in the sea, but in practice it is what a receiver with no fix reports. */
export function validPosition({ latitude, longitude }: Position): boolean {
  return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 && !(latitude === 0 && longitude === 0);
}

/** A measured position good enough to rely on, or null. */
export function usablePosition(position: MeasuredPosition | null | undefined): MeasuredPosition | null {
  if (!position || !validPosition(position)) return null;
  return position.accuracy >= 0 && position.accuracy <= GPS.MAX_ACCURACY_M ? position : null;
}

/** A phone's clock can be wrong; nothing has happened in the future. */
export const notAfter = (time: Date, limit: Date): Date => (time > limit ? limit : time);

/** The latest moment a day can cover: its end, or 16 hours after it began. */
export function sessionLimit(session: { startedAt: Date; endedAt: Date | null }): Date {
  const longest = session.startedAt.getTime() + GPS.SESSION_MS;
  return new Date(session.endedAt ? Math.min(session.endedAt.getTime(), longest) : longest);
}

export type StaffState = 'NOT_STARTED' | 'WORKING' | 'SILENT' | 'ENDED';

/** What the office is told about somebody: whether they are at work, and whether their phone is heard from. */
export function staffState(
  day: { startedAt: Date; endedAt: Date | null } | null,
  lastAt: Date | null,
  now: Date,
): StaffState {
  if (!day) return 'NOT_STARTED';
  if (day.endedAt || sessionLimit(day) <= now) return 'ENDED';
  return now.getTime() - (lastAt ?? day.startedAt).getTime() > GPS.GAP_MS ? 'SILENT' : 'WORKING';
}

/** Why a point is not kept, or null when it is. */
export function judgePoint(
  point: TracePoint,
  session: { startedAt: Date; endedAt: Date | null },
  now: Date,
): Refusal | null {
  const time = point.recordedAt.getTime();
  if (Number.isNaN(time)) return 'BAD_TIME';
  if (!validPosition(point)) return 'BAD_COORDINATES';
  if (!usablePosition(point)) return 'POOR_ACCURACY';
  if (time > now.getTime() + GPS.FUTURE_MS) return 'FUTURE_TIME';
  if (time < now.getTime() - GPS.LATE_MS) return 'TOO_OLD';
  if (time < session.startedAt.getTime() - GPS.GRACE_MS || time > sessionLimit(session).getTime() + GPS.GRACE_MS) {
    return 'OUTSIDE_SESSION';
  }
  return null;
}

function tooFast(from: TracePoint, to: TracePoint): boolean {
  const seconds = (to.recordedAt.getTime() - from.recordedAt.getTime()) / 1000;
  return metresBetween(from, to) > GPS.MAX_SPEED_MS * Math.max(seconds, 1);
}

export interface Trace {
  distanceMetres: number;
  gaps: { from: Date; to: Date }[];
}

/**
 * The distance travelled over a set of points, and the silences between them.
 *
 * Distance is measured from an anchor that moves only when the person really
 * has, so an hour of standing still does not add up to a kilometre of drift.
 * An impossible jump is ignored, unless the next point agrees with it: then it
 * was the anchor that was wrong, and measuring starts again from here.
 *
 * Given the day, silence after its start and before its end counts as a gap too.
 */
export function traceRoute(
  points: readonly TracePoint[],
  day?: { startedAt: Date; endedAt: Date | null },
): Trace {
  const ordered = [...points].sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime());
  const gaps: Trace['gaps'] = [];
  let metres = 0;
  let previous = day?.startedAt;
  let anchor: TracePoint | undefined;
  let lastUsable: TracePoint | undefined;
  let jumped: TracePoint | undefined;

  const noteGap = (from: Date | undefined, to: Date): void => {
    if (from && to.getTime() - from.getTime() > GPS.GAP_MS) gaps.push({ from, to });
  };

  for (const point of ordered) {
    const time = point.recordedAt.getTime();
    noteGap(previous, point.recordedAt);
    previous = point.recordedAt;

    if (point.accuracy > GPS.DISTANCE_ACCURACY_M) continue;
    if (!anchor || !lastUsable || time - lastUsable.recordedAt.getTime() > GPS.GAP_MS) {
      anchor = point;
      lastUsable = point;
      jumped = undefined;
      continue;
    }
    lastUsable = point;

    const moved = metresBetween(anchor, point);
    if (tooFast(anchor, point)) {
      if (jumped && !tooFast(jumped, point)) {
        anchor = point;
        jumped = undefined;
      } else {
        jumped = point;
      }
      continue;
    }
    jumped = undefined;
    if (moved < Math.max(GPS.MIN_MOVE_M, point.accuracy)) continue;
    metres += moved;
    anchor = point;
  }

  if (day?.endedAt && ordered.length > 0) noteGap(previous, day.endedAt);

  return { distanceMetres: Math.trunc(metres), gaps };
}

export type PlaceCheck = 'AT_SHOP' | 'AWAY' | 'NO_SAVED_LOCATION' | 'NO_POSITION';

/** Whether somebody checking in is at the customer's saved location. */
export function checkPlace(
  at: MeasuredPosition | null,
  saved: Position | null,
): { place: PlaceCheck; distanceMetres: number | null } {
  if (!at) return { place: 'NO_POSITION', distanceMetres: null };
  if (!saved) return { place: 'NO_SAVED_LOCATION', distanceMetres: null };
  const metres = metresBetween(at, saved);
  return { place: metres <= GPS.AT_SHOP_M + at.accuracy ? 'AT_SHOP' : 'AWAY', distanceMetres: Math.trunc(metres) };
}
