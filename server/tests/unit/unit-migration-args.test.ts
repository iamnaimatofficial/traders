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

  it('asks for both units, and no more than two', () => {
    expect(() => parseUnitMigrationArgs([])).toThrow(/old unit and the new unit/i);
    expect(() => parseUnitMigrationArgs(['pcs'])).toThrow(/old unit and the new unit/i);
    expect(() => parseUnitMigrationArgs(['pcs', 'pkt', 'box'])).toThrow(/old unit and the new unit/i);
  });

  it('shows the help without asking for units', () => {
    expect(parseUnitMigrationArgs(['--help']).command).toBe('help');
  });
});
