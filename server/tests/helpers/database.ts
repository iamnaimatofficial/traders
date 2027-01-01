import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import request from 'supertest';
import type { Express } from 'express';
import { prisma } from '../../src/config/prisma.js';
import { createApp } from '../../src/app.js';
import { hashPassword } from '../../src/modules/auth/auth.service.js';
import { ensureSystemRoles } from '../../src/modules/roles/role.service.js';

/**
 * Integration test harness.
 *
 * Integration tests exercise real HTTP through supertest against a real
 * PostgreSQL database — mocking Prisma would not prove that transactions,
 * constraints or cascades behave correctly, which is the whole point of these
 * tests. When TEST_DATABASE_URL is absent the suites skip rather than fail, so
 * a machine without PostgreSQL can still run the unit tests and the build.
 */

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

/**
 * Reachability probe.
 *
 * Configuration alone is not enough — a developer machine may have the variable
 * set but no server running. The probe opens a throwaway connection so the
 * suites can skip cleanly instead of failing with a connection error that looks
 * like a broken test.
 */
async function probeDatabase(): Promise<boolean> {
  if (!TEST_DATABASE_URL) return false;

  // Prisma 7 takes a driver adapter rather than a `datasources` override, so the
  // probe points its own `pg` connection at the test database explicitly.
  const client = new PrismaClient({ adapter: new PrismaPg({ connectionString: TEST_DATABASE_URL }) });
  try {
    await client.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  } finally {
    await client.$disconnect();
  }
}

export const databaseAvailable = await probeDatabase();

/** Printed when a suite is skipped, so a green run is never misread as verified. */
export const SKIP_REASON = TEST_DATABASE_URL
  ? `Integration tests skipped: cannot reach the test database at ${TEST_DATABASE_URL.replace(/:[^:@]*@/, ':***@')}.`
  : 'Integration tests skipped: TEST_DATABASE_URL is not set.';

let migrated = false;

/**
 * Applies migrations to the test database once per process.
 *
 * `DATABASE_URL` is set explicitly rather than relying on the root `.env`, so
 * the CLI can only ever reach the test database — pointing it at development
 * data by accident would destroy it.
 *
 * Passed as a single command string: a shell is needed on Windows, where `npx`
 * is a `.cmd` shim, and Node warns when a shell is combined with an args array.
 */
export function migrateTestDatabase(): void {
  if (migrated || !databaseAvailable) return;
  execSync('npx prisma migrate deploy', {
    cwd: serverRoot,
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
    stdio: 'inherit',
  });
  migrated = true;
}

/**
 * Empties every table between tests. TRUNCATE ... CASCADE resets the whole graph
 * in one statement, and RESTART IDENTITY keeps sequences predictable.
 */
export async function resetDatabase(): Promise<void> {
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      "CustomerRecoveryCache", "CustomerTransaction", "SupplierTransaction", "StockTransaction",
      "OrderBookingItem", "OrderBooking", "SalesReturnSource", "SalesReturnItem", "SalesReturn", "InvoiceItem", "Invoice", "Payment", "Expense", "ExpenseCategory", "CashCount",
      "PaymentMethod", "BankAccount", "RecoverySettings",
      "ProductUnit", "Product", "Unit", "Category", "Customer", "CustomerType",
      "UserRoute", "RecoveryArea", "Supplier",
      "Business", "User", "RolePermission", "Role", "StorageUsage", "ShopDesign", "ShopPicture"
    RESTART IDENTITY CASCADE
  `);
}

export interface SeededUser {
  id: string;
  /** Always set by the helper, so a test can sign in by either identifier. */
  phone: string;
  email: string;
  password: string;
  /** The slug of the role the user holds. */
  role: string;
  roleId: string;
}

/**
 * Creates a user directly, bypassing HTTP, so tests can arrange preconditions.
 *
 * `role` is a role *slug* — `administrator`, `staff`, `order-booker`, or one a
 * test created itself. The system roles are seeded on demand, because
 * `resetDatabase` truncates them along with everything else.
 */
export async function createTestUser(
  overrides: Partial<{
    name: string;
    phone: string;
    email: string;
    password: string;
    role: string;
    roleId: string;
    active: boolean;
  }> = {},
): Promise<SeededUser> {
  const password = overrides.password ?? 'CorrectHorse1!';
  const email = (overrides.email ?? `user-${Math.random().toString(36).slice(2, 10)}@naimat.test`).toLowerCase();
  // Unique per user and shaped like a real Pakistani mobile, so the phone is a
  // usable sign-in identifier rather than a placeholder the login path rejects.
  const phone = overrides.phone ?? `+9230${Math.floor(Math.random() * 100_000_000).toString().padStart(8, '0')}`;

  let roleId = overrides.roleId;
  let slug = overrides.role ?? 'staff';

  if (!roleId) {
    await ensureSystemRoles();
    const role = await prisma.role.findUnique({ where: { slug }, select: { id: true } });
    if (!role) throw new Error(`No role with slug "${slug}". Create it first, or use a system role.`);
    roleId = role.id;
  } else {
    const role = await prisma.role.findUniqueOrThrow({ where: { id: roleId }, select: { slug: true } });
    slug = role.slug;
  }

  const user = await prisma.user.create({
    data: {
      name: overrides.name ?? 'Test User',
      phone,
      email,
      passwordHash: await hashPassword(password),
      roleId,
      active: overrides.active ?? true,
    },
    select: { id: true, phone: true, email: true },
  });
  return { ...user, phone, email, password, role: slug, roleId };
}

/**
 * Resolves a role slug to its id, seeding the system roles if the last reset
 * removed them. Tests assert on the slug because an id is unreadable, but the
 * API only ever speaks in ids.
 */
export async function roleIdBySlug(slug: string): Promise<string> {
  await ensureSystemRoles();
  const role = await prisma.role.findUnique({ where: { slug }, select: { id: true } });
  if (!role) throw new Error(`No role with slug "${slug}".`);
  return role.id;
}

/** Reads back the slug of the role a user currently holds. */
export async function roleSlugOf(userId: string): Promise<string> {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { role: { select: { slug: true } } } });
  return user.role.slug;
}

export async function createBusinessRecord(name = 'Naimat Traders'): Promise<void> {
  await prisma.business.create({ data: { name } });
}

export function testApp(): Express {
  return createApp();
}

/**
 * Signs in over HTTP and returns the Set-Cookie values, so authenticated
 * requests in tests travel the same path a browser would.
 */
export async function signIn(
  app: Express,
  user: { email: string; password: string },
  /** Which identifier to sign in with. Defaults to the email. */
  using: { identifier?: string } = {},
): Promise<string[]> {
  const response = await request(app)
    .post('/api/auth/login')
    .send({ identifier: using.identifier ?? user.email, password: user.password })
    .expect(200);

  const cookies = response.headers['set-cookie'];
  if (!cookies) throw new Error('Sign-in did not return a session cookie.');
  return Array.isArray(cookies) ? cookies : [cookies];
}
