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
        .send({ name: 'New', phone: '03001110001', password: 'CorrectHorse1!', salary: '50000', roleId: staffRoleId })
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
        .send({
          name: 'Sara Iqbal',
          phone: '0300-1112222',
          email: 'Sara@Naimat.TEST',
          password: 'CorrectHorse1!',
          salary: '50000',
          roleId: staffRoleId,
        })
        .expect(201);

      expect(response.body.data).toMatchObject({
        name: 'Sara Iqbal',
        // Normalised on the way in, so the number has one spelling in the column.
        phone: '03001112222',
        email: 'sara@naimat.test',
        salaryType: 'FIXED',
        salary: '50000',
        commissionRate: '0',
        role: { slug: 'staff' },
        canBookOrders: false,
        routes: [],
      });
      await request(app).post('/api/auth/login').send({ identifier: 'sara@naimat.test', password: 'CorrectHorse1!' }).expect(200);
    });

    it('rejects a duplicate email regardless of casing', async () => {
      await createTestUser({ email: 'taken@naimat.test' });
      const response = await request(app)
        .post('/api/users')
        .set('Cookie', adminCookies)
        .send({
          name: 'Clash',
          phone: '03009990001',
          email: 'TAKEN@naimat.test',
          password: 'CorrectHorse1!',
          salary: '50000',
          roleId: staffRoleId,
        })
        .expect(409);

      expect(response.body.error.code).toBe('DUPLICATE_RECORD');
    });

    it('rejects an invalid payload with per-field messages', async () => {
      const response = await request(app)
        .post('/api/users')
        .set('Cookie', adminCookies)
        .send({ name: 'A', phone: '12', email: 'bad', password: 'short', roleId: 'not-a-role' })
        .expect(422);

      const fields = response.body.error.details.fieldErrors;
      // No `salary` here: zod runs the cross-field pay check only after the
      // object itself parses, and this payload fails on five fields before it
      // ever gets that far.
      expect(Object.keys(fields).sort()).toEqual(['email', 'name', 'password', 'phone', 'roleId']);
    });
  });

  describe('updates', () => {
    it('renames a user without touching their password', async () => {
      const staff = await createTestUser({ role: 'staff' });
      await request(app).patch(`/api/users/${staff.id}`).set('Cookie', adminCookies).send({ name: 'Renamed' }).expect(200);
      await request(app).post('/api/auth/login').send({ identifier: staff.email, password: staff.password }).expect(200);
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
      await request(app).post('/api/auth/login').send({ identifier: staff.email, password: 'ResetPassword1!' }).expect(200);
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

  describe('the staff record', () => {
    const create = (body: Record<string, unknown>) =>
      request(app)
        .post('/api/users')
        .set('Cookie', adminCookies)
        .send({
          name: 'Bilal Khan',
          phone: '03001234567',
          password: 'CorrectHorse1!',
          salary: '45000',
          roleId: staffRoleId,
          ...body,
        });

    it('records the whole profile, and lets that person sign in by phone', async () => {
      const response = await create({
        secondaryPhone: '042-35700001',
        email: 'bilal@naimat.test',
        address: 'Shop 4, Anarkali, Lahore',
        cnic: '35202-1234567-1',
        joiningDate: '2024-03-15',
      }).expect(201);

      expect(response.body.data).toMatchObject({
        phone: '03001234567',
        secondaryPhone: '04235700001',
        email: 'bilal@naimat.test',
        address: 'Shop 4, Anarkali, Lahore',
        cnic: '35202-1234567-1',
        salaryType: 'FIXED',
        salary: '45000',
      });
      expect(response.body.data.joiningDate).toContain('2024-03-15');

      await request(app)
        .post('/api/auth/login')
        .send({ identifier: '0300 123 4567', password: 'CorrectHorse1!' })
        .expect(200);
    });

    it('creates a user with no email at all', async () => {
      // The reason email became optional — plenty of staff simply do not have
      // one, and the phone is what they sign in with.
      const response = await create({ phone: '03007654321' }).expect(201);
      expect(response.body.data.email).toBeNull();

      await request(app)
        .post('/api/auth/login')
        .send({ identifier: '03007654321', password: 'CorrectHorse1!' })
        .expect(200);
    });

    it('defaults the joining date to today', async () => {
      const response = await create({ phone: '03007654322' }).expect(201);
      expect(response.body.data.joiningDate.slice(0, 10)).toBe(new Date().toISOString().slice(0, 10));
    });

    it('refuses a phone number that already belongs to somebody, naming the field', async () => {
      await create({ phone: '03001111111' }).expect(201);
      const response = await create({ phone: '0300-111-1111', email: 'other@naimat.test' }).expect(409);

      // The same number written differently is the same number — which is the
      // whole point of normalising before the uniqueness check.
      expect(response.body.error.details.fieldErrors.phone).toBeDefined();
    });

    it('refuses a duplicate CNIC', async () => {
      await create({ phone: '03002222221', cnic: '35202-7654321-9' }).expect(201);
      const response = await create({ phone: '03002222222', cnic: '3520276543219' }).expect(409);
      expect(response.body.error.details.fieldErrors.cnic).toBeDefined();
    });

    it('lets a second person hold the same secondary number, which is not an identifier', async () => {
      // Two staff sharing the shop line is normal. It is contact information,
      // so it carries no unique index and cannot be signed in with.
      await create({ phone: '03003333331', secondaryPhone: '04235700001' }).expect(201);
      await create({ phone: '03003333332', secondaryPhone: '04235700001' }).expect(201);
    });

    it('zeroes the pay figure that the chosen type does not use', async () => {
      // A commission user must not carry a stale salary into a payroll run, and
      // the reverse: whichever figure is not in play is stored as zero.
      const commission = await create({
        phone: '03004444441',
        salaryType: 'COMMISSION',
        salary: '99999',
        commissionRate: '2.5',
      }).expect(201);
      expect(commission.body.data).toMatchObject({ salaryType: 'COMMISSION', salary: '0', commissionRate: '2.5' });

      const fixed = await create({
        phone: '03004444442',
        salaryType: 'FIXED',
        salary: '45000',
        commissionRate: '7',
      }).expect(201);
      expect(fixed.body.data).toMatchObject({ salaryType: 'FIXED', salary: '45000', commissionRate: '0' });
    });

    it('refuses a pay type with no figure behind it', async () => {
      await create({ phone: '03005555551', salaryType: 'FIXED', salary: '0' }).expect(422);
      const neither = await create({ phone: '03005555553', salaryType: 'SALARY_COMMISSION', salary: '30000' }).expect(422);
      expect(neither.body.error.details.fieldErrors.commissionRate).toEqual(['Enter a percentage on sales, on recovery, or both.']);
      const unpaid = await create({ phone: '03005555554', salaryType: 'SALARY_COMMISSION', salary: '0', commissionRate: '2' }).expect(422);
      expect(unpaid.body.error.details.fieldErrors.salary).toEqual(['Enter the salary.']);
      await create({ phone: '03005555555', salaryType: 'COMMISSION', recoveryRate: '101' }).expect(422);
      await create({ phone: '03005555552', salaryType: 'COMMISSION', commissionRate: '0' }).expect(422);
    });

    it('pays a salary and two percentages, and keeps only what the type uses', async () => {
      const both = await create({ phone: '03005555556', salaryType: 'SALARY_COMMISSION', salary: '30000', commissionRate: '2', recoveryRate: '4' }).expect(201);
      const pay = { salaryType: 'SALARY_COMMISSION', salary: '30000', commissionRate: '2', recoveryRate: '4' };
      expect(both.body.data).toMatchObject(pay);
      const edit = (body: object) => request(app).patch(`/api/users/${both.body.data.id}`).set('Cookie', adminCookies).send(body).expect(200);
      expect((await edit({ name: 'Bilal Khan' })).body.data).toMatchObject(pay);
      // One figure alone is completed from what is stored.
      expect((await edit({ recoveryRate: '5' })).body.data).toMatchObject({ ...pay, recoveryRate: '5' });
      expect((await edit({ salaryType: 'FIXED', salary: '40000' })).body.data).toMatchObject({ salary: '40000', commissionRate: '0', recoveryRate: '0' });

      const recoveryOnly = await create({ phone: '03005555557', salaryType: 'COMMISSION', salary: '9000', recoveryRate: '4' }).expect(201);
      expect(recoveryOnly.body.data).toMatchObject({ salaryType: 'COMMISSION', salary: '0', commissionRate: '0', recoveryRate: '4' });
    });

    it('keeps type and figure in step when only one of them is edited', async () => {
      const created = await create({ phone: '03006666661', salaryType: 'COMMISSION', commissionRate: '3' }).expect(201);
      const id = created.body.data.id;

      // Switching to a fixed salary without naming one would leave a
      // fixed-salary user paid nothing.
      await request(app).patch(`/api/users/${id}`).set('Cookie', adminCookies).send({ salaryType: 'FIXED' }).expect(422);

      const updated = await request(app)
        .patch(`/api/users/${id}`)
        .set('Cookie', adminCookies)
        .send({ salaryType: 'FIXED', salary: '60000' })
        .expect(200);
      expect(updated.body.data).toMatchObject({ salaryType: 'FIXED', salary: '60000', commissionRate: '0' });
    });

    it('leaves untouched fields alone on a partial update', async () => {
      // The `.optional()` ordering, end to end: a patch that never mentions the
      // address must not clear it.
      const created = await create({
        phone: '03007777771',
        email: 'keep@naimat.test',
        address: 'Keep this address',
        cnic: '35202-9999999-9',
      }).expect(201);

      const updated = await request(app)
        .patch(`/api/users/${created.body.data.id}`)
        .set('Cookie', adminCookies)
        .send({ name: 'Renamed Only' })
        .expect(200);

      expect(updated.body.data).toMatchObject({
        name: 'Renamed Only',
        email: 'keep@naimat.test',
        address: 'Keep this address',
        cnic: '35202-9999999-9',
      });
    });

    it('refuses to remove the last way a user can sign in', async () => {
      const created = await create({ phone: '03008888881' }).expect(201);
      const id = created.body.data.id;

      // No email to fall back on, so clearing the phone would strand them.
      const response = await request(app)
        .patch(`/api/users/${id}`)
        .set('Cookie', adminCookies)
        .send({ email: '' })
        .expect(200);
      expect(response.body.data.email).toBeNull();

      await request(app)
        .patch(`/api/users/${id}`)
        .set('Cookie', adminCookies)
        .send({ phone: '', email: '' })
        .expect(422);
    });

    it('ends existing sessions when the phone changes, because it is a credential', async () => {
      const created = await create({ phone: '03009999991' }).expect(201);
      const cookies = await signIn(app, { email: '03009999991', password: 'CorrectHorse1!' });
      await request(app).get('/api/auth/me').set('Cookie', cookies).expect(200);

      await request(app)
        .patch(`/api/users/${created.body.data.id}`)
        .set('Cookie', adminCookies)
        .send({ phone: '03009999992' })
        .expect(200);

      await request(app).get('/api/auth/me').set('Cookie', cookies).expect(401);
    });

    it('gives routes only to a role that books orders', async () => {
      const area = await prisma.recoveryArea.create({
        data: { name: 'Anarkali', routeDay: 'MONDAY' },
        select: { id: true },
      });
      const bookerRoleId = await roleIdBySlug('order-booker');

      // Staff cannot hold a round, whatever the request says.
      const refused = await create({ phone: '03001010101', routeIds: [area.id] }).expect(422);
      expect(refused.body.error.details.fieldErrors.routeIds).toBeDefined();

      const booker = await create({
        phone: '03001010102',
        roleId: bookerRoleId,
        routeIds: [area.id],
      }).expect(201);
      expect(booker.body.data.canBookOrders).toBe(true);
      expect(booker.body.data.routes).toHaveLength(1);
    });

    it('releases the rounds of somebody moved off an order-booking role', async () => {
      const area = await prisma.recoveryArea.create({
        data: { name: 'Shah Alam', routeDay: 'TUESDAY' },
        select: { id: true },
      });
      const bookerRoleId = await roleIdBySlug('order-booker');
      const booker = await create({ phone: '03002020202', roleId: bookerRoleId, routeIds: [area.id] }).expect(201);

      const moved = await request(app)
        .patch(`/api/users/${booker.body.data.id}`)
        .set('Cookie', adminCookies)
        .send({ roleId: staffRoleId })
        .expect(200);

      expect(moved.body.data.canBookOrders).toBe(false);
      expect(moved.body.data.routes).toEqual([]);
    });
  });
});
