import { describe, expect, it } from 'vitest';
import { checkPlace, judgePoint, metresBetween, staffState, traceRoute, validPosition } from '../../src/modules/gps/gps.rules.js';
import type { TracePoint } from '../../src/modules/gps/gps.rules.js';

/** The rules a recorded position has to pass, and how a day's distance is added up. */

const T0 = new Date('2026-12-25T04:00:00Z');
const HOUR_MIN = 60;

/** A point some minutes after T0. 0.001 degrees of latitude is about 111 m. */
const at = (minutes: number, latitude: number, accuracy = 10): TracePoint => ({
  latitude,
  longitude: 74.3,
  accuracy,
  recordedAt: new Date(T0.getTime() + minutes * 60_000),
});

describe('metresBetween', () => {
  it('measures a known distance', () => {
    const metres = metresBetween({ latitude: 31.5, longitude: 74.3 }, { latitude: 31.501, longitude: 74.3 });
    expect(metres).toBeCloseTo(111.2, 1);
  });
});

describe('validPosition', () => {
  it('refuses places that do not exist, and the 0,0 a broken receiver reports', () => {
    expect(validPosition({ latitude: 91, longitude: 0 })).toBe(false);
    expect(validPosition({ latitude: 31, longitude: 181 })).toBe(false);
    expect(validPosition({ latitude: 0, longitude: 0 })).toBe(false);
    expect(validPosition({ latitude: 31.5, longitude: 74.3 })).toBe(true);
  });
});

describe('judgePoint', () => {
  const open = { startedAt: T0, endedAt: null };
  const now = at(HOUR_MIN, 0).recordedAt;

  it('accepts a good point', () => {
    expect(judgePoint(at(10, 31.5), open, now)).toBeNull();
  });

  it('refuses an impossible position', () => {
    expect(judgePoint(at(10, 95), open, now)).toBe('BAD_COORDINATES');
  });

  it('refuses what is not a number or a time, without failing', () => {
    expect(judgePoint({ ...at(10, 31.5), latitude: Number.NaN }, open, now)).toBe('BAD_COORDINATES');
    expect(judgePoint({ ...at(10, 31.5), accuracy: Number.NaN }, open, now)).toBe('POOR_ACCURACY');
    expect(judgePoint({ ...at(10, 31.5), recordedAt: new Date(Number.NaN) }, open, now)).toBe('BAD_TIME');
  });

  it('refuses an accuracy worse than 100 m, or below zero', () => {
    expect(judgePoint(at(10, 31.5, 100), open, now)).toBeNull();
    expect(judgePoint(at(10, 31.5, 101), open, now)).toBe('POOR_ACCURACY');
    expect(judgePoint(at(10, 31.5, -1), open, now)).toBe('POOR_ACCURACY');
  });

  it('refuses a time more than 5 minutes ahead', () => {
    expect(judgePoint(at(64, 31.5), open, now)).toBeNull();
    expect(judgePoint(at(66, 31.5), open, now)).toBe('FUTURE_TIME');
  });

  it('refuses a time outside the day, with a minute of grace', () => {
    expect(judgePoint(at(-0.5, 31.5), open, now)).toBeNull();
    expect(judgePoint(at(-2, 31.5), open, now)).toBe('OUTSIDE_SESSION');
    const ended = { startedAt: T0, endedAt: at(20, 0).recordedAt };
    expect(judgePoint(at(20.5, 31.5), ended, now)).toBeNull();
    expect(judgePoint(at(30, 31.5), ended, now)).toBe('OUTSIDE_SESSION');
  });

  it('stops a forgotten day at 16 hours', () => {
    const later = at(20 * HOUR_MIN, 0).recordedAt;
    expect(judgePoint(at(15 * HOUR_MIN, 31.5), open, later)).toBeNull();
    expect(judgePoint(at(17 * HOUR_MIN, 31.5), open, later)).toBe('OUTSIDE_SESSION');
  });

  it('refuses a point more than 7 days old', () => {
    expect(judgePoint(at(10, 31.5), open, at(6 * 24 * HOUR_MIN, 0).recordedAt)).toBeNull();
    expect(judgePoint(at(10, 31.5), open, at(8 * 24 * HOUR_MIN, 0).recordedAt)).toBe('TOO_OLD');
  });
});

