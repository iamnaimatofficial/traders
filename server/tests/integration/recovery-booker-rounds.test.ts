import type { Express } from 'express';
import request from 'supertest';
import { RouteDay } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import {
  SKIP_REASON,
  createBusinessRecord,
  createTestUser,
  databaseAvailable,
  migrateTestDatabase,
  resetDatabase,
  roleIdBySlug,
  signIn,
  testApp,
} from '../helpers/database.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/**
 * An order booker with several rounds, pulling a challan.
 *
 * A booker is confined to the rounds they work. When they also pick a day, or
 * name some of those rounds, the two narrowings have to be applied together:
 * naming one of your six rounds must give that round, not "not found" and not
 * all six.
 */
suite('a booker with several rounds pulling a challan', () => {
  let app: Express;
  let adminCookies: string[];
  let cookies: string[];
  let monday: string;
  let tuesday: string;
  let friday: string;
  let notMine: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });

  afterAll(() => prisma.$disconnect());

  const createArea = async (name: string, routeDay: RouteDay): Promise<string> => {
    const response = await request(app)
      .post('/api/recovery-areas')
      .set('Cookie', adminCookies)
      .send({ name, routeDay })
      .expect(201);
    return response.body.data.id as string;
  };

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    adminCookies = await signIn(app, await createTestUser({ name: 'Owner', role: 'administrator' }));

    monday = await createArea('Iqbal Town', RouteDay.MONDAY);
    tuesday = await createArea('Model Town', RouteDay.TUESDAY);
    friday = await createArea('Cantt Bazaar', RouteDay.FRIDAY);
    notMine = await createArea('Satellite Town', RouteDay.MONDAY);

    const email = 'imran@naimat.test';
    await request(app)
      .post('/api/users')
      .set('Cookie', adminCookies)
      .send({
        name: 'Imran Yousaf',
        phone: '+923001000001',
        email,
        password: 'CorrectHorse1!',
        salary: '45000',
        roleId: await roleIdBySlug('order-booker'),
        routeIds: [monday, tuesday, friday],
      })
      .expect(201);
    cookies = await signIn(app, { email, password: 'CorrectHorse1!' });
  });

  const names = (response: { body: { data: { sheets: { area: { name: string } }[] } } }) =>
    response.body.data.sheets.map((sheet) => sheet.area.name);

  const challan = (query: string) => request(app).get(`/api/recovery/challan?${query}`).set('Cookie', cookies);

  it('gives every round they work, in the order the week is walked, when nothing is chosen', async () => {
    expect(names(await challan('').expect(200))).toEqual(['Iqbal Town', 'Model Town', 'Cantt Bazaar']);
  });

  it('gives the rounds on the day they choose', async () => {
    expect(names(await challan('routeDays=MONDAY').expect(200))).toEqual(['Iqbal Town']);
  });

  it('gives the one round they name, out of several they work', async () => {
    expect(names(await challan(`areaIds=${monday}`).expect(200))).toEqual(['Iqbal Town']);
  });

  it('gives exactly the rounds they name', async () => {
    expect(names(await challan(`areaIds=${monday},${friday}`).expect(200))).toEqual(['Iqbal Town', 'Cantt Bazaar']);
  });

  it('gives a named round on its day, as the day and round pickers send them together', async () => {
    expect(names(await challan(`routeDays=MONDAY&areaIds=${monday}`).expect(200))).toEqual(['Iqbal Town']);
  });

  it('gives nothing, not an error, for a round named on a day it is not walked', async () => {
    expect(names(await challan(`routeDays=TUESDAY&areaIds=${monday}`).expect(200))).toEqual([]);
  });

  it('gives nothing, not an error, for a day they have no round on', async () => {
    expect(names(await challan('routeDays=THURSDAY').expect(200))).toEqual([]);
  });

  it('still refuses a round they do not work, even beside one they do', async () => {
    await challan(`areaIds=${notMine}`).expect(404);
    await challan(`areaIds=${monday},${notMine}`).expect(404);
    await challan(`routeDays=MONDAY&areaIds=${notMine}`).expect(404);
  });

  it('prints the same selections as a PDF', async () => {
    for (const query of [`areaIds=${monday}`, 'routeDays=MONDAY', `routeDays=MONDAY&areaIds=${monday}`]) {
      const response = await request(app).get(`/api/recovery/challan/pdf?${query}`).set('Cookie', cookies).expect(200);
      expect(response.headers['content-type']).toMatch(/pdf/);
    }
  });

  it('prints a day they have no round on as a PDF rather than failing', async () => {
    const response = await request(app).get('/api/recovery/challan/pdf?routeDays=THURSDAY').set('Cookie', cookies);
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/pdf/);
  });
});
