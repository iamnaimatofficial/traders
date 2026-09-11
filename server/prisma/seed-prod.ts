import { prisma } from '../src/config/prisma.js';
import { env } from '../src/config/env.js';
import { hashPassword } from '../src/modules/auth/auth.service.js';
import { administratorRoleId, ensureSystemRoles } from '../src/modules/roles/role.service.js';
import { ensureDefaultUnits } from '../src/modules/units/unit.service.js';
import { ensureDefaultExpenseCategories } from '../src/modules/expenses/expense-category.service.js';

/**
 * Development seed.
 *
 * Creates only what the application cannot start without: one administrator and
 * the singleton business record. It deliberately creates NO customers,
 * products, invoices or balances — fabricated operational data would make
 * dashboards and reports untrustworthy, and the plan forbids it.
 *
 * Refuses to run against NODE_ENV=production. In production the first
 * administrator is created through the application's own first-run setup screen
 * so the password is chosen by the operator and never written to a file.
 */

const SEED_ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@naimat.local';
const SEED_ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? 'ChangeMe123!';
const SEED_ADMIN_NAME = process.env.SEED_ADMIN_NAME ?? 'System Administrator';

async function main(): Promise<void> {
  if (env.isProduction) {
    throw new Error('Refusing to seed a production database. Use the first-run setup screen instead.');
  }

  // Roles first: a user cannot exist without one. Idempotent, so a database
  // that already ran the migration is left exactly as it is.
  const createdRoles = await ensureSystemRoles();
  console.log(createdRoles > 0 ? `Created ${createdRoles} role(s).` : 'Seed skipped: roles already exist.');

  const existingUsers = await prisma.user.count();
  if (existingUsers > 0) {
    console.log(`Seed skipped: ${existingUsers} user(s) already exist.`);
  } else {
    const admin = await prisma.user.create({
      data: {
        name: SEED_ADMIN_NAME,
        email: SEED_ADMIN_EMAIL.toLowerCase(),
        passwordHash: await hashPassword(SEED_ADMIN_PASSWORD),
        roleId: await administratorRoleId(),
      },
      select: { id: true, email: true },
    });
    console.log(`Created administrator ${admin.email} (password: ${SEED_ADMIN_PASSWORD} — change it after signing in).`);
  }

  const business = await prisma.business.findFirst({ select: { id: true } });
  if (business) {
    console.log('Seed skipped: business settings already exist.');
  } else {
    await prisma.business.create({ data: { name: 'Naimat Traders' } });
    console.log('Created the business settings record.');
  }

  // Starting customer types, matching what first-run setup creates. Customers
  // cannot exist without a type, so these are required reference data rather
  // than sample business records. `skipDuplicates` keeps the seed idempotent
  // and lets it top up an installation created before this step existed.
  const { count } = await prisma.customerType.createMany({
    data: [{ name: 'Regular' }, { name: 'Wholesale' }],
    skipDuplicates: true,
  });
  console.log(count > 0 ? `Created ${count} customer type(s).` : 'Seed skipped: customer types already exist.');

  // Starting units of measure, on the same footing as customer types: a
  // product cannot exist without a base unit. Idempotent, so it tops up an
  // installation created before units were configurable.
  const units = await ensureDefaultUnits();
  console.log(units > 0 ? `Created ${units} unit(s).` : 'Seed skipped: units already exist.');

  // Expense headings, on the same footing: the expenses screen needs at least
  // one to record against. Idempotent, so it tops up an older installation.
  const expenseCategories = await ensureDefaultExpenseCategories();
  console.log(
    expenseCategories > 0
      ? `Created ${expenseCategories} expense category(ies).`
      : 'Seed skipped: expense categories already exist.',
  );
}

main()
  .catch((error: unknown) => {
    console.error('Seed failed:', error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