describe('traceRoute', () => {
  it('adds up movement', () => {
    expect(traceRoute([at(0, 31.5), at(1, 31.501), at(2, 31.502)])).toEqual({ distanceMetres: 222, gaps: [] });
  });

  it('ignores drift while standing still', () => {
    expect(traceRoute([at(0, 31.5), at(1, 31.50005), at(2, 31.5)]).distanceMetres).toBe(0);
  });

  it('ignores a point too vague to measure from', () => {
    expect(traceRoute([at(0, 31.5), at(1, 31.52, 80), at(2, 31.501)]).distanceMetres).toBe(111);
  });

  it('ignores a jump no vehicle could make', () => {
    expect(traceRoute([at(0, 31.5), at(1, 31.9), at(2, 31.501)]).distanceMetres).toBe(111);
  });

  it('recovers when the first point of the day was the wrong one', () => {
    const points = [at(0, 31.9), ...Array.from({ length: 30 }, (_, i) => at(i + 1, 31.5))];
    expect(traceRoute(points).distanceMetres).toBe(0);
  });

  it('shows a gap and adds nothing for it, whatever order the points arrive in', () => {
    const a = at(0, 31.5);
    const b = at(15, 31.51);
    const c = at(16, 31.511);
    expect(traceRoute([c, a, b])).toEqual({
      distanceMetres: 111,
      gaps: [{ from: a.recordedAt, to: b.recordedAt }],
    });
  });

  it('counts silence at the start and end of the day as a gap', () => {
    const first = at(20, 31.5);
    const last = at(25, 31.5);
    expect(traceRoute([first, last], { startedAt: T0, endedAt: at(60, 0).recordedAt }).gaps).toEqual([
      { from: T0, to: first.recordedAt },
      { from: last.recordedAt, to: at(60, 0).recordedAt },
    ]);
    // A day still running may only be waiting for the phone to come online.
    expect(traceRoute([first, last], { startedAt: at(19, 0).recordedAt, endedAt: null }).gaps).toEqual([]);
    expect(traceRoute([], { startedAt: T0, endedAt: at(60, 0).recordedAt }).gaps).toEqual([]);
  });

  it('has nothing to say about no points', () => {
    expect(traceRoute([])).toEqual({ distanceMetres: 0, gaps: [] });
  });
});

describe('checkPlace', () => {
  const saved = { latitude: 31.5, longitude: 74.3 };

  it('allows 100 m plus the GPS error', () => {
    expect(checkPlace({ ...saved, latitude: 31.501, accuracy: 20 }, saved)).toEqual({ place: 'AT_SHOP', distanceMetres: 111 });
    expect(checkPlace({ ...saved, latitude: 31.501, accuracy: 5 }, saved)).toEqual({ place: 'AWAY', distanceMetres: 111 });
  });

  it('says when there is nothing to compare', () => {
    expect(checkPlace({ ...saved, accuracy: 5 }, null)).toEqual({ place: 'NO_SAVED_LOCATION', distanceMetres: null });
    expect(checkPlace(null, saved)).toEqual({ place: 'NO_POSITION', distanceMetres: null });
  });
});

describe('staffState', () => {
  const minutes = (count: number) => new Date(T0.getTime() + count * 60_000);
  const open = { startedAt: T0, endedAt: null };

  it('says whether somebody is working, and whether their phone is heard from', () => {
    expect(staffState(null, null, T0)).toBe('NOT_STARTED');
    expect(staffState(open, minutes(50), minutes(60))).toBe('WORKING');
    expect(staffState(open, minutes(49), minutes(60))).toBe('SILENT');
    expect(staffState({ startedAt: T0, endedAt: minutes(60) }, minutes(59), minutes(60))).toBe('ENDED');
  });

  it('gives a day that has just started time for its first position', () => {
    expect(staffState(open, null, minutes(5))).toBe('WORKING');
    expect(staffState(open, null, minutes(11))).toBe('SILENT');
  });

  it('counts a forgotten day as over after 16 hours', () => {
    expect(staffState(open, minutes(16 * HOUR_MIN), minutes(16 * HOUR_MIN))).toBe('ENDED');
  });
});
