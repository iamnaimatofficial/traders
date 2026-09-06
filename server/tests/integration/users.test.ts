import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import {
  SKIP_REASON,
  createTestUser,
  databaseAvailable,
  migrateTestDatabase,
  resetDatabase,
  roleIdBySlug,
  roleSlugOf,
  signIn,
  testApp,
} from '../helpers/database.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

suite('/api/users — administration', () => {
  let app: Express;
  let adminCookies: string[];
  let adminId: string;
  let staffRoleId: string;
  let administratorRole: string;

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
    staffRoleId = await roleIdBySlug('staff');
    administratorRole = await roleIdBySlug('administrator');
  });

  describe('authorisation', () => {
    it('rejects anonymous requests', async () => {
      await request(app).get('/api/users').expect(401);
    });

    it('rejects a role without users.manage on every user route — enforcement is server-side, not a hidden button', async () => {
      const staff = await createTestUser({ role: 'staff' });
      const staffCookies = await signIn(app, staff);

      await request(app).get('/api/users').set('Cookie', staffCookies).expect(403);
      await request(app).get(`/api/users/${adminId}`).set('Cookie', staffCookies).expect(403);
      await request(app)
        .post('/api/users')
        .set('Cookie', staffCookies)
        .send({ name: 'New', email: 'new@naimat.test', password: 'CorrectHorse1!', roleId: staffRoleId })
        .expect(403);
      await request(app).patch(`/api/users/${staff.id}`).set('Cookie', staffCookies).send({ name: 'Renamed' }).expect(403);
    });
  });

  describe('listing', () => {
    it('paginates and reports totals', async () => {
      await Promise.all(Array.from({ length: 4 }, (_, index) => createTestUser({ name: `Staff ${index}` })));

      const response = await request(app).get('/api/users?page=1&pageSize=2').set('Cookie', adminCookies).expect(200);
      expect(response.body.data).toHaveLength(2);
      expect(response.body.meta).toMatchObject({ total: 5, page: 1, pageSize: 2, pageCount: 3 });
    });

    it('never includes the password hash or token version', async () => {
      const response = await request(app).get('/api/users').set('Cookie', adminCookies).expect(200);
      const serialised = JSON.stringify(response.body);
      expect(serialised).not.toContain('passwordHash');
      expect(serialised).not.toContain('tokenVersion');
    });

    it('filters by search term, role and status', async () => {
      await createTestUser({ name: 'Ayesha Khan', email: 'ayesha@naimat.test', role: 'staff' });
      await createTestUser({ name: 'Bilal Ahmed', email: 'bilal@naimat.test', role: 'staff', active: false });

      const bySearch = await request(app).get('/api/users?search=ayesha').set('Cookie', adminCookies).expect(200);
      expect(bySearch.body.data).toHaveLength(1);

      const byEmail = await request(app).get('/api/users?search=bilal@naimat').set('Cookie', adminCookies).expect(200);
      expect(byEmail.body.data).toHaveLength(1);

      const byRole = await request(app)
        .get(`/api/users?roleId=${administratorRole}`)
        .set('Cookie', adminCookies)
        .expect(200);
      expect(byRole.body.data).toHaveLength(1);

      const inactive = await request(app).get('/api/users?status=inactive').set('Cookie', adminCookies).expect(200);
      expect(inactive.body.data).toHaveLength(1);
      expect(inactive.body.data[0].name).toBe('Bilal Ahmed');
    });

    it('rejects an out-of-range page size', async () => {
      await request(app).get('/api/users?pageSize=1000').set('Cookie', adminCookies).expect(422);
    });
  });

  describe('creation', () => {
    it('creates a user who can then sign in', async () => {
      const response = await request(app)
        .post('/api/users')
        .set('Cookie', adminCookies)
        .send({ name: 'Sara Iqbal', email: 'Sara@Naimat.TEST', password: 'CorrectHorse1!', roleId: staffRoleId })
        .expect(201);

      expect(response.body.data).toMatchObject({
        name: 'Sara Iqbal',
        email: 'sara@naimat.test',
        role: { slug: 'staff' },
        canBookOrders: false,
        routes: [],
      });
      await request(app).post('/api/auth/login').send({ email: 'sara@naimat.test', password: 'CorrectHorse1!' }).expect(200);
    });

    it('rejects a duplicate email regardless of casing', async () => {
      await createTestUser({ email: 'taken@naimat.test' });
      const response = await request(app)
        .post('/api/users')
        .set('Cookie', adminCookies)
        .send({ name: 'Clash', email: 'TAKEN@naimat.test', password: 'CorrectHorse1!', roleId: staffRoleId })
        .expect(409);

      expect(response.body.error.code).toBe('DUPLICATE_RECORD');
    });

    it('rejects an invalid payload with per-field messages', async () => {
      const response = await request(app)
        .post('/api/users')
        .set('Cookie', adminCookies)
        .send({ name: 'A', email: 'bad', password: 'short', roleId: 'not-a-role' })
        .expect(422);

      const fields = response.body.error.details.fieldErrors;
      expect(Object.keys(fields).sort()).toEqual(['email', 'name', 'password', 'roleId']);
    });
  });

  describe('updates', () => {
    it('renames a user without touching their password', async () => {
      const staff = await createTestUser({ role: 'staff' });
      await request(app).patch(`/api/users/${staff.id}`).set('Cookie', adminCookies).send({ name: 'Renamed' }).expect(200);
      await request(app).post('/api/auth/login').send({ email: staff.email, password: staff.password }).expect(200);
    });

    it('resets a password and ends that user’s existing sessions', async () => {
      const staff = await createTestUser({ role: 'staff' });
      const staffCookies = await signIn(app, staff);

      await request(app)
        .patch(`/api/users/${staff.id}`)
        .set('Cookie', adminCookies)
        .send({ password: 'ResetPassword1!' })
        .expect(200);

      await request(app).get('/api/auth/me').set('Cookie', staffCookies).expect(401);
      await request(app).post('/api/auth/login').send({ email: staff.email, password: 'ResetPassword1!' }).expect(200);
    });

    it('applies a role change immediately to an active session', async () => {
      const staff = await createTestUser({ role: 'staff' });
      await signIn(app, staff);

      await request(app)
        .patch(`/api/users/${staff.id}`)
        .set('Cookie', adminCookies)
        .send({ roleId: administratorRole })
        .expect(200);

      const promoted = await signIn(app, staff);
      await request(app).get('/api/users').set('Cookie', promoted).expect(200);
    });

    it('refuses to let an administrator deactivate or demote themselves', async () => {
      const selfDeactivate = await request(app)
        .patch(`/api/users/${adminId}`)
        .set('Cookie', adminCookies)
        .send({ active: false })
        .expect(422);
      expect(selfDeactivate.body.error.message).toMatch(/your own account/i);

      await request(app)
        .patch(`/api/users/${adminId}`)
        .set('Cookie', adminCookies)
        .send({ roleId: await roleIdBySlug('staff') })
        .expect(422);

      const stored = await prisma.user.findUniqueOrThrow({ where: { id: adminId } });
      expect(stored.active).toBe(true);
      expect(await roleSlugOf(adminId)).toBe('administrator');
    });

    it('refuses to leave nobody able to manage users', async () => {
      // Reachable only when the actor is not the target: an administrator acting
      // on themselves is stopped earlier by the self-protection guard, and an
      // administrator acting on someone else always leaves themselves behind.
      // Driven at the service boundary for that reason.
      //
      // The guard counts the `users.manage` permission, not a role named
      // "administrator" — a business that renames the role, or grants user
      // administration to a second role of its own, is still protected.
      const { updateUser } = await import('../../src/modules/users/users.service.js');
      const staff = await createTestUser({ role: 'staff' });

      await expect(updateUser(adminId, { active: false }, staff.id)).rejects.toThrowError(
        /at least one active user must be able to manage users/i,
      );
      await expect(updateUser(adminId, { roleId: await roleIdBySlug('staff') }, staff.id)).rejects.toThrowError(
        /at least one active user must be able to manage users/i,
      );

      const stored = await prisma.user.findUniqueOrThrow({ where: { id: adminId } });
      expect(stored.active).toBe(true);
      expect(await roleSlugOf(adminId)).toBe('administrator');
    });

    it('rejects an unknown or malformed identifier', async () => {
      await request(app)
        .patch('/api/users/11111111-1111-4111-8111-111111111111')
        .set('Cookie', adminCookies)
        .send({ name: 'Ghost' })
        .expect(404);

      await request(app).patch('/api/users/not-a-uuid').set('Cookie', adminCookies).send({ name: 'Ghost' }).expect(422);
    });

    it('rejects an empty update body', async () => {
      const staff = await createTestUser();
      await request(app).patch(`/api/users/${staff.id}`).set('Cookie', adminCookies).send({}).expect(422);
    });
  });
});
