import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseMigrationArgs } from '../../src/scripts/migration-args.js';

describe('parseMigrationArgs', () => {
  it('is a dry run unless told otherwise', () => {
    const parsed = parseMigrationArgs([], '/data/uploads');
    expect(parsed.command).toBe('migrate');
    expect(parsed.options).toMatchObject({
      apply: false,
      sourceDir: path.resolve('/data/uploads'),
      keepOriginalBytes: false,
      verifyPublic: false,
      retries: 3,
    });
  });

  it('applies only when --apply is given', () => {
    expect(parseMigrationArgs(['--apply'], '/data/uploads').options.apply).toBe(true);
  });

  it('reads every option', () => {
    const parsed = parseMigrationArgs(
      [
        '--apply',
        '--source', '/mnt/old-uploads',
        '--report', 'out/report.json',
        '--journal', 'out/journal.jsonl',
        '--keep-original-bytes',
        '--verify-public',
        '--retries', '5',
        '--limit', '10',
        '--only', 'products',
      ],
      '/data/uploads',
    );

    expect(parsed.options).toMatchObject({
      apply: true,
      sourceDir: expect.stringMatching(/old-uploads$/),
      keepOriginalBytes: true,
      verifyPublic: true,
      retries: 5,
      limit: 10,
      only: 'products',
      journalPath: expect.stringMatching(/journal\.jsonl$/),
    });
    expect(parsed.reportPath).toMatch(/report\.json$/);
  });

  it('checks instead of migrating with --verify-all', () => {
    const parsed = parseMigrationArgs(['--verify-all', '--verify-public'], '/data/uploads');
    expect(parsed.command).toBe('verify');
    expect(parsed.options.verifyPublic).toBe(true);
  });

  it('refuses --verify-all together with --apply, which would mean two things at once', () => {
    expect(() => parseMigrationArgs(['--verify-all', '--apply'], '/x')).toThrowError(/together/i);
  });

  it.each([
    [['--only', 'invoices'], /--only/],
    [['--retries', '0'], /--retries/],
    [['--retries', 'many'], /--retries/],
    [['--limit', '-3'], /--limit/],
    [['--delete-local'], /unknown/i],
  ])('refuses %j', (argv, message) => {
    expect(() => parseMigrationArgs(argv as string[], '/x')).toThrowError(message);
  });

  it.each([['--help'], ['-h']])('shows the usage for %s, without doing anything', (flag) => {
    const parsed = parseMigrationArgs([flag], '/x');
    expect(parsed.command).toBe('help');
    expect(parsed.options.apply).toBe(false);
  });

  it('names a report file when none is given, so a run always leaves one', () => {
    expect(parseMigrationArgs([], '/x').reportPath).toMatch(/storage-migration-.*\.json$/);
  });
});
