import type { Express } from 'express';
import request from 'supertest';
import { RouteDay } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { PERMISSIONS } from '../../src/modules/roles/permissions.js';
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
import { createCategoryRecord, createCustomerTypeRecord, createProductRecord } from '../helpers/master-data.js';
import { getCharts } from '../../src/modules/dashboard/dashboard.service.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/**
 * Order bookers: route assignment, and the booker recorded on a sale.
 *
 * The rule these tests exist to hold is the one that is easy to get wrong and
 * expensive to discover late: an invoice's order booker is a snapshot taken
 * when the sale was posted, while a challan's is read live from the current
 * assignment. Reassigning a round tomorrow must therefore change tomorrow's
 * sheet and leave yesterday's invoice exactly as it was.
 */
suite('order bookers and area routes', () => {
  let app: Express;
  let adminCookies: string[];
  let bookerRoleId: string;
  let staffRoleId: string;
  let typeId: string;
  let riceId: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });

  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    adminCookies = await signIn(app, await createTestUser({ name: 'Owner', role: 'administrator' }));
    bookerRoleId = await roleIdBySlug('order-booker');
    staffRoleId = await roleIdBySlug('staff');

    typeId = (await createCustomerTypeRecord({ name: 'Regular' })).id;
    const categoryId = (await createCategoryRecord({ name: 'Grains' })).id;
    riceId = (await createProductRecord(categoryId, { name: 'Basmati Rice 5kg', sku: 'RICE-5KG' })).id;
  });

  const createArea = async (name: string, routeDay: RouteDay = RouteDay.MONDAY): Promise<string> => {
    const response = await request(app)
      .post('/api/recovery-areas')
      .set('Cookie', adminCookies)
      .send({ name, routeDay })
      .expect(201);
    return response.body.data.id as string;
  };

  /** Unique per booker, so each one has a usable sign-in identifier. */
  let nextPhone = 3001000000;

  const createBooker = async (name: string, routeIds: string[] = []) => {
    const email = `${name.toLowerCase().replace(/\W+/g, '.')}@naimat.test`;
    const phone = `+92${nextPhone++}`;
    const response = await request(app)
      .post('/api/users')
      .set('Cookie', adminCookies)
      .send({
        name,
        phone,
        email,
        password: 'CorrectHorse1!',
        salary: '45000',
        roleId: bookerRoleId,
        routeIds,
      })
      .expect(201);
    return { ...response.body.data, email, password: 'CorrectHorse1!' };
  };

  /** Out of the box a booker only books; a business may still give the role more. */
  const letBookers = (permission: string) =>
    prisma.rolePermission.create({ data: { roleId: bookerRoleId, permission } });

  const createCustomer = async (name: string, areaId: string | null, openingBalance = '0') => {
    const response = await request(app)
      .post('/api/customers')
      .set('Cookie', adminCookies)
      .send({ name, typeId, areaId, openingBalance })
      .expect(201);
    return response.body.data.id as string;
  };

  describe('route assignment', () => {
    it('assigns rounds when the user is created and returns them on the record', async () => {
      const iqbal = await createArea('Iqbal Town');
      const cantt = await createArea('Cantt Bazaar', RouteDay.FRIDAY);

      const booker = await createBooker('Imran Yousaf', [iqbal, cantt]);

      expect(booker.canBookOrders).toBe(true);
      expect((booker.routes as { name: string }[]).map((route) => route.name).sort()).toEqual([
        'Cantt Bazaar',
        'Iqbal Town',
      ]);
    });

    it('refuses routes for a role that cannot book orders', async () => {
      const iqbal = await createArea('Iqbal Town');

      const response = await request(app)
        .post('/api/users')
        .set('Cookie', adminCookies)
        .send({
          name: 'Sara Iqbal',
          phone: '03009998877',
          email: 'sara@naimat.test',
          password: 'CorrectHorse1!',
          salary: '45000',
          roleId: staffRoleId,
          routeIds: [iqbal],
        })
        .expect(422);

      expect(Object.keys(response.body.error.details.fieldErrors)).toContain('routeIds');
    });

    it('lets two bookers work the same round', async () => {
      // A bazaar street divided between two bookers, each calling on their own
      // shops along it, is one area with both of them on it. Refusing the
      // second assignment — which the model used to do — made an ordinary
      // arrangement impossible to record.
      const iqbal = await createArea('Iqbal Town');
      const imran = await createBooker('Imran Yousaf', [iqbal]);
      const zubair = await createBooker('Zubair Ali', [iqbal]);

      expect((imran.routes as { id: string }[]).map((route) => route.id)).toEqual([iqbal]);
      expect((zubair.routes as { id: string }[]).map((route) => route.id)).toEqual([iqbal]);
      expect(await prisma.userRoute.count({ where: { areaId: iqbal } })).toBe(2);
    });

    it('takes a round off one booker without disturbing the other', async () => {
      const iqbal = await createArea('Iqbal Town');
      const imran = await createBooker('Imran Yousaf', [iqbal]);
      const zubair = await createBooker('Zubair Ali', [iqbal]);

      await request(app)
        .patch(`/api/users/${imran.id}`)
        .set('Cookie', adminCookies)
        .send({ routeIds: [] })
        .expect(200);

      expect(await prisma.userRoute.count({ where: { areaId: iqbal } })).toBe(1);
      expect(await prisma.userRoute.count({ where: { userId: zubair.id, areaId: iqbal } })).toBe(1);
    });

    it('holds a round once per booker, however many times it is sent', async () => {
      // The composite key is what survives from the old model, and it is the
      // half worth keeping: sharing a round is fine, holding it twice is not.
      const iqbal = await createArea('Iqbal Town');
      const imran = await createBooker('Imran Yousaf', [iqbal]);

      await request(app)
        .patch(`/api/users/${imran.id}`)
        .set('Cookie', adminCookies)
        .send({ routeIds: [iqbal, iqbal] })
        .expect(200);

      expect(await prisma.userRoute.count({ where: { userId: imran.id, areaId: iqbal } })).toBe(1);
    });

    it('gives up a booker’s rounds when they move to a role that cannot book', async () => {
      const iqbal = await createArea('Iqbal Town');
      const imran = await createBooker('Imran Yousaf', [iqbal]);

      const moved = await request(app)
        .patch(`/api/users/${imran.id}`)
        .set('Cookie', adminCookies)
        .send({ roleId: staffRoleId })
        .expect(200);

      expect(moved.body.data.canBookOrders).toBe(false);
      expect(moved.body.data.routes).toEqual([]);
      expect(await prisma.userRoute.count({ where: { userId: imran.id } })).toBe(0);
    });

    it('refuses a round that does not exist or has been retired', async () => {
      const retired = await createArea('Old Town');
      await request(app)
        .patch(`/api/recovery-areas/${retired}`)
        .set('Cookie', adminCookies)
        .send({ active: false })
        .expect(200);

      await request(app)
        .post('/api/users')
        .set('Cookie', adminCookies)
        .send({
          name: 'Imran Yousaf',
          phone: '03006665544',
          email: 'imran@naimat.test',
          password: 'CorrectHorse1!',
          salary: '45000',
          roleId: bookerRoleId,
          routeIds: [retired],
        })
        .expect(422);
    });

    it('works for a role a business invented, not only the seeded Order Booker', async () => {
      // The whole point of `orders.book` being a permission: the field role can
      // be called anything.
      const field = await request(app)
        .post('/api/roles')
        .set('Cookie', adminCookies)
        .send({
          name: 'Van Salesman',
          permissions: [PERMISSIONS.ORDERS_BOOK, PERMISSIONS.INVOICES_VIEW, PERMISSIONS.INVOICES_CREATE],
        })
        .expect(201);

      const iqbal = await createArea('Iqbal Town');
      const response = await request(app)
        .post('/api/users')
        .set('Cookie', adminCookies)
        .send({
          name: 'Kashif Raza',
          phone: '03007778899',
          email: 'kashif@naimat.test',
          password: 'CorrectHorse1!',
          salary: '45000',
          roleId: field.body.data.id,
          routeIds: [iqbal],
        })
        .expect(201);

      expect(response.body.data.canBookOrders).toBe(true);
      expect(response.body.data.routes).toHaveLength(1);
    });
  });

  describe('the order booker on an invoice', () => {
    const sell = (cookies: string[], customerId: string, body: Record<string, unknown> = {}) =>
      request(app)
        .post('/api/invoices')
        .set('Cookie', cookies)
        .send({
          customerId,
          items: [{ productId: riceId, quantity: '1', unitPrice: '2200' }],
          paidAmount: '0',
          ...body,
        });

    beforeEach(async () => {
      await letBookers(PERMISSIONS.INVOICES_CREATE);
      await request(app)
        .post('/api/stock/movements')
        .set('Cookie', adminCookies)
        .send({ productId: riceId, movementType: 'OPENING', quantity: '100' })
        .expect(201);
    });

    it('credits the booker who posted the sale, without being told to', async () => {
      const iqbal = await createArea('Iqbal Town');
      const imran = await createBooker('Imran Yousaf', [iqbal]);
      const cookies = await signIn(app, imran);

      const customerId = await createCustomer('Ali Traders', iqbal);
      const response = await sell(cookies, customerId).expect(201);

      expect(response.body.data.invoice).toMatchObject({
        orderBookerId: imran.id,
        orderBookerName: 'Imran Yousaf',
      });
    });

    it('records no booker for a counter sale, rather than inventing one', async () => {
      const customerId = await createCustomer('Walk-in', null);
      const response = await sell(adminCookies, customerId).expect(201);

      // The administrator holds every permission, `orders.book` included, but
      // works no round — so this is a counter sale with no booker. Null, not a
      // placeholder: the document hides the field entirely.
      expect(response.body.data.invoice.orderBookerId).toBeNull();
      expect(response.body.data.invoice.orderBookerName).toBeNull();
    });

    it('lets the office name the booker who took the order in the field', async () => {
      const iqbal = await createArea('Iqbal Town');
      const imran = await createBooker('Imran Yousaf', [iqbal]);
      const customerId = await createCustomer('Ali Traders', iqbal);

      const response = await sell(adminCookies, customerId, { orderBookerId: imran.id }).expect(201);
      expect(response.body.data.invoice.orderBookerName).toBe('Imran Yousaf');
    });

    it('refuses to credit somebody whose role cannot book orders', async () => {
      const sara = await createTestUser({ name: 'Sara Iqbal', role: 'staff' });
      const customerId = await createCustomer('Ali Traders', null);

      const response = await sell(adminCookies, customerId, { orderBookerId: sara.id }).expect(422);
      expect(Object.keys(response.body.error.details.fieldErrors)).toContain('orderBookerId');
    });

    it('keeps the booker on an old invoice when the route is reassigned', async () => {
      // The requirement in one test: route assignment is not the source of
      // truth for who sold something, so moving a round rewrites nothing.
      const iqbal = await createArea('Iqbal Town');
      const imran = await createBooker('Imran Yousaf', [iqbal]);
      const customerId = await createCustomer('Ali Traders', iqbal);

      const sale = await sell(await signIn(app, imran), customerId).expect(201);
      const invoiceId = sale.body.data.invoice.id as string;

      // Imran gives up the round; Zubair takes it.
      await request(app).patch(`/api/users/${imran.id}`).set('Cookie', adminCookies).send({ routeIds: [] }).expect(200);
      const zubair = await createBooker('Zubair Ali', [iqbal]);

      const reread = await request(app).get(`/api/invoices/${invoiceId}`).set('Cookie', adminCookies).expect(200);
      expect(reread.body.data.orderBookerId).toBe(imran.id);
      expect(reread.body.data.orderBookerName).toBe('Imran Yousaf');
      expect(reread.body.data.orderBookerId).not.toBe(zubair.id);
    });

    it('keeps the booker on an old invoice when they leave the role entirely', async () => {
      const iqbal = await createArea('Iqbal Town');
      const imran = await createBooker('Imran Yousaf', [iqbal]);
      const customerId = await createCustomer('Ali Traders', iqbal);

      const sale = await sell(await signIn(app, imran), customerId).expect(201);

      await request(app)
        .patch(`/api/users/${imran.id}`)
        .set('Cookie', adminCookies)
        .send({ roleId: staffRoleId, active: false })
        .expect(200);

      const reread = await request(app)
        .get(`/api/invoices/${sale.body.data.invoice.id}`)
        .set('Cookie', adminCookies)
        .expect(200);
      expect(reread.body.data.orderBookerName).toBe('Imran Yousaf');
    });

    it('prints the booker on the invoice PDF only when there is one', async () => {
      const iqbal = await createArea('Iqbal Town');
      const imran = await createBooker('Imran Yousaf', [iqbal]);
      const booked = await sell(await signIn(app, imran), await createCustomer('Ali Traders', iqbal)).expect(201);
      const counter = await sell(adminCookies, await createCustomer('Walk-in', null)).expect(201);

      const withBooker = await request(app)
        .get(`/api/invoices/${booked.body.data.invoice.id}/pdf`)
        .set('Cookie', adminCookies)
        .expect(200);
      const without = await request(app)
        .get(`/api/invoices/${counter.body.data.invoice.id}/pdf`)
        .set('Cookie', adminCookies)
        .expect(200);

      // Both are real documents; the booked one carries one more field, which is
      // the only difference between two otherwise identical single-line sales.
      expect(withBooker.body.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      expect(without.body.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      expect(withBooker.body.byteLength).toBeGreaterThan(without.body.byteLength);
    });
  });

  describe('a booker works only their own rounds', () => {
    // Requirement: an order booker deals with the customers on the routes
    // assigned to them. The confinement is keyed on actually holding a route,
    // which is the same fact the invoice credit uses — so there is one concept
    // in the system rather than two that can disagree.

    it('lists only the customers on their own rounds', async () => {
      const iqbal = await createArea('Iqbal Town');
      const cantt = await createArea('Cantt Bazaar', RouteDay.FRIDAY);

      await createCustomer('Ali Traders', iqbal);
      await createCustomer('Hassan Mart', cantt);
      await createCustomer('Walk-in', null);

      const imran = await createBooker('Imran Yousaf', [iqbal]);
      const cookies = await signIn(app, imran);

      const response = await request(app).get('/api/customers').set('Cookie', cookies).expect(200);
      expect((response.body.data as { name: string }[]).map((row) => row.name)).toEqual(['Ali Traders']);

      // The administrator still sees the whole book.
      const all = await request(app).get('/api/customers').set('Cookie', adminCookies).expect(200);
      expect(all.body.data).toHaveLength(3);
    });

    it('hides a customer on somebody else’s round behind a 404, not a 403', async () => {
      const iqbal = await createArea('Iqbal Town');
      const cantt = await createArea('Cantt Bazaar', RouteDay.FRIDAY);
      const theirs = await createCustomer('Ali Traders', iqbal);
      const notTheirs = await createCustomer('Hassan Mart', cantt);

      const cookies = await signIn(app, await createBooker('Imran Yousaf', [iqbal]));

      await request(app).get(`/api/customers/${theirs}`).set('Cookie', cookies).expect(200);
      // A 403 would confirm the record exists, turning the endpoint into a
      // directory of the whole customer book.
      await request(app).get(`/api/customers/${notTheirs}`).set('Cookie', cookies).expect(404);
      // Editing is refused to a booker before any record is looked at, so the
      // answer is the same for every customer and gives nothing away.
      for (const id of [theirs, notTheirs]) {
        await request(app).patch(`/api/customers/${id}`).set('Cookie', cookies).send({ name: 'Renamed' }).expect(403);
      }
    });

    it('refuses to let a booker create a customer off their rounds', async () => {
      await letBookers(PERMISSIONS.CUSTOMERS_MANAGE);
      const iqbal = await createArea('Iqbal Town');
      const cantt = await createArea('Cantt Bazaar', RouteDay.FRIDAY);
      const cookies = await signIn(app, await createBooker('Imran Yousaf', [iqbal]));

      // Their own round: fine.
      await request(app)
        .post('/api/customers')
        .set('Cookie', cookies)
        .send({ name: 'New Shop', typeId, areaId: iqbal, openingBalance: '0' })
        .expect(201);

      // Somebody else's, and no round at all — a customer they could create and
      // then never see again.
      await request(app)
        .post('/api/customers')
        .set('Cookie', cookies)
        .send({ name: 'Elsewhere', typeId, areaId: cantt, openingBalance: '0' })
        .expect(422);
      await request(app)
        .post('/api/customers')
        .set('Cookie', cookies)
        .send({ name: 'Nowhere', typeId, areaId: null, openingBalance: '0' })
        .expect(422);
    });

    it('does not confine a booker who has not been given a round yet', async () => {
      // Confining them to the empty set would leave them staring at a customer
      // book with nothing in it and no way to tell why.
      const iqbal = await createArea('Iqbal Town');
      await createCustomer('Ali Traders', iqbal);

      const cookies = await signIn(app, await createBooker('Imran Yousaf'));
      const response = await request(app).get('/api/customers').set('Cookie', cookies).expect(200);
      expect(response.body.data).toHaveLength(1);
    });

    it('widens them again when the round is taken away', async () => {
      const iqbal = await createArea('Iqbal Town');
      const cantt = await createArea('Cantt Bazaar', RouteDay.FRIDAY);
      await createCustomer('Ali Traders', iqbal);
      await createCustomer('Hassan Mart', cantt);

      const imran = await createBooker('Imran Yousaf', [iqbal]);
      const cookies = await signIn(app, imran);
      expect((await request(app).get('/api/customers').set('Cookie', cookies).expect(200)).body.data).toHaveLength(1);

      await request(app).patch(`/api/users/${imran.id}`).set('Cookie', adminCookies).send({ routeIds: [] }).expect(200);

      const again = await signIn(app, imran);
      expect((await request(app).get('/api/customers').set('Cookie', again).expect(200)).body.data).toHaveLength(2);
    });

    it('offers only their own rounds in the area picker', async () => {
      const iqbal = await createArea('Iqbal Town');
      await createArea('Cantt Bazaar', RouteDay.FRIDAY);
      const cookies = await signIn(app, await createBooker('Imran Yousaf', [iqbal]));

      const mine = await request(app).get('/api/recovery-areas').set('Cookie', cookies).expect(200);
      expect((mine.body.data as { name: string }[]).map((row) => row.name)).toEqual(['Iqbal Town']);

      const all = await request(app).get('/api/recovery-areas').set('Cookie', adminCookies).expect(200);
      expect(all.body.data).toHaveLength(2);
    });

    it('refuses a challan for a round they do not work', async () => {
      const iqbal = await createArea('Iqbal Town');
      const cantt = await createArea('Cantt Bazaar', RouteDay.FRIDAY);
      const cookies = await signIn(app, await createBooker('Imran Yousaf', [iqbal]));

      await request(app).get(`/api/recovery/challan?areaIds=${iqbal}`).set('Cookie', cookies).expect(200);
      await request(app).get(`/api/recovery/challan?areaIds=${cantt}`).set('Cookie', cookies).expect(404);
      await request(app).get(`/api/recovery/challan/pdf?areaIds=${cantt}`).set('Cookie', cookies).expect(404);

      // The administrator can still pull either.
      await request(app).get(`/api/recovery/challan?areaIds=${cantt}`).set('Cookie', adminCookies).expect(200);
    });
  });

  describe('the order booker on a recovery challan', () => {
    it('names whoever works the round now, not whoever worked it before', async () => {
      const iqbal = await createArea('Iqbal Town');
      const imran = await createBooker('Imran Yousaf', [iqbal]);

      const first = await request(app)
        .get(`/api/recovery/challan?areaIds=${iqbal}`)
        .set('Cookie', adminCookies)
        .expect(200);
      expect(first.body.data.sheets[0].orderBookerNames).toEqual(['Imran Yousaf']);

      await request(app).patch(`/api/users/${imran.id}`).set('Cookie', adminCookies).send({ routeIds: [] }).expect(200);
      await createBooker('Zubair Ali', [iqbal]);

      const second = await request(app)
        .get(`/api/recovery/challan?areaIds=${iqbal}`)
        .set('Cookie', adminCookies)
        .expect(200);
      expect(second.body.data.sheets[0].orderBookerNames).toEqual(['Zubair Ali']);
    });

    it('reports no booker for an unassigned round', async () => {
      const cantt = await createArea('Cantt Bazaar', RouteDay.FRIDAY);

      const response = await request(app)
        .get(`/api/recovery/challan?areaIds=${cantt}`)
        .set('Cookie', adminCookies)
        .expect(200);

      expect(response.body.data.sheets[0].orderBookerNames).toEqual([]);
    });

    it('reports no booker when the assignee has been deactivated', async () => {
      // Their name on a sheet would be an instruction to send out somebody who
      // no longer works here.
      const iqbal = await createArea('Iqbal Town');
      const imran = await createBooker('Imran Yousaf', [iqbal]);

      await request(app).patch(`/api/users/${imran.id}`).set('Cookie', adminCookies).send({ active: false }).expect(200);

      const response = await request(app)
        .get(`/api/recovery/challan?areaIds=${iqbal}`)
        .set('Cookie', adminCookies)
        .expect(200);
      expect(response.body.data.sheets[0].orderBookerNames).toEqual([]);
    });

    it('names both bookers when a round is split between them', async () => {
      // The reason the single-owner rule went: a bazaar street divided between
      // two bookers is one round, and a sheet naming only one of them is wrong
      // for the other half of the street.
      const iqbal = await createArea('Iqbal Town');
      await createBooker('Imran Yousaf', [iqbal]);
      await createBooker('Zubair Ali', [iqbal]);

      const response = await request(app)
        .get(`/api/recovery/challan?areaIds=${iqbal}`)
        .set('Cookie', adminCookies)
        .expect(200);

      // Sorted by name, so the sheet reads the same every time it is printed.
      expect(response.body.data.sheets[0].orderBookerNames).toEqual(['Imran Yousaf', 'Zubair Ali']);
    });

    it('gives a booker who shares a round the same sheet as the other', async () => {
      const iqbal = await createArea('Iqbal Town');
      const imran = await createBooker('Imran Yousaf', [iqbal]);
      await createBooker('Zubair Ali', [iqbal]);

      // Sharing a round does not narrow what either of them may pull: the
      // scope is "the rounds I work", and they both work this one.
      const cookies = await signIn(app, imran);
      const response = await request(app)
        .get(`/api/recovery/challan?areaIds=${iqbal}`)
        .set('Cookie', cookies)
        .expect(200);

      expect(response.body.data.sheets[0].orderBookerNames).toEqual(['Imran Yousaf', 'Zubair Ali']);
    });

    it('narrows a challan to one booker’s rounds', async () => {
      // "Print Imran's week": every round he works, whatever day, and nothing
      // he does not. Combined with a named round outside his rounds, the answer
      // is an empty stack — the round exists, it is just not his — never "not
      // found".
      const iqbal = await createArea('Iqbal Town');
      const cantt = await createArea('Cantt Bazaar', RouteDay.FRIDAY);
      const imran = await createBooker('Imran Yousaf', [iqbal]);
      await createBooker('Zubair Ali', [cantt]);

      const his = await request(app)
        .get(`/api/recovery/challan?orderBookerId=${imran.id}`)
        .set('Cookie', adminCookies)
        .expect(200);
      expect(his.body.data.sheets.map((sheet: { area: { name: string } }) => sheet.area.name)).toEqual([
        'Iqbal Town',
      ]);

      const outside = await request(app)
        .get(`/api/recovery/challan?orderBookerId=${imran.id}&areaIds=${cantt}`)
        .set('Cookie', adminCookies)
        .expect(200);
      expect(outside.body.data.sheets).toHaveLength(0);

      await request(app).get('/api/recovery/challan?orderBookerId=nonsense').set('Cookie', adminCookies).expect(422);
    });

    it('lists who works each round on the area itself', async () => {
      // So a screen can offer "this booker's rounds" without the users list,
      // which needs a permission most people who print a challan do not hold.
      const iqbal = await createArea('Iqbal Town');
      await createBooker('Zubair Ali', [iqbal]);
      await createBooker('Imran Yousaf', [iqbal]);

      const response = await request(app).get(`/api/recovery-areas/${iqbal}`).set('Cookie', adminCookies).expect(200);
      expect(response.body.data.bookers.map((booker: { name: string }) => booker.name)).toEqual([
        'Imran Yousaf',
        'Zubair Ali',
      ]);
    });
  });

  describe('what each booker is worth', () => {
    let customerId: string;

    beforeEach(async () => {
      customerId = await createCustomer('Ali Traders', null);
      // Stocked once, generously. An opening balance is a one-off per product,
      // so a helper that re-opened it before every sale would conflict on the
      // second call rather than on the first.
      await request(app)
        .post('/api/stock/movements')
        .set('Cookie', adminCookies)
        .send({ productId: riceId, movementType: 'OPENING', quantity: '100' })
        .expect(201);
    });

    /** A sale to `customer` credited to `bookerId`, with `paid` taken at the counter. */
    const sellTo = (customer: string, bookerId: string | null, unitPrice: string, paid: string) =>
      request(app)
        .post('/api/invoices')
        .set('Cookie', adminCookies)
        .send({
          customerId: customer,
          items: [{ productId: riceId, quantity: '1', unitPrice }],
          paidAmount: paid,
          ...(bookerId ? { orderBookerId: bookerId } : {}),
        })
        .expect(201);

    /** The same, to Ali Traders. */
    const sellFor = (bookerId: string | null, unitPrice: string, paid: string) =>
      sellTo(customerId, bookerId, unitPrice, paid);

    /** A receipt from `customer` recorded later, by the office unless someone else is named. */
    const receive = (customer: string, amount: string, cookies: string[] = adminCookies) =>
      request(app)
        .post('/api/payments')
        .set('Cookie', cookies)
        .send({ partyType: 'CUSTOMER', customerId: customer, amount, paymentMethod: 'Cash' })
        .expect(201);

    const report = () =>
      request(app)
        .get('/api/reports/order-booker-performance')
        .set('Cookie', adminCookies)
        .expect(200);

    const rowFor = (body: { data: { rows: Record<string, unknown>[] } }, name: string) =>
      body.data.rows.find((row) => row.booker === name);

    it('credits a sale to the booker named on it, not to whoever keyed it in', async () => {
      // The administrator posts the invoice; the booker gets the sale. That is
      // the whole point of the field — a counter clerk raising a bill for a
      // booker's customer must not take the credit for it.
      const imran = await createBooker('Imran Yousaf');

      await sellFor(imran.id, '4000', '1500');

      const response = await report();
      expect(rowFor(response.body, 'Imran Yousaf')).toMatchObject({
        invoices: 1,
        sales: '4000',
        collected: '1500',
        credit: '2500',
      });
      // The administrator keyed it in and appears nowhere as a seller.
      expect(rowFor(response.body, 'Owner')?.sales ?? '0').toBe('0');
    });

    it('does not count money taken at the counter as a recovery', async () => {
      // A till payment writes a Payment row exactly as a collector's recovery
      // does. Counting every payment as recovery would credit the same money
      // twice — once in "collected at till" and again in "recovered later".
      const imran = await createBooker('Imran Yousaf');
      await sellFor(imran.id, '4000', '1500');

      const response = await report();
      expect(rowFor(response.body, 'Imran Yousaf')).toMatchObject({
        collected: '1500',
        recovered: '0',
      });
    });

    it('credits a later receipt to the booker whose sale it pays', async () => {
      const imran = await createBooker('Imran Yousaf');
      await sellFor(imran.id, '4000', '0');

      await receive(customerId, '1200', await signIn(app, imran));

      const response = await report();
      expect(rowFor(response.body, 'Imran Yousaf')).toMatchObject({
        credit: '4000',
        recovered: '1200',
        // Credit added this period, less what came back in it.
        netCredit: '2800',
      });
    });

    it('credits the booker even when the office records the money', async () => {
      // A booker hands the day's cash in and the office keys it. The money is
      // still the booker's customer paying the booker's credit back.
      const imran = await createBooker('Imran Yousaf');
      await sellFor(imran.id, '4000', '0');

      await receive(customerId, '900');

      const response = await report();
      expect(rowFor(response.body, 'Imran Yousaf')).toMatchObject({ credit: '4000', recovered: '900' });
      // Keying a receipt in sells nothing and recovers nothing of one's own.
      expect(rowFor(response.body, 'Owner')).toBeUndefined();
      expect(response.body.data.totals.recovered).toBe('900');
    });

    it("counts sales and recovery for the booker on the invoice, not the one whose round the customer is on", async () => {
      // The shop on Zubair's round was booked by Imran. Imran made the sale and
      // gave the credit, so the sale and the money coming back are both his.
      const iqbal = await createArea('Iqbal Town');
      const zubair = await createBooker('Zubair Ali', [iqbal]);
      const imran = await createBooker('Imran Yousaf');
      const shop = await createCustomer('Madina Store', iqbal);

      await sellTo(shop, imran.id, '4000', '0');
      await receive(shop, '1500', await signIn(app, zubair));

      const response = await report();
      expect(rowFor(response.body, 'Imran Yousaf')).toMatchObject({ sales: '4000', credit: '4000', recovered: '1500' });
      expect(rowFor(response.body, 'Zubair Ali')).toBeUndefined();

      const charts = await getCharts({ days: 30, topProducts: 5 });
      expect(charts.orderBookers).toEqual([
        expect.objectContaining({ name: 'Imran Yousaf', sales: '4000', credit: '4000', recovered: '1500' }),
      ]);
    });

    it('pays the oldest credit first, splitting a receipt between two bookers', async () => {
      const imran = await createBooker('Imran Yousaf');
      const zubair = await createBooker('Zubair Ali');
      await sellFor(imran.id, '4000', '0');
      await sellFor(zubair.id, '3000', '0');

      await receive(customerId, '5000');

      const response = await report();
      expect(rowFor(response.body, 'Imran Yousaf')).toMatchObject({ recovered: '4000', netCredit: '0' });
      expect(rowFor(response.body, 'Zubair Ali')).toMatchObject({ recovered: '1000', netCredit: '2000' });
      expect(response.body.data.totals.recovered).toBe('5000');
    });

    it('keeps money an opening balance was owed under no order booker, so the totals still match', async () => {
      // No invoice names a booker for an opening balance, so nobody sold it.
      const imran = await createBooker('Imran Yousaf');
      const shop = await createCustomer('Old Account', null, '2000');
      await sellTo(shop, imran.id, '1000', '0');

      // The opening balance is older, so it is paid first.
      await receive(shop, '2500');

      const response = await report();
      expect(rowFor(response.body, 'No order booker')).toMatchObject({ invoices: 0, recovered: '2000' });
      expect(rowFor(response.body, 'Imran Yousaf')).toMatchObject({ recovered: '500' });
      expect(response.body.data.totals.recovered).toBe('2500');
    });

    it('keeps a counter sale in the report, so the totals still match the shop', async () => {
      // A sale with no booker belongs to nobody, and dropping the row would
      // leave the report's total short of what the shop actually sold — which
      // is the one thing that would make it useless.
      await sellFor((await createBooker('Imran Yousaf')).id, '4000', '0');
      // The same sale with nobody named on it.
      await sellFor(null, '1000', '1000');

      const response = await report();
      expect(rowFor(response.body, 'No order booker')).toMatchObject({ invoices: 1, sales: '1000' });
      expect(response.body.data.totals.sales).toBe('5000');
    });

    it('shows a booker whose old credit came back in a period they sold nothing', async () => {
      // A booker with no sales row at all. A plain join would drop them and lose
      // the money; the report has to show it.
      const imran = await createBooker('Imran Yousaf');
      await sellFor(imran.id, '4000', '0');
      await receive(customerId, '900');
      // The sale belongs to January; the money came back today.
      await prisma.invoice.updateMany({ data: { date: new Date('2026-01-01T06:00:00.000Z') } });

      const response = await request(app)
        .get('/api/reports/order-booker-performance?dateFrom=2026-02-01')
        .set('Cookie', adminCookies)
        .expect(200);
      expect(rowFor(response.body, 'Imran Yousaf')).toMatchObject({ invoices: 0, sales: '0', recovered: '900' });
      expect(response.body.data.totals.recovered).toBe('900');
    });

    it('ranks bookers for the dashboard, leaving counter sales out of the ranking', async () => {
      // The chart ranks people; "nobody" is not a person to rank. The report
      // above is where the counter sale is accounted for.
      const imran = await createBooker('Imran Yousaf');
      await sellFor(imran.id, '4000', '0');
      // Bigger than the booker's sale, so if counter sales did leak into the
      // ranking they would top it and the assertion below could not pass by
      // accident of ordering.
      await sellFor(null, '9000', '9000');

      const charts = await getCharts({ days: 30, topProducts: 5 });

      expect(charts.orderBookers.map((row) => row.name)).toEqual(['Imran Yousaf']);
      expect(charts.orderBookers[0]).toMatchObject({ invoices: 1, sales: '4000', credit: '4000', recovered: '0' });
    });
  });
});
