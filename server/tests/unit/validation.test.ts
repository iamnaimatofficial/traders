import { describe, expect, it } from 'vitest';
import { changePasswordSchema, loginSchema, setupSchema } from '../../src/modules/auth/auth.schema.js';
import { createUserSchema, listUsersQuerySchema, updateUserSchema } from '../../src/modules/users/users.schema.js';
import { updateBusinessSchema } from '../../src/modules/business/business.schema.js';
import { APP_NAME } from '../../src/config/brand.js';

describe('auth schemas', () => {
  it('trims the sign-in identifier', () => {
    const parsed = loginSchema.parse({ identifier: '  Admin@Naimat.LOCAL ', password: 'secret' });
    expect(parsed.identifier).toBe('Admin@Naimat.LOCAL');
  });

  it('accepts a phone number as the identifier, in any of the ways it is written', () => {
    // The login box takes one field for either identifier. Shape is not judged
    // here — the service decides which column to look in, and an identifier
    // that matches nothing fails as "incorrect" like any other wrong value.
    for (const identifier of ['03001234567', '+92 300 1234567', '0300-1234567']) {
      expect(loginSchema.safeParse({ identifier, password: 'secret' }).success).toBe(true);
    }
  });

  it('requires an identifier', () => {
    expect(loginSchema.safeParse({ identifier: '   ', password: 'secret' }).success).toBe(false);
  });

  it('enforces the minimum password length on setup but not on login', () => {
    // Login must accept any string: shortening the rule there would tell an
    // attacker which stored passwords are short.
    expect(loginSchema.safeParse({ identifier: 'a@b.co', password: 'short' }).success).toBe(true);
    expect(setupSchema.safeParse({ name: 'Admin', email: 'a@b.co', password: 'short' }).success).toBe(false);
  });

  it('defaults the business name during setup', () => {
    const parsed = setupSchema.parse({ name: 'Admin', email: 'a@b.co', password: 'LongEnough1' });
    expect(parsed.businessName).toBe(APP_NAME);
  });

  it('requires the new password to differ from the current one', () => {
    const result = changePasswordSchema.safeParse({ currentPassword: 'Repeated1!', newPassword: 'Repeated1!' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(['newPassword']);
    }
  });
});

describe('user schemas', () => {
  const ROLE_ID = '22222222-2222-4222-8222-222222222222';
  const AREA_ID = '33333333-3333-4333-8333-333333333333';

  it('applies list defaults so an unfiltered request is still paginated', () => {
    const parsed = listUsersQuerySchema.parse({});
    expect(parsed).toMatchObject({ page: 1, pageSize: 25, status: 'all', roleId: 'all', search: '' });
  });

  it('caps page size so a client cannot request the whole table', () => {
    expect(listUsersQuerySchema.safeParse({ pageSize: 5000 }).success).toBe(false);
  });

  it('rejects a non-positive page number', () => {
    expect(listUsersQuerySchema.safeParse({ page: 0 }).success).toBe(false);
  });

  it('requires a role when creating a user', () => {
    const base = { name: 'Sara', phone: '03001234567', password: 'LongEnough1', salary: '50000' };
    expect(createUserSchema.safeParse(base).success).toBe(false);
    // A role name is not a role: roles are rows now, so only an id will do.
    expect(createUserSchema.safeParse({ ...base, roleId: 'staff' }).success).toBe(false);
    expect(createUserSchema.safeParse({ ...base, roleId: ROLE_ID }).success).toBe(true);
  });

  it('defaults a user to no routes, so a non-booker is never given a round', () => {
    const parsed = createUserSchema.parse({
      name: 'Sara',
      phone: '03001234567',
      password: 'LongEnough1',
      roleId: ROLE_ID,
      salary: '50000',
    });
    expect(parsed.routeIds).toEqual([]);
  });

  it('de-duplicates route ids so a double-click cannot violate the primary key', () => {
    const parsed = createUserSchema.parse({
      name: 'Sara',
      phone: '03001234567',
      password: 'LongEnough1',
      roleId: ROLE_ID,
      salary: '50000',
      routeIds: [AREA_ID, AREA_ID],
    });
    expect(parsed.routeIds).toEqual([AREA_ID]);
  });

  it('caps the number of routes one person can be given', () => {
    const tooMany = Array.from({ length: 51 }, (_, index) =>
      `11111111-1111-4111-8111-${String(index).padStart(12, '0')}`,
    );
    expect(
      updateUserSchema.safeParse({ routeIds: tooMany }).success,
    ).toBe(false);
  });

  it('rejects an empty update rather than issuing a no-op write', () => {
    expect(updateUserSchema.safeParse({}).success).toBe(false);
  });

  it('rejects a blank password on update instead of clearing the credential', () => {
    expect(updateUserSchema.safeParse({ password: '' }).success).toBe(false);
  });

  describe('identity and pay', () => {
    const base = { name: 'Sara', phone: '03001234567', password: 'LongEnough1', roleId: ROLE_ID, salary: '50000' };

    it('requires a phone number but not an email', () => {
      // Between the two identifiers one has to be guaranteed, and the phone is
      // the one everybody in this trade has.
      const { phone: _phone, ...withoutPhone } = base;
      expect(createUserSchema.safeParse(withoutPhone).success).toBe(false);
      expect(createUserSchema.safeParse(base).success).toBe(true);
      expect(createUserSchema.safeParse({ ...base, email: 'sara@naimat.test' }).success).toBe(true);
    });

    it('normalises the phone so one number has one spelling', () => {
      for (const written of ['0300-1234567', '0300 123 4567', '(0300) 1234567']) {
        expect(createUserSchema.parse({ ...base, phone: written }).phone).toBe('03001234567');
      }
      // A leading + is meaning, not punctuation: it separates an international
      // number from a local one that would otherwise look identical.
      expect(createUserSchema.parse({ ...base, phone: '+92 300 1234567' }).phone).toBe('+923001234567');
    });

    it('reads a blank optional field as "not given" and a missing one as "leave alone"', () => {
      // The distinction the `.optional()` ordering exists to preserve: a patch
      // that never mentions the address must not clear it.
      expect(createUserSchema.parse({ ...base, email: '', cnic: '', address: '' })).toMatchObject({
        email: null,
        cnic: null,
        address: null,
      });
      expect(updateUserSchema.parse({ active: false })).toEqual({ active: false });
    });

    it('stores a CNIC canonically however it was typed', () => {
      for (const written of ['3520212345671', '35202-1234567-1', '35202 1234567 1']) {
        expect(createUserSchema.parse({ ...base, cnic: written }).cnic).toBe('35202-1234567-1');
      }
      expect(createUserSchema.safeParse({ ...base, cnic: '12345' }).success).toBe(false);
    });

    it('requires a salary for a fixed-salary user and a rate for a commission one', () => {
      const fixed = { ...base, salaryType: 'FIXED' as const };
      expect(createUserSchema.safeParse({ ...fixed, salary: '0' }).success).toBe(false);
      expect(createUserSchema.safeParse({ ...fixed, salary: '50000' }).success).toBe(true);

      const commission = { ...base, salaryType: 'COMMISSION' as const, salary: '0' };
      expect(createUserSchema.safeParse({ ...commission, commissionRate: '0' }).success).toBe(false);
      expect(createUserSchema.safeParse({ ...commission, commissionRate: '2.5' }).success).toBe(true);
    });

    it('answers a pay figure that is not a number with a message for that field, not a crash', () => {
      for (const salaryType of ['FIXED', 'COMMISSION'] as const) {
        const result = createUserSchema.safeParse({ ...base, salaryType, salary: 'lots', commissionRate: 'a lot' });
        expect(result.success).toBe(false);
        if (!result.success) {
          const fields = result.error.issues.map((issue) => issue.path[0]);
          expect(fields).toContain(salaryType === 'FIXED' ? 'salary' : 'commissionRate');
        }
      }
    });

    it('judges the pay pair only once the rest of the form is right, so one fix is not buried under another', () => {
      const result = createUserSchema.safeParse({ name: 'A', phone: '12', password: 'short', roleId: 'not-a-role', salary: '0' });
      expect(result.success).toBe(false);
      if (!result.success) {
        const fields = result.error.issues.map((issue) => issue.path[0]);
        expect(fields).toEqual(expect.arrayContaining(['name', 'phone', 'password', 'roleId']));
        expect(fields).not.toContain('salary');
      }
    });

    it('puts the pay error on the field the operator has to fix', () => {
      const result = createUserSchema.safeParse({ ...base, salaryType: 'COMMISSION', salary: '0' });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues.map((issue) => issue.path)).toContainEqual(['commissionRate']);
      }
    });

    it('refuses a commission rate above 100%', () => {
      expect(
        createUserSchema.safeParse({ ...base, salaryType: 'COMMISSION', salary: '0', commissionRate: '150' }).success,
      ).toBe(false);
    });

    it('refuses a joining date in the future', () => {
      const nextYear = new Date(Date.now() + 365 * 86_400_000).toISOString();
      expect(createUserSchema.safeParse({ ...base, joiningDate: nextYear }).success).toBe(false);
      expect(createUserSchema.safeParse({ ...base, joiningDate: '2020-01-15' }).success).toBe(true);
    });
  });
});

