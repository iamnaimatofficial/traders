import path from 'node:path';
import { parseArgs } from 'node:util';
import type { MigrationOptions } from '../modules/storage/migrate-to-r2.js';

/**
 * The command line of `npm run storage:migrate`, read and checked.
 *
 * Kept apart from the script so it can be tested, and so the rule that matters
 * most lives in one visible place: nothing is written unless `--apply` is given.
 */

export const USAGE = `Usage: npm run storage:migrate -- [options]

Moves pictures that are still local files into Cloudflare R2.
With no options it is a DRY RUN: it reads, checks and reports, and writes nothing.

  --apply                 do it: upload, verify, then update the rows
  --source <folder>       the upload folder (default: UPLOAD_DIR)
  --report <file>         where to write the JSON report (default: storage-migration-<time>.json here)
  --journal <file>        append one line per picture as it is dealt with (--apply only)
  --keep-original-bytes   copy the files exactly instead of redrawing them like new uploads
  --verify-public         also fetch each picture from its public address and compare
  --retries <n>           attempts per picture before giving up on it (default 3)
  --limit <n>             stop after n pictures
  --only products|business
  --verify-all            instead of migrating, re-check every picture the database says is in R2
  --help, -h              show this

Local files are never deleted or moved by this command.`;

export interface ParsedMigrationArgs {
  command: 'migrate' | 'verify' | 'help';
  options: MigrationOptions;
  reportPath: string;
}

function positiveInteger(name: string, value: string | undefined, fallback?: number): number | undefined {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value) || Number(value) < 1) throw new Error(`${name} must be a whole number of 1 or more.`);
  return Number(value);
}

export function parseMigrationArgs(argv: string[], defaultSource: string): ParsedMigrationArgs {
  const { values } = parseArgs({
    args: argv,
    allowPositionals: false,
    strict: true,
    options: {
      apply: { type: 'boolean', default: false },
      source: { type: 'string' },
      report: { type: 'string' },
      journal: { type: 'string' },
      'keep-original-bytes': { type: 'boolean', default: false },
      'verify-public': { type: 'boolean', default: false },
      retries: { type: 'string' },
      limit: { type: 'string' },
      only: { type: 'string' },
      'verify-all': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  if (values['verify-all'] && values.apply) {
    throw new Error('--verify-all and --apply cannot be used together: one checks, the other changes.');
  }
  if (values.only !== undefined && values.only !== 'products' && values.only !== 'business') {
    throw new Error('--only must be products or business.');
  }

  const limit = positiveInteger('--limit', values.limit);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');

  return {
    command: values.help ? 'help' : values['verify-all'] ? 'verify' : 'migrate',
    options: {
      apply: values.apply ?? false,
      sourceDir: path.resolve(values.source ?? defaultSource),
      keepOriginalBytes: values['keep-original-bytes'] ?? false,
      verifyPublic: values['verify-public'] ?? false,
      retries: positiveInteger('--retries', values.retries, 3)!,
      ...(limit === undefined ? {} : { limit }),
      ...(values.only === undefined ? {} : { only: values.only }),
      ...(values.journal === undefined ? {} : { journalPath: path.resolve(values.journal) }),
    },
    reportPath: path.resolve(values.report ?? `storage-migration-${stamp}.json`),
  };
}
