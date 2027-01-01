import { writeFile } from 'node:fs/promises';
import { prisma } from '../config/prisma.js';
import { migrateUnit } from '../modules/units/migrate-unit.js';
import type { UnitMigrationReport } from '../modules/units/migrate-unit.js';
import { USAGE, parseUnitMigrationArgs } from './unit-migration-args.js';

/**
 * `npm run units:migrate:dry` and `npm run units:migrate` — merge one unit into another.
 *
 * Exit status: 0 when done, 1 when conflicts stopped it, 2 when it could not start.
 */

function print(report: UnitMigrationReport): void {
  const { from, to, products, history, conflicts, nothingToChange } = report;
  console.log(`\n"${from.name}" -> "${to.name}"\n`);
  console.log(`Products: ${products.length}`);
  for (const product of products) console.log(`  ${product.change.padEnd(13)} ${product.name} (${product.sku})`);
  console.log(
    `Saved lines: ${history.invoiceLines} on invoices, ${history.returnLines} on returns, ${history.stockMovements} stock movements, ` +
      `${history.orderLines} on booked orders`,
  );
  if (nothingToChange.length > 0) {
    console.log(`\nChosen, but not using "${from.name}": ${nothingToChange.length} product(s)`);
    for (const product of nothingToChange) console.log(`  ${product.name} (${product.sku})`);
  }
  if (conflicts.length > 0) {
    console.log(`\nConflicts: ${conflicts.length} product(s) where the two units are not the same amount`);
    for (const conflict of conflicts) console.log(`  ${conflict.name} (${conflict.sku}): ${conflict.reason}`);
  }
}

async function main(): Promise<number> {
  let parsed;
  try {
    parsed = parseUnitMigrationArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`);
    return 2;
  }
  const { command, options, reportPath } = parsed;
  if (command === 'help') {
    console.log(USAGE);
    return 0;
  }

  console.log(options.apply ? 'APPLYING.' : 'DRY RUN: nothing in the database changes.');
  const someOnly = options.skus.length > 0;
  console.log(someOnly ? `Only the ${options.skus.length} product(s) named.` : 'Every product.');
  const report = await migrateUnit(prisma, options);
  print(report);

  const words = [report.from.name, report.to.name, ...options.skus];
  const again = `npm run units:migrate -- ${words.map((word) => (/^[\w.-]+$/.test(word) ? word : `"${word}"`)).join(' ')}`;
  const total =
    report.products.length + Object.values(report.history).reduce((sum, lines) => sum + lines, 0);
  if (!options.apply && total === 0 && !report.oldUnitSwitchedOff) {
    console.log('\nNothing left to move.');
    return 0;
  }
  if (!options.apply) {
    console.log(
      report.conflicts.length > 0
        ? `\nNothing has been changed. Sort out the conflicts in Products, or leave those products as they are with:\n  ${again} --skip-conflicts`
        : `\nNothing has been changed. To do it (after a backup):\n  ${again}`,
    );
    return 0;
  }
  if (report.blocked) {
    console.log(`\nNOTHING WAS CHANGED because of the conflicts above. Sort them out, or run:\n  ${again} --skip-conflicts`);
    return 1;
  }

  console.log(
    report.oldUnitSwitchedOff
      ? `\nDone. "${report.from.name}" is now switched off.`
      : `\nDone.${
          someOnly
            ? ` "${report.from.name}" stays on for the products you did not name.`
            : report.conflicts.length > 0
              ? ` "${report.from.name}" stays on: the products above still use it.`
              : ''
        }`,
  );
  if (total > 0) {
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
    console.log(`Record of what changed: ${reportPath}`);
  }
  return 0;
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