describe('business settings schema', () => {
  const valid = {
    name: 'Naimat Traders',
    invoicePrefix: 'NT-',
    currency: 'PKR',
    timezone: 'Asia/Karachi',
    defaultPaymentMethod: 'Cash',
    lowStockThreshold: 5,
  };

  it('accepts a complete settings payload', () => {
    expect(updateBusinessSchema.safeParse(valid).success).toBe(true);
  });

  it('converts blank optional text to null so columns do not hold empty strings', () => {
    const parsed = updateBusinessSchema.parse({ ...valid, address: '   ' });
    expect(parsed.address).toBeNull();
  });

  it('keeps the phone list in the order it was given', () => {
    const parsed = updateBusinessSchema.parse({
      ...valid,
      phones: [
        { label: 'Shop', number: '+92 42 35700001' },
        { label: null, number: '+92 300 1234567' },
      ],
    });
    expect(parsed.phones).toEqual([
      { label: 'Shop', number: '+92 42 35700001' },
      { label: null, number: '+92 300 1234567' },
    ]);
  });

  it('treats a missing phone list as an empty one, so an older client can still save', () => {
    expect(updateBusinessSchema.parse(valid).phones).toEqual([]);
  });

  it('drops a wholly blank row rather than refusing the save', () => {
    // The settings form leaves an empty row behind when a number is cleared;
    // rejecting it would block a save the user has no way to understand.
    const parsed = updateBusinessSchema.parse({
      ...valid,
      phones: [{ label: '', number: '  ' }, { label: null, number: '+92 300 1234567' }],
    });
    expect(parsed.phones).toEqual([{ label: null, number: '+92 300 1234567' }]);
  });

  it('rejects a row that names a line but gives no number', () => {
    const result = updateBusinessSchema.safeParse({
      ...valid,
      phones: [{ label: 'Accounts', number: '' }],
    });
    expect(result.success).toBe(false);
  });

  it('refuses more numbers than the letterhead can print', () => {
    const five = Array.from({ length: 5 }, (_, index) => ({ label: null, number: `030000000${index}` }));
    expect(updateBusinessSchema.safeParse({ ...valid, phones: five }).success).toBe(false);
    expect(updateBusinessSchema.safeParse({ ...valid, phones: five.slice(0, 4) }).success).toBe(true);
  });

  it('rejects an invoice prefix with characters unsafe in a document reference', () => {
    expect(updateBusinessSchema.safeParse({ ...valid, invoicePrefix: '../NT' }).success).toBe(false);
    expect(updateBusinessSchema.safeParse({ ...valid, invoicePrefix: 'NT 1' }).success).toBe(false);
    expect(updateBusinessSchema.safeParse({ ...valid, invoicePrefix: 'NT-2026/' }).success).toBe(true);
  });

  it('rejects a negative low-stock threshold', () => {
    expect(updateBusinessSchema.safeParse({ ...valid, lowStockThreshold: -1 }).success).toBe(false);
  });

  it('stores a blank invoice note as null, so the document prints no note', () => {
    expect(updateBusinessSchema.parse({ ...valid, invoiceNote: '   ' }).invoiceNote).toBeNull();
    expect(updateBusinessSchema.parse({ ...valid, invoiceNote: ' Check stock on the spot. ' }).invoiceNote).toBe(
      'Check stock on the spot.',
    );
    expect(updateBusinessSchema.safeParse({ ...valid, invoiceNote: 'x'.repeat(301) }).success).toBe(false);
  });

  it('coerces a numeric string threshold submitted by an HTML form', () => {
    expect(updateBusinessSchema.parse({ ...valid, lowStockThreshold: '12.5' }).lowStockThreshold).toBe(12.5);
  });

  it('rejects a default customer type that is not a UUID', () => {
    expect(updateBusinessSchema.safeParse({ ...valid, defaultCustomerTypeId: 'Regular' }).success).toBe(false);
  });
});
