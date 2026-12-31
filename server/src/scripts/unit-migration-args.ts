import path from 'node:path';
import { parseArgs } from 'node:util';
import type { UnitMigrationOptions } from '../modules/units/migrate-unit.js';

/**
 * The command line of `npm run units:migrate`, read and checked.
 *
 * The two units are given as plain words rather than as `--from`/`--to`: Windows
 * PowerShell can swallow the `--` npm needs before a flag, and words still arrive.
 */

export const USAGE = `Usage:
  npm run units:migrate:dry -- <old unit> <new unit> [SKU ...]   shows what would change
  npm run units:migrate -- <old unit> <new unit> [SKU ...]       does it

Moves products and their saved records from the old unit to the new one, for two
units that mean the same thing. Quantities and prices are not recalculated.

With no SKU it moves every product and switches the old unit off. With SKUs it
moves only those products, and the old unit stays on. Put quotes around a SKU
that has a space in it: "TEA 250G".

  --skip-conflicts   move the rest, leaving products where the two units differ
  --report <file>    where to write the JSON record of an apply (default: unit-migration-<time>.json here)
  --help, -h         show this

Take a database backup first: there is no undo.`;

export interface ParsedUnitMigrationArgs {
  command: 'migrate' | 'help';
  options: Required<UnitMigrationOptions>;
  reportPath: string;
}

export function parseUnitMigrationArgs(argv: string[]): ParsedUnitMigrationArgs {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    strict: true,
    options: {
      apply: { type: 'boolean', default: false },
      'skip-conflicts': { type: 'boolean', default: false },
      report: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  const [from = '', to = '', ...skus] = positionals;
  if (!values.help && (!from.trim() || !to.trim())) {
    throw new Error('Give the old unit and the new unit, for example: pcs pkt');
  }
  // An empty one is a list that went wrong; read as "no SKU" it would change every product.
  if (!values.help && skus.some((sku) => !sku.trim())) throw new Error('One of the SKUs is empty.');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');

  return {
    command: values.help ? 'help' : 'migrate',
    options: { from, to, skus, apply: values.apply ?? false, skipConflicts: values['skip-conflicts'] ?? false },
    reportPath: path.resolve(values.report ?? `unit-migration-${stamp}.json`),
  };
}
