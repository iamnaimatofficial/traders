import type { Express, Request, Response } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { authenticate } from '../../src/middleware/authenticate.js';
import { SESSION_COOKIE, issueSessionToken } from '../../src/modules/auth/session.js';
import { countRoundTrips } from '../helpers/round-trips.js';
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

suite('POST /api/auth — sessions', () => {
  let app: Express;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });

  beforeEach(resetDatabase);
  afterAll(() => prisma.$disconnect());

  describe('first-run setup', () => {
    it('reports that setup is required while no user exists', async () => {
      const response = await request(app).get('/api/auth/setup').expect(200);
      expect(response.body.data.setupRequired).toBe(true);
    });

    it('creates the administrator and the business record together', async () => {
      await request(app)
        .post('/api/auth/setup')
        .send({ name: 'Owner', email: 'Owner@Naimat.LOCAL', password: 'CorrectHorse1!', businessName: 'Naimat Traders' })
        .expect(201);

      const user = await prisma.user.findFirstOrThrow({ include: { role: { select: { slug: true } } } });
      expect(user.role.slug).toBe('administrator');
      expect(user.email).toBe('owner@naimat.local');
      expect(await prisma.business.count()).toBe(1);
    });

    it('never returns the password hash', async () => {
      const response = await request(app)
        .post('/api/auth/setup')
        .send({ name: 'Owner', email: 'owner@naimat.local', password: 'CorrectHorse1!' })
        .expect(201);

      expect(JSON.stringify(response.body)).not.toContain('passwordHash');
      expect(response.body.data).not.toHaveProperty('passwordHash');
    });

    it('refuses a second setup once a user exists', async () => {
      await createTestUser({ role: 'administrator' });
      const response = await request(app)
        .post('/api/auth/setup')
        .send({ name: 'Intruder', email: 'intruder@naimat.local', password: 'CorrectHorse1!' })
        .expect(409);

      expect(response.body.error.code).toBe('SETUP_ALREADY_COMPLETE');
      expect(await prisma.user.count()).toBe(1);
    });

    it('rejects a weak password', async () => {
      const response = await request(app)
        .post('/api/auth/setup')
        .send({ name: 'Owner', email: 'owner@naimat.local', password: 'short' })
        .expect(422);

      expect(response.body.error.details.fieldErrors.password).toBeDefined();
      expect(await prisma.user.count()).toBe(0);
    });
  });

  describe('login', () => {
    it('signs in with correct credentials and sets an HTTP-only cookie', async () => {
      const user = await createTestUser({ role: 'administrator' });

      const response = await request(app)
        .post('/api/auth/login')
        .send({ identifier: user.email, password: user.password })
        .expect(200);

      expect(response.body.data).toMatchObject({ id: user.id, role: { slug: 'administrator' } });
      // The session carries what the user may do, not just what they are called.
      expect(response.body.data.permissions).toContain('users.manage');
      const cookie = (response.headers['set-cookie'] as unknown as string[])[0] ?? '';
      expect(cookie).toContain('naimat_session=');
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/SameSite=Lax/i);
    });

    it('accepts the email in any casing', async () => {
      const user = await createTestUser({ email: 'mixed@naimat.test' });
      await request(app).post('/api/auth/login').send({ identifier: 'MIXED@Naimat.Test', password: user.password }).expect(200);
    });

    it('signs in with the phone number as well as the email', async () => {
      const user = await createTestUser({ phone: '+923001234567', email: 'both@naimat.test' });

      await request(app)
        .post('/api/auth/login')
        .send({ identifier: '+923001234567', password: user.password })
        .expect(200);
      await request(app)
        .post('/api/auth/login')
        .send({ identifier: 'both@naimat.test', password: user.password })
        .expect(200);
    });

    it('accepts a phone number however it is punctuated', async () => {
      // The whole point of normalising on the way in: somebody who was
      // registered as `+923001234567` types it at the login box the way they
      // say it out loud, and it has to be the same number.
      const user = await createTestUser({ phone: '+923009998877' });

      for (const identifier of ['+92 300 999 8877', '+92-300-9998877', '  +923009998877  ']) {
        await request(app).post('/api/auth/login').send({ identifier, password: user.password }).expect(200);
      }
    });

    it('signs in a user who has a phone and no email at all', async () => {
      // The reason email became optional: a warehouse hand or a booker may not
      // have one, and must still be able to work.
      const user = await createTestUser({ phone: '+923007776655' });
      await prisma.user.update({ where: { id: user.id }, data: { email: null } });

      await request(app)
        .post('/api/auth/login')
        .send({ identifier: '+923007776655', password: user.password })
        .expect(200);
    });

    it('refuses an unknown phone number the same way it refuses an unknown email', async () => {
      // Same status and same message: a different answer would let anyone test
      // which phone numbers belong to staff.
      const unknownPhone = await request(app)
        .post('/api/auth/login')
        .send({ identifier: '+923000000000', password: 'WrongPassword1!' })
        .expect(401);
      const unknownEmail = await request(app)
        .post('/api/auth/login')
        .send({ identifier: 'nobody@naimat.test', password: 'WrongPassword1!' })
        .expect(401);

      expect(unknownPhone.body.error.message).toBe(unknownEmail.body.error.message);
    });

    it('does not let the secondary phone sign in', async () => {
      // It is contact information, not an identifier — deliberately not unique,
      // so two people may share a shop line and it could never identify one.
      const user = await createTestUser({ phone: '+923001112233' });
      await prisma.user.update({ where: { id: user.id }, data: { secondaryPhone: '+923004445566' } });

      await request(app)
        .post('/api/auth/login')
        .send({ identifier: '+923004445566', password: user.password })
        .expect(401);
    });

    it('records the sign-in time', async () => {
      const user = await createTestUser();
      await signIn(app, user);
      const stored = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(stored.lastLoginAt).toBeInstanceOf(Date);
    });

    it('rejects a wrong password without revealing that the account exists', async () => {
      const user = await createTestUser();
      const wrongPassword = await request(app)
        .post('/api/auth/login')
        .send({ identifier: user.email, password: 'WrongPassword1!' })
        .expect(401);

      const unknownUser = await request(app)
        .post('/api/auth/login')
        .send({ identifier: 'nobody@naimat.test', password: 'WrongPassword1!' })
        .expect(401);

      // Identical wording and code: the endpoint must not be an account oracle.
      expect(wrongPassword.body.error.message).toBe(unknownUser.body.error.message);
      expect(wrongPassword.body.error.code).toBe(unknownUser.body.error.code);
      expect(wrongPassword.headers['set-cookie']).toBeUndefined();
    });

    it('rejects a deactivated account', async () => {
      const user = await createTestUser({ active: false });
      await request(app).post('/api/auth/login').send({ identifier: user.email, password: user.password }).expect(401);
    });
  });

  describe('session lifecycle', () => {
    it('returns the signed-in user from /me', async () => {
      const user = await createTestUser({ name: 'Sara', role: 'staff' });
      const cookies = await signIn(app, user);

      const response = await request(app).get('/api/auth/me').set('Cookie', cookies).expect(200);
      expect(response.body.data).toMatchObject({ id: user.id, name: 'Sara', role: { slug: 'staff' } });
    });

    describe('reading the session on each request', () => {
      /** The middleware on its own: `pass` runs it, resolving once it has passed the request on. */
      const authenticated = (token: string) => {
        const req = { cookies: { [SESSION_COOKIE]: token } } as unknown as Request;
        const pass = () =>
          new Promise<void>((resolve, reject) =>
            authenticate(req, {} as Response, (error?: unknown) => (error ? reject(error) : resolve())),
          );
        return { req, pass };
      };

      const tokenFor = async (userId: string) => {
        const { tokenVersion } = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { tokenVersion: true } });
        return issueSessionToken({ sub: userId, tokenVersion });
      };

      // Every protected request starts here, so each statement it sends is paid on
      // every click — on a hosted database, three of them were a third of a list page.
      it('reads the user, their role and its permissions in one round trip', async () => {
        const user = await createTestUser({ name: 'Sara', role: 'staff' });
        const role = await prisma.role.findUniqueOrThrow({
          where: { id: user.roleId },
          select: { name: true, permissions: { select: { permission: true } } },
        });
        const { req, pass } = authenticated(await tokenFor(user.id));

        expect(await countRoundTrips(pass)).toBe(1);
        expect(req.user).toEqual({
          id: user.id,
          name: 'Sara',
          phone: user.phone,
          email: user.email,
          role: { id: user.roleId, slug: 'staff', name: role.name },
          permissions: expect.any(Array),
        });
        expect([...(req.user?.permissions ?? [])].sort()).toEqual(role.permissions.map((entry) => entry.permission).sort());
      });

      it('reads a role that grants nothing as no permissions, not as one blank one', async () => {
        const bare = await prisma.role.create({ data: { slug: 'bare', name: 'Bare' }, select: { id: true } });
        const user = await createTestUser({ roleId: bare.id });
        const { req, pass } = authenticated(await tokenFor(user.id));

        await pass();
        expect(req.user?.permissions).toEqual([]);
      });
    });

    it('rejects /me without a session', async () => {
      const response = await request(app).get('/api/auth/me').expect(401);
      expect(response.body.error.code).toBe('UNAUTHENTICATED');
    });

    it('rejects a forged session cookie', async () => {
      await request(app).get('/api/auth/me').set('Cookie', ['naimat_session=forged.token.value']).expect(401);
    });

    it('clears the cookie on logout', async () => {
      const user = await createTestUser();
      const cookies = await signIn(app, user);

      const response = await request(app).post('/api/auth/logout').set('Cookie', cookies).expect(204);
      expect((response.headers['set-cookie'] as unknown as string[])[0]).toMatch(/naimat_session=;/);
    });

    it('invalidates an existing session when the user is deactivated', async () => {
      const admin = await createTestUser({ role: 'administrator' });
      const staff = await createTestUser({ role: 'staff' });
      const staffCookies = await signIn(app, staff);
      const adminCookies = await signIn(app, admin);

      await request(app).get('/api/auth/me').set('Cookie', staffCookies).expect(200);

      await request(app)
        .patch(`/api/users/${staff.id}`)
        .set('Cookie', adminCookies)
        .send({ active: false })
        .expect(200);

      // The token is still cryptographically valid; the tokenVersion bump and
      // the active check are what end the session.
      const response = await request(app).get('/api/auth/me').set('Cookie', staffCookies).expect(401);
      expect(response.body.error.code).toBe('INVALID_SESSION');
    });

    it('invalidates other sessions when the password changes, but keeps the caller signed in', async () => {
      const user = await createTestUser({ role: 'administrator' });
      const firstDevice = await signIn(app, user);
      const secondDevice = await signIn(app, user);

      const response = await request(app)
        .post('/api/auth/change-password')
        .set('Cookie', secondDevice)
        .send({ currentPassword: user.password, newPassword: 'BrandNewSecret1!' })
        .expect(204);

      await request(app).get('/api/auth/me').set('Cookie', firstDevice).expect(401);

      const refreshed = response.headers['set-cookie'] as unknown as string[];
      await request(app).get('/api/auth/me').set('Cookie', refreshed).expect(200);

      await request(app).post('/api/auth/login').send({ identifier: user.email, password: 'BrandNewSecret1!' }).expect(200);
      await request(app).post('/api/auth/login').send({ identifier: user.email, password: user.password }).expect(401);
    });

    it('rejects a password change when the current password is wrong', async () => {
      const user = await createTestUser();
      const cookies = await signIn(app, user);

      const response = await request(app)
        .post('/api/auth/change-password')
        .set('Cookie', cookies)
        .send({ currentPassword: 'NotMyPassword1!', newPassword: 'BrandNewSecret1!' })
        .expect(422);

      expect(response.body.error.details.fieldErrors.currentPassword).toBeDefined();
      await request(app).post('/api/auth/login').send({ identifier: user.email, password: user.password }).expect(200);
    });
  });

  describe('health', () => {
    it('reports database connectivity without requiring a session', async () => {
      await createBusinessRecord();
      const response = await request(app).get('/api/health').expect(200);
      expect(response.body.data).toMatchObject({ status: 'ok', database: 'connected' });
    });
  });

  describe('unknown routes', () => {
    it('returns a normalised 404 rather than an HTML error page', async () => {
      const response = await request(app).get('/api/does-not-exist').expect(404);
      expect(response.body.error.code).toBe('NOT_FOUND');
      expect(response.headers['content-type']).toMatch(/json/);
    });
  });
});
