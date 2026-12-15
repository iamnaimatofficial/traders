import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { usageMonth } from '../modules/storage/r2-usage.js';
import { describeUsage } from '../modules/storage/usage-report.js';

/**
 * `npm run storage:usage` — how many requests this application has made to R2, by month.
 *
 * Read-only. Exit status: 0 on success, 2 when the numbers cannot be read.
 */

async function main(): Promise<number> {
  // Without R2 settings the limits are the free tier's, and the table is still worth showing.
  const policy = env.R2?.usage ?? { enabled: true, classA: env.R2_MONTHLY_CLASS_A_LIMIT, classB: env.R2_MONTHLY_CLASS_B_LIMIT };
  const rows = await prisma.storageUsage.findMany({ orderBy: { month: 'desc' }, take: 12, select: { month: true, classA: true, classB: true } });

  for (const line of describeUsage(rows, policy, usageMonth(new Date()))) console.log(line);
  if (!env.R2) console.log('\nR2 is not configured here, so nothing is being counted now.');
  return 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    console.error(
      error instanceof Error && /StorageUsage/.test(error.message)
        ? 'The usage table is missing: apply the database update first (npx prisma migrate deploy).'
        : error instanceof Error
          ? error.message
          : error,
    );
    process.exitCode = 2;
  })
  .finally(() => prisma.$disconnect());
