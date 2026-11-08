import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import {
  SKIP_REASON,
  createBusinessRecord,
  createTestUser,
  databaseAvailable,
  migrateTestDatabase,
  resetDatabase,
  signIn,
  testApp,
} from '../helpers/database.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/**
 * The recovery rules: when a customer counts as late, when the second reminder goes
 * out, how often after that, how many in all, and when the account becomes a warning.
 *
 * The ranges are checked per field; the rules that tie two fields together are
 * checked on the merged values, so a save that sends only one of them cannot slip a
 * contradiction past them.
 */
suite('recovery settings', () => {
  let app: Express;
  let adminCookies: string[];
  let staffCookies: string[];

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });

  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    adminCookies = await signIn(app, await createTestUser({ name: 'Owner', role: 'administrator' }));
    staffCookies = await signIn(app, await createTestUser({ role: 'staff' }));
  });

  const get = (cookies = adminCookies) => request(app).get('/api/recovery-settings').set('Cookie', cookies);
  const put = (body: Record<string, unknown>, cookies = adminCookies) =>
    request(app).put('/api/recovery-settings').set('Cookie', cookies).send(body);

  it('returns the defaults when nothing has been saved', async () => {
    const response = await get().expect(200);
    expect(response.body.data).toEqual({
      agreedDays: 7,
      reminder2Day: 15,
      repeatEveryDays: 4,
      maxReminders: 6,
      warningDay: 21,
      updatedAt: null,
      updatedByName: null,
    });
  });

  it('saves a change and records who made it', async () => {
    const response = await put({ repeatEveryDays: 5 }).expect(200);
    expect(response.body.data).toMatchObject({ repeatEveryDays: 5, agreedDays: 7, updatedByName: 'Owner' });
    expect(response.body.data.updatedAt).toEqual(expect.any(String));

    // It was stored, not just echoed: a fresh read sees it, and the untouched fields keep their values.
    const reread = await get().expect(200);
    expect(reread.body.data).toMatchObject({ repeatEveryDays: 5, reminder2Day: 15, maxReminders: 6, updatedByName: 'Owner' });
  });

  it('saves several fields at once and keeps them across a later partial save', async () => {
    await put({ agreedDays: 10, reminder2Day: 20, warningDay: 30, maxReminders: 8 }).expect(200);
    await put({ repeatEveryDays: 3 }).expect(200);

    const response = await get().expect(200);
    expect(response.body.data).toMatchObject({
      agreedDays: 10,
      reminder2Day: 20,
      repeatEveryDays: 3,
      maxReminders: 8,
      warningDay: 30,
    });
  });

  it('checks cross-field rules against the merged values', async () => {
    // Only agreedDays is sent; reminder2Day is still 15 in the database, so 20 would leave it before the agreed days end.
    const first = await put({ agreedDays: 20 }).expect(422);
    expect(first.body.error.details.fieldErrors.reminder2Day).toEqual([
      'Reminder 2 must come at least two days after the agreed days, and by day 90.',
    ]);

    // Only warningDay is sent; it must come after the agreed days (7).
    const second = await put({ warningDay: 7 }).expect(422);
    expect(second.body.error.details.fieldErrors.warningDay).toEqual([
      'Warning must come after the agreed days, and by day 120.',
    ]);

    // Neither refused save changed anything.
    const reread = await get().expect(200);
    expect(reread.body.data).toMatchObject({ agreedDays: 7, reminder2Day: 15, warningDay: 21, updatedAt: null });
  });

  it('accepts the boundaries of the cross-field rules and refuses one step beyond', async () => {
    // Reminder 2 exactly two days after the agreed days is allowed; one day after is not.
    await put({ agreedDays: 13 }).expect(200);
    const tooClose = await put({ agreedDays: 14 }).expect(422);
    expect(tooClose.body.error.details.fieldErrors).toHaveProperty('reminder2Day');

    // Warning exactly one day after the agreed days is allowed; the same day is not.
    await put({ agreedDays: 5, warningDay: 6 }).expect(200);
    await put({ warningDay: 5 }).expect(422);
  });

  it('reports every broken rule in one response', async () => {
    const response = await put({ agreedDays: 30 }).expect(422);
    // reminder2Day (15) and warningDay (21) both fall at or before the new agreed days.
    expect(Object.keys(response.body.error.details.fieldErrors).sort()).toEqual(['reminder2Day', 'warningDay']);
  });

  it('refuses out-of-range values with the field copy', async () => {
    const cases: Array<[Record<string, unknown>, string, string]> = [
      [{ agreedDays: 0 }, 'agreedDays', 'Choose between 1 and 60 days.'],
      [{ agreedDays: 61 }, 'agreedDays', 'Choose between 1 and 60 days.'],
      [{ reminder2Day: 91 }, 'reminder2Day', 'Reminder 2 must come at least two days after the agreed days, and by day 90.'],
      [{ repeatEveryDays: 0 }, 'repeatEveryDays', 'Choose between 1 and 30 days.'],
      [{ repeatEveryDays: 31 }, 'repeatEveryDays', 'Choose between 1 and 30 days.'],
      [{ maxReminders: 1 }, 'maxReminders', 'Choose between 2 and 20 reminders.'],
      [{ maxReminders: 21 }, 'maxReminders', 'Choose between 2 and 20 reminders.'],
      [{ warningDay: 121 }, 'warningDay', 'Warning must come after the agreed days, and by day 120.'],
      // Not whole numbers, or not numbers at all, get the same copy rather than a type error.
      [{ agreedDays: 7.5 }, 'agreedDays', 'Choose between 1 and 60 days.'],
      [{ maxReminders: '6' }, 'maxReminders', 'Choose between 2 and 20 reminders.'],
    ];

    for (const [body, field, message] of cases) {
      const response = await put(body).expect(422);
      expect(response.body.error.details.fieldErrors[field], JSON.stringify(body)).toEqual([message]);
    }
  });

  it('lets any signed-in user read and only business.manage write', async () => {
    await get(staffCookies).expect(200);
    await put({ repeatEveryDays: 5 }, staffCookies).expect(403);

    // A refused write changed nothing.
    const response = await get().expect(200);
    expect(response.body.data).toMatchObject({ repeatEveryDays: 4, updatedAt: null });
  });

  it('refuses a request that is not signed in', async () => {
    await request(app).get('/api/recovery-settings').expect(401);
    await request(app).put('/api/recovery-settings').send({ repeatEveryDays: 5 }).expect(401);
  });

  it('refuses an empty change', async () => {
    await put({}).expect(422);
  });
});
