import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { SKIP_REASON, databaseAvailable, migrateTestDatabase, testApp } from '../helpers/database.js';
import { arrangeFieldShop, daysAgo, minutesAgo, read, send } from '../helpers/field-app.js';
import type { FieldShop } from '../helpers/field-app.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/** A booker's working day: when it started and ended, and the route in between. */
suite('field tracking', () => {
  let app: Express;
  let shop: FieldShop;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });
  afterAll(() => prisma.$disconnect());
  beforeEach(async () => {
    shop = await arrangeFieldShop(app);
  });

  const start = (overrides: Record<string, unknown> = {}, cookies = shop.bookerCookies) =>
    send(app, 'post', '/session/start', { clientId: randomUUID(), startedAt: minutesAgo(5), ...overrides }, cookies);
  const end = (clientId: string, endedAt = minutesAgo(0), cookies = shop.bookerCookies) =>
    send(app, 'post', '/session/end', { clientId, endedAt }, cookies);
  const openDays = () => prisma.trackingSession.count({ where: { userId: shop.booker.id, endedAt: null } });

  describe('starting and ending the day', () => {
    it('starts a day once, however often it is sent', async () => {
      const body = { clientId: randomUUID(), startedAt: minutesAgo(5) };
      const first = await start(body).expect(201);
      const again = await start(body).expect(200);
      expect(again.body.data.session.id).toBe(first.body.data.session.id);
      expect(Math.abs(Date.now() - Date.parse(first.body.data.serverTime))).toBeLessThan(60_000);
      expect(await prisma.trackingSession.count()).toBe(1);
    });

    it('closes a day left open when a new one starts', async () => {
      const old = (await start({ startedAt: minutesAgo(90) }).expect(201)).body.data.session;
      await prisma.locationPoint.create({
        data: { id: randomUUID(), sessionId: old.id, latitude: 31.5, longitude: 74.3, accuracy: 5, recordedAt: minutesAgo(60) },
      });
      await start().expect(201);
      const closed = await prisma.trackingSession.findUniqueOrThrow({ where: { id: old.id }, include: { points: true } });
      expect(closed.endReason).toBe('REPLACED');
      expect(closed.endedAt).toEqual(closed.points[0]?.recordedAt);
      expect(await openDays()).toBe(1);
    });

    it('survives two starts at the same moment', async () => {
      const answers = await Promise.all([start(), start()]);
      expect(answers.map((answer) => answer.status)).toEqual([201, 201]);
      expect(await openDays()).toBe(1);
    });

    it('survives the same start arriving twice at once', async () => {
      const body = { clientId: randomUUID(), startedAt: minutesAgo(5) };
      const answers = await Promise.all([start(body), start(body)]);
      expect(answers.map((answer) => answer.status).sort()).toEqual([200, 201]);
      expect(await prisma.trackingSession.count()).toBe(1);
    });

    it('never starts in the future', async () => {
      const { session } = (await start({ startedAt: minutesAgo(-60) }).expect(201)).body.data;
      expect(Date.parse(session.startedAt)).toBeLessThanOrEqual(Date.now());
    });

    it('ends a day once', async () => {
      const { clientId } = (await start().expect(201)).body.data.session;
      const first = (await end(clientId, minutesAgo(2)).expect(200)).body.data.session;
      const again = (await end(clientId, minutesAgo(0)).expect(200)).body.data.session;
      expect(first.endReason).toBe('USER');
      expect(again.endedAt).toBe(first.endedAt);
      expect(await openDays()).toBe(0);
    });

    it('never ends a day before it began', async () => {
      const { clientId, startedAt } = (await start().expect(201)).body.data.session;
      const ended = (await end(clientId, minutesAgo(30)).expect(200)).body.data.session;
      expect(ended.endedAt).toBe(startedAt);
    });

    it('keeps one person’s day from another', async () => {
      const { clientId } = (await start().expect(201)).body.data.session;
      await end(clientId, minutesAgo(0), shop.otherCookies).expect(404);
      await start({ clientId }, shop.otherCookies).expect(409);
      expect(await openDays()).toBe(1);
    });

    it('ignores a user id sent by the phone', async () => {
      const { id } = (await start({ userId: shop.other.id }).expect(201)).body.data.session;
      expect((await prisma.trackingSession.findUniqueOrThrow({ where: { id } })).userId).toBe(shop.booker.id);
    });

    it('is for order bookers only', async () => {
      await start({}, shop.staffCookies).expect(403);
      await request(app).post('/api/gps/session/start').send({}).expect(401);
    });

    it('clears the points of days over 90 days old when a day starts, keeping the day and its distance', async () => {
      const dayFrom = (daysBack: number, endedAt: Date | null) =>
        prisma.trackingSession.create({
          data: {
            userId: shop.other.id,
            clientId: randomUUID(),
            startedAt: daysAgo(daysBack),
            endedAt,
            endReason: endedAt ? 'USER' : null,
            points: {
              create: [31.5, 31.501].map((latitude, minute) => ({
                id: randomUUID(),
                latitude,
                longitude: 74.3,
                accuracy: 5,
                recordedAt: new Date(daysAgo(daysBack).getTime() + minute * 60_000),
              })),
            },
          },
        });
      // One of them nobody ever ended.
      const old = [await dayFrom(95, daysAgo(95)), await dayFrom(91, null)];
      const recent = await dayFrom(89, daysAgo(89));

      await start().expect(201);
      await start().expect(201);
      const after = async (id: string) => prisma.trackingSession.findUniqueOrThrow({ where: { id }, include: { points: true } });
      for (const { id } of old) expect(await after(id)).toMatchObject({ distanceMetres: 111, points: [] });
      expect((await after(recent.id)).points).toHaveLength(2);
    });
  });

  describe('the route', () => {
    let day: string;

    beforeEach(async () => {
      day = (await start({ startedAt: minutesAgo(60) }).expect(201)).body.data.session.clientId;
    });

    /** A point some minutes ago, somewhere in Lahore. */
    const point = (minutes: number, overrides: Record<string, unknown> = {}) => ({
      id: randomUUID(),
      latitude: 31.5,
      longitude: 74.3,
      accuracy: 8,
      recordedAt: minutesAgo(minutes),
      speed: 4.5,
      heading: 90,
      altitude: 210,
      battery: 71,
      ...overrides,
    });
    const batch = (points: object[], cookies = shop.bookerCookies, sessionClientId = day) =>
      send(app, 'post', '/location/batch', { sessionClientId, points }, cookies);
    const history = (date: string, cookies = shop.bookerCookies) => read(app, `/my-history?date=${date}`, cookies);
    /** The shop's calendar date: Asia/Karachi is five hours ahead all year. */
    const shopDate = (instant: string | Date) =>
      new Date(new Date(instant).getTime() + 5 * 3_600_000).toISOString().slice(0, 10);

    it('saves a batch, and a repeat adds nothing', async () => {
      const points = [point(4), point(3), point(2)];
      const ids = points.map(({ id }) => id);
      const first = (await batch(points).expect(200)).body.data;
      expect(first).toMatchObject({ saved: ids, repeated: [], refused: [] });
      expect(first.serverTime).toBeTruthy();
      expect((await batch(points).expect(200)).body.data).toMatchObject({ saved: [], repeated: ids, refused: [] });
      expect(await prisma.locationPoint.count()).toBe(3);
    });

    it('keeps the good points beside a bad one', async () => {
      const good = point(3, { heading: -1, speed: -1, battery: undefined, altitude: 'high' });
      const bad = point(2, { latitude: 95 });
      const vague = point(1, { accuracy: 400 });
      const unmeasured = point(1, { accuracy: null });
      const { data } = (await batch([good, bad, vague, unmeasured]).expect(200)).body;
      expect(data).toMatchObject({
        saved: [good.id],
        refused: [
          { id: bad.id, reason: 'BAD_COORDINATES' },
          { id: vague.id, reason: 'POOR_ACCURACY' },
          { id: unmeasured.id, reason: 'POOR_ACCURACY' },
        ],
      });
      expect(await prisma.locationPoint.findUniqueOrThrow({ where: { id: good.id } })).toMatchObject({
        heading: null,
        speed: null,
        battery: null,
        altitude: null,
        mocked: false,
      });
    });

    it('keeps every reading, and says when a position came from another app', async () => {
      const sent = point(2, { mocked: true });
      await batch([sent]).expect(200);
      expect(await prisma.locationPoint.findUniqueOrThrow({ where: { id: sent.id } })).toMatchObject({
        latitude: 31.5,
        longitude: 74.3,
        accuracy: 8,
        speed: 4.5,
        heading: 90,
        altitude: 210,
        battery: 71,
        mocked: true,
        recordedAt: new Date(sent.recordedAt),
      });
    });

    it('counts a point listed twice in one batch once', async () => {
      const twice = point(2);
      expect((await batch([twice, twice]).expect(200)).body.data).toMatchObject({ saved: [twice.id], refused: [] });
      expect(await prisma.locationPoint.count()).toBe(1);
    });

    it('stores a batch arriving twice at once only once', async () => {
      const points = [point(4), point(3)];
      const answers = await Promise.all([batch(points), batch(points)]);
      expect(answers.map(({ status }) => status)).toEqual([200, 200]);
      expect(await prisma.locationPoint.count()).toBe(2);
    });

    it('says when the phone’s clock is ahead', async () => {
      const ahead = point(-30);
      const { data } = (await batch([ahead]).expect(200)).body;
      expect(data.refused).toEqual([{ id: ahead.id, reason: 'FUTURE_TIME' }]);
      expect(Math.abs(Date.now() - Date.parse(data.serverTime))).toBeLessThan(60_000);
    });

    it('takes late points after the day ended, and counts them', async () => {
      await end(day).expect(200);
      await batch([point(30), point(29, { latitude: 31.501 })]).expect(200);
      expect((await history(shopDate(minutesAgo(60))).expect(200)).body.data).toMatchObject({ distanceMetres: 111 });
    });

    it('does not lose the good points beside one that is not even a number', async () => {
      const good = point(3);
      const noPlace = point(2, { latitude: null });
      const noTime = point(2, { recordedAt: 'soon' });
      const oddAccuracy = point(2, { accuracy: 'fine' });
      const { data } = (await batch([noPlace, noTime, good, oddAccuracy]).expect(200)).body;
      expect(data).toMatchObject({
        saved: [good.id],
        refused: [
          { id: noPlace.id, reason: 'BAD_COORDINATES' },
          { id: noTime.id, reason: 'BAD_TIME' },
          { id: oddAccuracy.id, reason: 'POOR_ACCURACY' },
        ],
      });
    });

    describe('when a day arrives late or out of order', () => {
      const HOUR = 60;
      const stored = (clientId: string) => prisma.trackingSession.findUniqueOrThrow({ where: { clientId } });
      /** Yesterday: started, nobody ended it, and only its first point reached the server. */
      const forgottenDay = async () => {
        const clientId = randomUUID();
        await start({ clientId, startedAt: minutesAgo(30 * HOUR) }).expect(201);
        await batch([point(29 * HOUR)], shop.bookerCookies, clientId).expect(200);
        return clientId;
      };

      it('keeps the rest of a forgotten day that arrives after the next one started', async () => {
        const yesterday = await forgottenDay();
        await start({ startedAt: minutesAgo(5) }).expect(201);
        expect((await stored(yesterday)).endReason).toBe('REPLACED');

        const rest = [point(28 * HOUR), point(22 * HOUR)];
        expect((await batch(rest, shop.bookerCookies, yesterday).expect(200)).body.data.refused).toEqual([]);
        expect((await stored(yesterday)).endedAt).toEqual(new Date(rest[1]?.recordedAt ?? 0));
      });

      it('takes the real end of a day that had been closed for them', async () => {
        const yesterday = await forgottenDay();
        await start({ startedAt: minutesAgo(5) }).expect(201);
        const endedAt = minutesAgo(21 * HOUR);
        expect((await end(yesterday, endedAt).expect(200)).body.data.session).toMatchObject({ endedAt, endReason: 'USER' });
        // And from then on it is settled.
        expect((await end(yesterday, minutesAgo(20 * HOUR)).expect(200)).body.data.session.endedAt).toBe(endedAt);
        const after = point(20 * HOUR);
        expect((await batch([after], shop.bookerCookies, yesterday).expect(200)).body.data.refused).toEqual([
          { id: after.id, reason: 'OUTSIDE_SESSION' },
        ]);
      });

      it('never lets a forgotten day run into the next one, or past 16 hours', async () => {
        const yesterday = await forgottenDay();
        const nextStart = minutesAgo(20 * HOUR);
        await start({ startedAt: nextStart }).expect(201);
        const during = point(19 * HOUR);
        expect((await batch([during], shop.bookerCookies, yesterday).expect(200)).body.data.refused).toEqual([
          { id: during.id, reason: 'OUTSIDE_SESSION' },
        ]);
        expect((await end(yesterday, minutesAgo(HOUR)).expect(200)).body.data.session.endedAt).toBe(nextStart);
      });

      it('does not close today when an older day arrives after it', async () => {
        const late = randomUUID();
        const startedAt = minutesAgo(30 * HOUR);
        const answer = await start({ clientId: late, startedAt }).expect(201);
        expect(answer.body.data.session).toMatchObject({ startedAt, endReason: 'REPLACED' });
        expect((await stored(day)).endedAt).toBeNull();

        // Both days go on taking their own points and ends.
        expect((await batch([point(1)]).expect(200)).body.data.refused).toEqual([]);
        expect((await batch([point(25 * HOUR)], shop.bookerCookies, late).expect(200)).body.data.refused).toEqual([]);
        const endedAt = minutesAgo(22 * HOUR);
        expect((await end(late, endedAt).expect(200)).body.data.session).toMatchObject({ endedAt, endReason: 'USER' });
        expect((await end(day).expect(200)).body.data.session.endReason).toBe('USER');
      });
    });

    it('refuses points for another person’s day', async () => {
      await batch([point(2)], shop.otherCookies).expect(404);
      expect(await prisma.locationPoint.count()).toBe(0);
    });

    it('takes 200 points and no more', async () => {
      const many = (count: number) => Array.from({ length: count }, (_, index) => point(50 - index / 10));
      expect((await batch(many(201)).expect(422)).body.error.code).toBe('VALIDATION_ERROR');
      expect((await batch(many(200)).expect(200)).body.data.saved).toHaveLength(200);
    });

    it('shows my last location, and nobody else’s', async () => {
      const last = point(1, { latitude: 31.52 });
      await batch([last, point(9)]).expect(200);
      expect((await read(app, '/my-location', shop.bookerCookies).expect(200)).body.data).toEqual({
        latitude: 31.52,
        longitude: 74.3,
        accuracy: 8,
        recordedAt: last.recordedAt,
      });
      expect((await read(app, '/my-location', shop.otherCookies).expect(200)).body.data).toBeNull();
    });

    it('shows my day with its route, distance and gaps, and nobody else’s', async () => {
      const points = [point(40), point(39, { latitude: 31.501 }), point(10, { latitude: 31.51 })];
      await batch(points.toReversed()).expect(200);
      const date = shopDate(minutesAgo(60));

      const { data } = (await history(date).expect(200)).body;
      expect(data).toMatchObject({ date, distanceMetres: 111, visits: [] });
      expect(data.sessions).toHaveLength(1);
      expect(data.sessions[0]).toMatchObject({
        clientId: day,
        endedAt: null,
        distanceMetres: 111,
        gaps: [
          { from: data.sessions[0].startedAt, to: points[0]?.recordedAt },
          { from: points[1]?.recordedAt, to: points[2]?.recordedAt },
        ],
      });
      expect(data.points.map((row: { recordedAt: string }) => row.recordedAt)).toEqual(points.map((row) => row.recordedAt));

      expect((await history(date, shop.otherCookies).expect(200)).body.data).toMatchObject({ sessions: [], points: [], distanceMetres: 0 });
    });

    it('puts a day on the shop’s date, not the UTC one', async () => {
      const utcDay = daysAgo(2).toISOString().slice(0, 10);
      const startedAt = `${utcDay}T19:30:00.000Z`;
      await prisma.trackingSession.create({
        data: { clientId: randomUUID(), userId: shop.booker.id, startedAt, endedAt: startedAt, endReason: 'USER', distanceMetres: 900 },
      });
      expect(shopDate(startedAt)).not.toBe(utcDay);
      expect((await history(shopDate(startedAt)).expect(200)).body.data).toMatchObject({ distanceMetres: 900 });
      expect((await history(utcDay).expect(200)).body.data.sessions).toEqual([]);
    });

    it('asks for a proper date', async () => {
      await history('yesterday').expect(422);
    });
  });
});
