import { describe, expect, it } from 'vitest';
import { parseUnitMigrationArgs } from '../../src/scripts/unit-migration-args.js';

/** The command line of the unit merge. The names come from whoever runs it, never from the code. */
describe('the unit migration command line', () => {
  it('reads the old unit and the new one, as a dry run', () => {
    expect(parseUnitMigrationArgs(['pcs', 'pkt'])).toMatchObject({
      command: 'migrate',
      options: { from: 'pcs', to: 'pkt', apply: false, skipConflicts: false },
    });
  });

  it('writes only when told to', () => {
    expect(parseUnitMigrationArgs(['--apply', 'ctn', 'carton']).options).toMatchObject({
      from: 'ctn',
      to: 'carton',
      apply: true,
    });
  });

  it('can be told to leave conflicting products alone', () => {
    expect(parseUnitMigrationArgs(['pcs', 'pkt', '--skip-conflicts']).options.skipConflicts).toBe(true);
  });

  it('asks for both units', () => {
    expect(() => parseUnitMigrationArgs([])).toThrow(/old unit and the new unit/i);
    expect(() => parseUnitMigrationArgs(['pcs'])).toThrow(/old unit and the new unit/i);
  });

  it('takes every product when none is named', () => {
    expect(parseUnitMigrationArgs(['pcs', 'pkt']).options.skus).toEqual([]);
  });

  it('reads the words after the two units as the SKUs of the products to change', () => {
    expect(parseUnitMigrationArgs(['--apply', 'pcs', 'pkt', 'SUGAR', 'TEA 250G']).options).toMatchObject({
      from: 'pcs',
      to: 'pkt',
      skus: ['SUGAR', 'TEA 250G'],
    });
  });

  it('refuses an empty SKU instead of changing every product', () => {
    expect(() => parseUnitMigrationArgs(['pcs', 'pkt', ''])).toThrow(/empty/i);
  });

  it('shows the help without asking for units', () => {
    expect(parseUnitMigrationArgs(['--help']).command).toBe('help');
  });
});
