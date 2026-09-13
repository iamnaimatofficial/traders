import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { PERMISSIONS } from '../../src/modules/roles/permissions.js';
import {
  SKIP_REASON,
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
 * Roles and permissions.
 *
 * The point of this feature is that access is decided by data rather than by
 * names compiled into the code. These tests hold that line from both ends: a
 * role a business invents really does open and close the API, and the two
 * safeguards that stop an administrator locking everyone out really hold.
 */
suite('/api/roles — dynamic roles', () => {
  let app: Express;
  let adminCookies: string[];
  let adminId: string;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });

  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    const admin = await createTestUser({ name: 'Owner', role: 'administrator' });
    adminId = admin.id;
    adminCookies = await signIn(app, admin);
  });

  const createRole = (body: Record<string, unknown>, cookies = adminCookies) =>
    request(app).post('/api/roles').set('Cookie', cookies).send(body);

  describe('authorisation', () => {
    it('rejects anonymous requests', async () => {
      await request(app).get('/api/roles').expect(401);
    });

    it('refuses role administration to a role that does not hold roles.manage', async () => {
      const staffCookies = await signIn(app, await createTestUser({ role: 'staff' }));

      await createRole({ name: 'Sneaky', permissions: [PERMISSIONS.USERS_MANAGE] }, staffCookies).expect(403);
      await request(app).get('/api/roles/permissions').set('Cookie', staffCookies).expect(403);
    });

    it('lets a user administrator read roles, because the user editor needs the picker', async () => {
      // A narrower rule than roles.manage on purpose: choosing which role
      // somebody holds is not the same authority as deciding what a role may do.
      const onlyUsers = await prisma.role.create({
        data: {
          slug: 'people-officer',
          name: 'People Officer',
          permissions: { create: [{ permission: PERMISSIONS.USERS_MANAGE }] },
        },
        select: { id: true },
      });
      const cookies = await signIn(app, await createTestUser({ roleId: onlyUsers.id }));

      await request(app).get('/api/roles').set('Cookie', cookies).expect(200);
      await createRole({ name: 'Nope', permissions: [PERMISSIONS.STOCK_VIEW] }, cookies).expect(403);
    });
  });

  describe('the permission catalogue', () => {
    it('lists the permissions the API actually enforces, grouped and explained', async () => {
      const response = await request(app).get('/api/roles/permissions').set('Cookie', adminCookies).expect(200);

      const groups = response.body.data as { group: string; permissions: { key: string; description: string }[] }[];
      expect(groups.length).toBeGreaterThan(0);

      const keys = groups.flatMap((group) => group.permissions.map((permission) => permission.key));
      expect(keys).toContain(PERMISSIONS.ORDERS_BOOK);
      expect(keys).toContain(PERMISSIONS.INVOICES_CANCEL);
      // Every entry carries its own sentence: a bare key like
      // `recovery.areas.manage` is not something to hand an administrator.
      expect(groups.every((group) => group.permissions.every((entry) => entry.description.length > 0))).toBe(true);
    });
  });

  describe('the three seeded roles', () => {
    it('creates them on demand and marks them as belonging to the system', async () => {
      const response = await request(app).get('/api/roles').set('Cookie', adminCookies).expect(200);
      const slugs = (response.body.data as { slug: string; system: boolean }[]).map((role) => role.slug);

      expect(slugs).toEqual(expect.arrayContaining(['administrator', 'staff', 'order-booker']));
      expect((response.body.data as { system: boolean }[]).every((role) => role.system)).toBe(true);
    });

    it('refuses to retire a system role', async () => {
      const staffRole = await roleIdBySlug('staff');
      const response = await request(app)
        .patch(`/api/roles/${staffRole}`)
        .set('Cookie', adminCookies)
        .send({ active: false })
        .expect(422);

      expect(response.body.error.message).toMatch(/built-in/i);
    });

    it('refuses to narrow what an administrator may do', async () => {
      // The way back in cannot be the thing that breaks.
      const administrator = await roleIdBySlug('administrator');
      await request(app)
        .patch(`/api/roles/${administrator}`)
        .set('Cookie', adminCookies)
        .send({ permissions: [PERMISSIONS.STOCK_VIEW] })
        .expect(422);

      const stored = await prisma.rolePermission.count({ where: { roleId: administrator } });
      expect(stored).toBeGreaterThan(20);
    });

    it('still allows a system role to be renamed and re-described', async () => {
      const staffRole = await roleIdBySlug('staff');
      const response = await request(app)
        .patch(`/api/roles/${staffRole}`)
        .set('Cookie', adminCookies)
        .send({ name: 'Counter Hand', description: 'Serves at the counter.' })
        .expect(200);

      // The slug is the machine key and does not follow the display name — old
      // logs and any code that ever looked one up stay meaningful.
      expect(response.body.data).toMatchObject({ name: 'Counter Hand', slug: 'staff' });
    });
  });

  describe('a role a business invents', () => {
    it('opens exactly the routes it was granted and no others', async () => {
      const created = await createRole({
        name: 'Storekeeper',
        description: 'Looks after the shelves.',
        permissions: [PERMISSIONS.STOCK_VIEW, PERMISSIONS.STOCK_RECORD],
      }).expect(201);

      const storekeeper = await createTestUser({ roleId: created.body.data.id });
      const cookies = await signIn(app, storekeeper);

      // Granted.
      await request(app).get('/api/stock').set('Cookie', cookies).expect(200);
      // Not granted — and nothing anywhere names this role, so the only reason
      // these are refused is the permission set above.
      await request(app).get('/api/invoices').set('Cookie', cookies).expect(403);
      await request(app).get('/api/reports').set('Cookie', cookies).expect(403);
      await request(app).get('/api/users').set('Cookie', cookies).expect(403);
    });

    it('takes effect on an existing session as soon as the role changes', async () => {
      const created = await createRole({ name: 'Storekeeper', permissions: [PERMISSIONS.STOCK_VIEW] }).expect(201);
      const storekeeper = await createTestUser({ roleId: created.body.data.id });
      const cookies = await signIn(app, storekeeper);

      await request(app).get('/api/reports').set('Cookie', cookies).expect(403);

      await request(app)
        .patch(`/api/roles/${created.body.data.id}`)
        .set('Cookie', adminCookies)
        .send({ permissions: [PERMISSIONS.STOCK_VIEW, PERMISSIONS.REPORTS_VIEW] })
        .expect(200);

      // Editing a role ends its holders' sessions, so the change cannot be
      // outrun by a cookie issued before it. They sign in and have the access.
      await request(app).get('/api/auth/me').set('Cookie', cookies).expect(401);
      const again = await signIn(app, storekeeper);
      await request(app).get('/api/reports').set('Cookie', again).expect(200);
    });

    it('derives a unique key from the name and rejects a duplicate name', async () => {
      const first = await createRole({ name: 'Storekeeper', permissions: [PERMISSIONS.STOCK_VIEW] }).expect(201);
      expect(first.body.data.slug).toBe('storekeeper');

      const clash = await createRole({ name: 'storekeeper', permissions: [PERMISSIONS.STOCK_VIEW] }).expect(409);
      expect(clash.body.error.code).toBe('DUPLICATE_RECORD');
    });

    it('refuses a permission the application does not have', async () => {
      // A role granting something nothing checks would be a promise the system
      // cannot keep.
      const response = await createRole({ name: 'Wizard', permissions: ['everything.always'] }).expect(422);
      // Zod reports the offending element, so the form can mark it.
      expect(Object.keys(response.body.error.details.fieldErrors).join(' ')).toMatch(/^permissions/);
    });

    it('reports how many people hold it, so an administrator can judge a change', async () => {
      const created = await createRole({ name: 'Storekeeper', permissions: [PERMISSIONS.STOCK_VIEW] }).expect(201);
      await createTestUser({ roleId: created.body.data.id });
      await createTestUser({ roleId: created.body.data.id });

      const response = await request(app)
        .get(`/api/roles/${created.body.data.id}`)
        .set('Cookie', adminCookies)
        .expect(200);
      expect(response.body.data.userCount).toBe(2);
    });

    it('cannot be assigned once it is retired', async () => {
      const created = await createRole({ name: 'Storekeeper', permissions: [PERMISSIONS.STOCK_VIEW] }).expect(201);
      await request(app)
        .patch(`/api/roles/${created.body.data.id}`)
        .set('Cookie', adminCookies)
        .send({ active: false })
        .expect(200);

      await request(app)
        .post('/api/users')
        .set('Cookie', adminCookies)
        .send({
          name: 'Late Arrival',
          email: 'late@naimat.test',
          password: 'CorrectHorse1!',
          roleId: created.body.data.id,
        })
        .expect(422);
    });

    it('signs out a user whose role is retired, rather than leaving them half-authorised', async () => {
      const created = await createRole({ name: 'Storekeeper', permissions: [PERMISSIONS.STOCK_VIEW] }).expect(201);
      const storekeeper = await createTestUser({ roleId: created.body.data.id });
      const cookies = await signIn(app, storekeeper);
      await request(app).get('/api/stock').set('Cookie', cookies).expect(200);

      await request(app)
        .patch(`/api/roles/${created.body.data.id}`)
        .set('Cookie', adminCookies)
        .send({ active: false })
        .expect(200);

      await request(app).get('/api/stock').set('Cookie', cookies).expect(401);
      // And they cannot get a new session either: the role is gone, so there is
      // no answer to what they are allowed to do.
      await request(app)
        .post('/api/auth/login')
        .send({ identifier: storekeeper.email, password: storekeeper.password })
        .expect(401);
    });
  });

  describe('lockout protection', () => {
    it('refuses to strip the last permission that can grant permissions back', async () => {
      // Built up the only way this is actually reachable: the Administrator
      // role cannot be edited or retired, so the shop has to have moved user
      // administration onto a role of its own and deactivated the original
      // administrator. From there, one more edit would leave nobody who could
      // ever undo it.
      const officer = await createRole({
        name: 'People Officer',
        permissions: [PERMISSIONS.USERS_MANAGE, PERMISSIONS.ROLES_MANAGE],
      }).expect(201);

      const officerUser = await createTestUser({ name: 'Nadia', roleId: officer.body.data.id });
      const officerCookies = await signIn(app, officerUser);

      await request(app)
        .patch(`/api/users/${adminId}`)
        .set('Cookie', officerCookies)
        .send({ active: false })
        .expect(200);

      const response = await request(app)
        .patch(`/api/roles/${officer.body.data.id}`)
        .set('Cookie', officerCookies)
        .send({ permissions: [PERMISSIONS.ROLES_MANAGE] })
        .expect(422);

      expect(response.body.error.message).toMatch(/manage users/i);

      // Nothing was written, so they can still administer users.
      await request(app).get('/api/users').set('Cookie', officerCookies).expect(200);
    });
  });
});
