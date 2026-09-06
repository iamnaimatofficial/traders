import { describe, expect, it } from 'vitest';
import { changePasswordSchema, loginSchema, setupSchema } from '../../src/modules/auth/auth.schema.js';
import { createUserSchema, listUsersQuerySchema, updateUserSchema } from '../../src/modules/users/users.schema.js';
import { updateBusinessSchema } from '../../src/modules/business/business.schema.js';

describe('auth schemas', () => {
  it('normalises email casing and whitespace before it reaches the database', () => {
    const parsed = loginSchema.parse({ email: '  Admin@Naimat.LOCAL ', password: 'secret' });
    expect(parsed.email).toBe('admin@naimat.local');
  });

  it('rejects a malformed email', () => {
    expect(loginSchema.safeParse({ email: 'not-an-email', password: 'secret' }).success).toBe(false);
  });

  it('enforces the minimum password length on setup but not on login', () => {
    // Login must accept any string: shortening the rule there would tell an
    // attacker which stored passwords are short.
    expect(loginSchema.safeParse({ email: 'a@b.co', password: 'short' }).success).toBe(true);
    expect(setupSchema.safeParse({ name: 'Admin', email: 'a@b.co', password: 'short' }).success).toBe(false);
  });

  it('defaults the business name during setup', () => {
    const parsed = setupSchema.parse({ name: 'Admin', email: 'a@b.co', password: 'LongEnough1' });
    expect(parsed.businessName).toBe('Naimat Traders');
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
    const base = { name: 'Sara', email: 'a@b.co', password: 'LongEnough1' };
    expect(createUserSchema.safeParse(base).success).toBe(false);
    // A role name is not a role: roles are rows now, so only an id will do.
    expect(createUserSchema.safeParse({ ...base, roleId: 'staff' }).success).toBe(false);
    expect(createUserSchema.safeParse({ ...base, roleId: ROLE_ID }).success).toBe(true);
  });

  it('defaults a user to no routes, so a non-booker is never given a round', () => {
    const parsed = createUserSchema.parse({ name: 'Sara', email: 'a@b.co', password: 'LongEnough1', roleId: ROLE_ID });
    expect(parsed.routeIds).toEqual([]);
  });

  it('de-duplicates route ids so a double-click cannot violate the primary key', () => {
    const parsed = createUserSchema.parse({
      name: 'Sara',
      email: 'a@b.co',
      password: 'LongEnough1',
      roleId: ROLE_ID,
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
