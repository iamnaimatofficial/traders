import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { migrateImages, verifyMigrated } from '../modules/storage/migrate-to-r2.js';
import type { EntryResult } from '../modules/storage/migrate-to-r2.js';
import { r2Store } from '../modules/storage/r2-store.js';
import { USAGE, parseMigrationArgs } from './migration-args.js';

/**
 * `npm run storage:migrate` — moves local pictures into R2. See docs/R2-STORAGE.md.
 *
 * Exit status: 0 when nothing failed, 1 when any picture failed (the rest are
 * still done), 2 when it could not start.
 */

const mb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(2)} MB`;

function describeEntry(entry: EntryResult): string {
  const target = entry.key ? ` -> ${entry.key}` : '';
  const why = entry.reason ? `  (${entry.reason})` : '';
  return `  ${entry.status.padEnd(13)} ${entry.table.padEnd(8)} ${entry.id}  ${entry.path}${target}${why}`;
}

async function main(): Promise<number> {
  let parsed;
  try {
    parsed = parseMigrationArgs(process.argv.slice(2), env.UPLOAD_ROOT);
  } catch (error) {
    console.error(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`);
    return 2;
  }
  const { command, options, reportPath } = parsed;
  if (command === 'help') {
    console.log(USAGE);
    return 0;
  }
  const store = r2Store();

  if (command === 'verify') {
    if (!store) {
      console.error('R2 is not configured: set CLOUDFLARE_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME and R2_PUBLIC_URL.');
      return 2;
    }
    const result = await verifyMigrated({ prisma, store }, { verifyPublic: options.verifyPublic });
    console.log(`Checked ${result.checked} picture(s) in R2${options.verifyPublic ? ' and at their public addresses' : ''}.`);
    for (const problem of result.problems) console.log(`  PROBLEM ${problem.table} ${problem.id}  ${problem.key}  (${problem.reason})`);
    if (result.stoppedEarly) {
      console.log(`\nSTOPPED EARLY: ${result.stoppedEarly.reason}. ${result.stoppedEarly.notChecked} picture(s) were not checked.`);
    }
    console.log(
      result.problems.length > 0
        ? `${result.problems.length} problem(s) found.`
        : result.stoppedEarly
          ? 'Nothing wrong was found in what was checked, but not everything was checked.'
          : 'Everything is where the database says it is.',
    );
    return result.problems.length === 0 && !result.stoppedEarly ? 0 : 1;
  }

  if (options.apply && !store) {
    console.error('R2 is not configured, so there is nowhere to copy to. Set CLOUDFLARE_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME and R2_PUBLIC_URL.');
    return 2;
  }

  console.log(
    options.apply
      ? 'APPLYING: pictures are uploaded and verified, then their rows are updated. Local files are not touched.'
      : 'DRY RUN: nothing is uploaded and nothing in the database changes.' +
          (store ? '' : ' (R2 is not configured, so what it already holds is not checked.)'),
  );
  console.log(`Reading pictures from ${options.sourceDir}\n`);

  const report = await migrateImages(options, { prisma, store, onEntry: (entry) => console.log(describeEntry(entry)) });

  await mkdir(path.dirname(reportPath), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);

  const { counts } = report;
  console.log(
    `\n${report.mode === 'apply' ? 'Done' : 'Dry run finished'}: ` +
      `${counts.succeeded + counts['would-migrate']} ${report.mode === 'apply' ? 'moved' : 'would move'}, ` +
      `${counts.duplicate} already in R2, ${counts.failed} failed, ${counts.skipped} skipped, ` +
      `${report.alreadyMigrated} were done before.`,
  );
  console.log(`Size: ${mb(report.totals.bytesBefore)} on disk, ${mb(report.totals.bytesAfter)} in R2.`);
  if (report.sharedContent.length > 0) console.log(`${report.sharedContent.length} file(s) are used by more than one record.`);
  if (report.localFilesNotReferenced.length > 0) console.log(`${report.localFilesNotReferenced.length} local file(s) are not used by any unfinished record; they are listed in the report.`);
  console.log(`Report: ${reportPath}`);
  if (report.stoppedEarly) {
    console.log(
      `\nSTOPPED EARLY: ${report.stoppedEarly.reason}. ${report.stoppedEarly.notAttempted} picture(s) were not attempted and are untouched.`,
    );
  }
  if (counts.failed > 0) console.log('Run the same command again to retry what failed.');
  if (report.mode === 'dry-run') console.log('Nothing has been changed. Add --apply to do it for real.');

  return counts.failed > 0 || report.stoppedEarly ? 1 : 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 2;
  })
  .finally(() => prisma.$disconnect());
