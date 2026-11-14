import type { Express } from 'express';
import request from 'supertest';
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
  signIn,
  testApp,
} from '../helpers/database.js';
import { createCategoryRecord, createUnitRecord } from '../helpers/master-data.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

/** The counts beside each list in the settings menu. */
suite('GET /api/settings/summary', () => {
  let app: Express;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });
  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
  });

  const roleWith = async (slug: string, permissions: string[]) =>
    (
      await prisma.role.create({
        data: { slug, name: slug, permissions: { create: permissions.map((permission) => ({ permission })) } },
        select: { id: true },
      })
    ).id;

  const summaryAs = async (cookies: string[]) => request(app).get('/api/settings/summary').set('Cookie', cookies);

  it('returns every count to an administrator, inactive records included', async () => {
    await createCategoryRecord();
    await createCategoryRecord({ active: false });
    await createUnitRecord();
    const cookies = await signIn(app, await createTestUser({ role: 'administrator' }));

    const response = await summaryAs(cookies);

    expect(response.status).toBe(200);
    // Unfiltered counts: the number beside a list is what that list shows under All.
    expect(response.body.data).toEqual({
      categories: await prisma.category.count(),
      customerTypes: await prisma.customerType.count(),
      units: await prisma.unit.count(),
      expenseCategories: await prisma.expenseCategory.count(),
      paymentMethods: await prisma.paymentMethod.count(),
      bankAccounts: await prisma.bankAccount.count(),
      recoveryAreas: await prisma.recoveryArea.count(),
      users: await prisma.user.count(),
      roles: await prisma.role.count(),
    });
  });

  it('gives a reference-only role the lists and nothing else', async () => {
    const roleId = await roleWith('reference-only', [PERMISSIONS.REFERENCE_MANAGE]);
    const cookies = await signIn(app, await createTestUser({ roleId }));

    const response = await summaryAs(cookies);

    expect(response.status).toBe(200);
    expect(Object.keys(response.body.data).sort()).toEqual([
      'categories',
      'customerTypes',
      'expenseCategories',
      'paymentMethods',
      'recoveryAreas',
      'units',
    ]);
  });

  it('counts bank accounts only for someone who also manages the business', async () => {
    const roleId = await roleWith('business-and-users', [PERMISSIONS.BUSINESS_MANAGE, PERMISSIONS.USERS_MANAGE]);
    const cookies = await signIn(app, await createTestUser({ roleId }));

    const response = await summaryAs(cookies);

    expect(response.status).toBe(200);
    expect(Object.keys(response.body.data)).toEqual(['users']);
  });

  it('refuses someone signed out (401) and someone without settings access (403)', async () => {
    expect((await request(app).get('/api/settings/summary')).status).toBe(401);

    const roleId = await roleWith('credits-only', [PERMISSIONS.CREDITS_VIEW]);
    const cookies = await signIn(app, await createTestUser({ roleId }));
    expect((await summaryAs(cookies)).status).toBe(403);
  });
});
