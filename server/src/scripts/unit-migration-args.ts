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
  npm run units:migrate:dry -- <old unit> <new unit>   shows what would change
  npm run units:migrate -- <old unit> <new unit>       does it

Moves every product and saved record from the old unit to the new one, for two
units that mean the same thing. Quantities and prices are not recalculated.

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

  const [from = '', to = ''] = positionals;
  if (!values.help && (positionals.length !== 2 || !from.trim() || !to.trim())) {
    throw new Error('Give the old unit and the new unit, for example: pcs pkt');
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');

  return {
    command: values.help ? 'help' : 'migrate',
    options: { from, to, apply: values.apply ?? false, skipConflicts: values['skip-conflicts'] ?? false },
    reportPath: path.resolve(values.report ?? `unit-migration-${stamp}.json`),
  };
}
