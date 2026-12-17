import { prisma } from '../src/config/prisma.js';
import { env } from '../src/config/env.js';
import { APP_NAME } from '../src/config/brand.js';
import { hashPassword } from '../src/modules/auth/auth.service.js';
import { passwordField } from '../src/modules/auth/auth.schema.js';
import { administratorRoleId, ensureSystemRoles } from '../src/modules/roles/role.service.js';
import { ensureDefaultUnits } from '../src/modules/units/unit.service.js';
import { ensureDefaultExpenseCategories } from '../src/modules/expenses/expense-category.service.js';

/**
 * Production seed — safe to run against a live database.
 *
 * It creates only the things a fresh installation cannot work without, and that
 * no shopkeeper should have to type in before they can use the system at all:
 *
 *   - the system roles and their permissions;
 *   - the singleton business settings record;
 *   - starting customer types, units of measure and expense categories;
 *   - one administrator, so somebody can sign in.
 *
 * It creates no customers, no products, no invoices, no payments and no stock.
 * Those are the shop's own records: inventing any of them would put figures on
 * the dashboard and in every report that no trade ever justified, and a
 * shopkeeper would have no way to tell the invented ones from theirs.
 *
 * A sample product catalogue is a separate, optional script — see
 * `seed-products.ts`. Demo trade for manual testing is `seed-dev.ts`, which
 * refuses to run in production.
 *
 * Idempotent. Every step skips what already exists rather than overwriting it,
 * so re-running after an upgrade tops up anything a newer version added without
 * touching a single thing the shop has edited.
 *
 *   npm run db:seed:prod
 */

/**
 * Reads a setting, treating blank as absent.
 *
 * `??` alone is not enough here. A variable set to the empty string is a normal
 * outcome — a Compose file passing `${SEED_ADMIN_EMAIL:-}` through, a CI secret
 * that did not resolve, an operator who deleted a value but left the line — and
 * `??` would take all of those as a deliberate choice. That is how an
 * administrator ends up created with no email address, which is a row nobody
 * can ever sign in as and nobody thought they had asked for.
 */
function setting(name: string): string | undefined {
  const value = process.env[name];
  return value === undefined || value.trim() === '' ? undefined : value;
}

const SEED_ADMIN_EMAIL = setting('SEED_ADMIN_EMAIL') ?? 'admin@naimat.local';
const SEED_ADMIN_NAME = setting('SEED_ADMIN_NAME') ?? 'System Administrator';
const SEED_BUSINESS_NAME = setting('SEED_BUSINESS_NAME') ?? APP_NAME;

/**
 * The development fallback, and the one password this script will never write
 * to a production database.
 *
 * It is printed in the README and committed to this repository, so on a machine
 * reachable from the internet it is not a password at all.
 */
const DEVELOPMENT_PASSWORD = 'ChangeMe123!';

/**
 * Decides the administrator's password, or refuses to create one.
 *
 * In development the well-known default is a convenience and nothing is at
 * risk. In production it is a published credential, so the operator has to
 * choose one — and if they have not, the seed does everything else and leaves
 * the account to the application's own first-run setup screen, where the
 * password is typed by a person and never written to a file.
 */
function resolveAdminPassword(): { password: string } | { skip: string } {
  const supplied = setting('SEED_ADMIN_PASSWORD');

  if (!env.isProduction) return { password: supplied ?? DEVELOPMENT_PASSWORD };

  if (!supplied) {
    return {
      skip:
        'No administrator was created: SEED_ADMIN_PASSWORD is not set.\n' +
        '  Open the application and complete the first-run setup screen, or set\n' +
        '  SEED_ADMIN_PASSWORD (and optionally SEED_ADMIN_EMAIL) and run this again.',
    };
  }

  if (supplied === DEVELOPMENT_PASSWORD) {
    throw new Error(
      `SEED_ADMIN_PASSWORD is the development default, which is published in this repository. Choose a different password for a production database.`,
    );
  }

  // The same rule the setup screen applies, so a seeded account can never be
  // weaker than one a person could create through the application.
  const checked = passwordField.safeParse(supplied);
  if (!checked.success) {
    throw new Error(`SEED_ADMIN_PASSWORD is not acceptable: ${checked.error.issues[0]?.message ?? 'invalid.'}`);
  }

  return { password: supplied };
}

async function main(): Promise<void> {
  console.log(`Seeding ${env.isProduction ? 'a production' : 'a development'} database with starting data only.`);

  // Roles first: a user cannot exist without one. Idempotent, so a database
  // that already ran the migration is left exactly as it is.
  const createdRoles = await ensureSystemRoles();
  console.log(createdRoles > 0 ? `Created ${createdRoles} role(s).` : 'Skipped: roles already exist.');

  const existingUsers = await prisma.user.count();
  if (existingUsers > 0) {
    console.log(`Skipped: ${existingUsers} user(s) already exist.`);
  } else {
    const resolved = resolveAdminPassword();
    if ('skip' in resolved) {
      console.log(resolved.skip);
    } else {
      const admin = await prisma.user.create({
        data: {
          name: SEED_ADMIN_NAME,
          email: SEED_ADMIN_EMAIL.toLowerCase(),
          passwordHash: await hashPassword(resolved.password),
          roleId: await administratorRoleId(),
        },
        select: { id: true, email: true },
      });
      // The password is echoed only when it is the published development one —
      // there is nothing to protect and it saves a trip to the README. A
      // password the operator chose is theirs and is never printed, because
      // shell history and CI logs both keep what this writes.
      console.log(
        resolved.password === DEVELOPMENT_PASSWORD
          ? `Created administrator ${admin.email} (password: ${DEVELOPMENT_PASSWORD} — change it after signing in).`
          : `Created administrator ${admin.email} with the password you supplied.`,
      );
    }
  }

  const business = await prisma.business.findFirst({ select: { id: true } });
  if (business) {
    console.log('Skipped: business settings already exist.');
  } else {
    await prisma.business.create({ data: { name: SEED_BUSINESS_NAME } });
    console.log(`Created the business settings record for "${SEED_BUSINESS_NAME}".`);
  }

  // Starting customer types, matching what first-run setup creates. Customers
  // cannot exist without a type, so these are required reference data rather
  // than sample business records. `skipDuplicates` keeps the seed idempotent
  // and lets it top up an installation created before this step existed.
  const { count } = await prisma.customerType.createMany({
    data: [{ name: 'Regular' }, { name: 'Wholesale' }],
    skipDuplicates: true,
  });
  console.log(count > 0 ? `Created ${count} customer type(s).` : 'Skipped: customer types already exist.');

  // Starting units of measure, on the same footing as customer types: a
  // product cannot exist without a base unit. Idempotent, so it tops up an
  // installation created before units were configurable.
  const units = await ensureDefaultUnits();
  console.log(units > 0 ? `Created ${units} unit(s).` : 'Skipped: units already exist.');

  // Expense headings, on the same footing: the expenses screen needs at least
  // one to record against. Idempotent, so it tops up an older installation.
  const expenseCategories = await ensureDefaultExpenseCategories();
  console.log(
    expenseCategories > 0
      ? `Created ${expenseCategories} expense category(ies).`
      : 'Skipped: expense categories already exist.',
  );

  console.log(
    '\nDone. The system holds no customers, products, sales or stock — those are yours to enter.\n' +
      'A sample product catalogue is available separately: npm run db:seed:products',
  );
}

main()
  .catch((error: unknown) => {
    console.error('Seed failed:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
