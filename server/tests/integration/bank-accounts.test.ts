import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/config/prisma.js';
import { bankAccountLabel } from '../../src/modules/bank-accounts/bank-account.service.js';
import { ensureDefaultPaymentMethods } from '../../src/modules/payment-methods/payment-method.service.js';
import {
  SKIP_REASON,
  createBusinessRecord,
  createTestUser,
  databaseAvailable,
  migrateTestDatabase,
  resetDatabase,
  signIn,
  testApp,
} from '../helpers/database.js';

const suite = databaseAvailable ? describe : describe.skip;
if (!databaseAvailable) console.warn(SKIP_REASON);

interface BankAccountBody {
  id: string;
  bankName: string;
  accountTitle: string;
  accountNumber: string;
  iban: string | null;
  paymentMethod: { id: string; name: string } | null;
  isDefault: boolean;
  active: boolean;
}

/**
 * Bank accounts: where the shop's money goes into and comes out of.
 *
 * The rules worth a test are the ones that keep the list trustworthy — exactly one
 * default, never an inactive one, no two active accounts sharing a number — and
 * the two that are decided by the database rather than the service, because a
 * read-then-write check in the service loses to a concurrent request.
 */
suite('bank accounts', () => {
  let app: Express;
  let adminCookies: string[];
  let staffCookies: string[];
  /** The standard methods' ids, by name. */
  let methodId: Record<string, string>;

  beforeAll(() => {
    migrateTestDatabase();
    app = testApp();
  });

  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await resetDatabase();
    await createBusinessRecord();
    adminCookies = await signIn(app, await createTestUser({ name: 'Owner', role: 'administrator' }));
    staffCookies = await signIn(app, await createTestUser({ role: 'staff' }));

    // `resetDatabase` truncates reference data; an account needs a method to name.
    await ensureDefaultPaymentMethods();
    const methods = await prisma.paymentMethod.findMany({ select: { id: true, name: true } });
    methodId = Object.fromEntries(methods.map((method) => [method.name, method.id]));
  });

  const accountFixture = (overrides: Record<string, unknown> = {}) => ({
    paymentMethodId: methodId.Bank,
    bankName: 'Meezan Bank',
    accountTitle: 'Naimat Traders',
    accountNumber: '0101-2345678',
    ...overrides,
  });

  const create = (overrides: Record<string, unknown> = {}, cookies = adminCookies) =>
    request(app).post('/api/bank-accounts').set('Cookie', cookies).send(accountFixture(overrides));

  const patch = (id: string, body: Record<string, unknown>, cookies = adminCookies) =>
    request(app).patch(`/api/bank-accounts/${id}`).set('Cookie', cookies).send(body);

  const list = async (query = ''): Promise<BankAccountBody[]> => {
    const response = await request(app).get(`/api/bank-accounts${query}`).set('Cookie', adminCookies).expect(200);
    return response.body.data as BankAccountBody[];
  };

  /** Creates an account and returns its body, failing the test if it is refused. */
  const make = async (overrides: Record<string, unknown> = {}): Promise<BankAccountBody> => {
    const response = await create(overrides).expect(201);
    return response.body.data as BankAccountBody;
  };

  describe('the default account', () => {
    it('makes the first account the default', async () => {
      const response = await create().expect(201);

      expect(response.body.data).toMatchObject({
        bankName: 'Meezan Bank',
        accountTitle: 'Naimat Traders',
        accountNumber: '0101-2345678',
        iban: null,
        isDefault: true,
        active: true,
      });
    });

    it('does not make a second account the default', async () => {
      await make();
      const second = await create({ bankName: 'JazzCash', accountNumber: '0300-1112223' }).expect(201);

      expect(second.body.data.isDefault).toBe(false);
    });

    it('moves the default when another account is made default', async () => {
      const first = await make();
      const second = await make({ bankName: 'JazzCash', accountNumber: '0300-1112223' });

      const response = await patch(second.id, { isDefault: true }).expect(200);
      expect(response.body.data.isDefault).toBe(true);

      const byId = new Map((await list()).map((row) => [row.id, row.isDefault]));
      expect(byId.get(second.id)).toBe(true);
      expect(byId.get(first.id)).toBe(false);
    });

    it('leaves exactly one default when two make-default requests race', async () => {
      // Both requests clear the old default and then set their own. Whichever
      // commits second would leave two defaults without the partial unique
      // index, so this is the test that proves the index is doing the work.
      await make();
      const second = await make({ bankName: 'JazzCash', accountNumber: '0300-1112223' });
      const third = await make({ bankName: 'HBL', accountNumber: '5001-7770001' });

      const [a, b] = await Promise.all([patch(second.id, { isDefault: true }), patch(third.id, { isDefault: true })]);

      expect([200, 409]).toContain(a.status);
      expect([200, 409]).toContain(b.status);
      expect([a.status, b.status]).toContain(200);
      expect(await prisma.bankAccount.count({ where: { isDefault: true } })).toBe(1);
    });

    it('has the database refuse a default that is not active', async () => {
      // The service never writes this state on purpose; the CHECK constraint is
      // what keeps a concurrent pair of requests from producing it.
      const only = await make();

      await expect(
        prisma.bankAccount.update({ where: { id: only.id }, data: { active: false } }),
      ).rejects.toThrow();
      await expect(
        prisma.bankAccount.create({
          data: {
            bankName: 'JazzCash',
            accountTitle: 'Naimat Traders',
            accountNumber: '0300-1112223',
            isDefault: true,
            active: false,
          },
        }),
      ).rejects.toThrow();

      expect(await prisma.bankAccount.findUniqueOrThrow({ where: { id: only.id } })).toMatchObject({
        active: true,
        isDefault: true,
      });
    });

    it('answers 409 when a request would leave the default inactive because another request made it the default first', async () => {
      // Request B deactivates the second account having read it as a plain
      // account; before it writes, request A promotes that account to default.
      // Without the CHECK constraint B's write would commit and leave an inactive
      // default behind.
      const first = await make();
      const second = await make({ bankName: 'JazzCash', accountNumber: '0300-1112223' });

      let release!: () => void;
      const hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      let holding!: () => void;
      const holdStarted = new Promise<void>((resolve) => {
        holding = resolve;
      });

      // Request A: a transaction that promotes `second` and stays open, holding the row lock.
      const promoter = prisma.$transaction(async (tx) => {
        await tx.bankAccount.updateMany({ where: { isDefault: true, id: { not: second.id } }, data: { isDefault: false } });
        await tx.bankAccount.update({ where: { id: second.id }, data: { isDefault: true } });
        holding();
        await hold;
      });
      await holdStarted;

      // Request B: reads `second` as a non-default and then waits on A's row lock.
      const deactivation = patch(second.id, { active: false }).then((response) => response);

      // Let B reach the lock wait before A commits.
      const deadline = Date.now() + 10_000;
      for (;;) {
        const waiting = await prisma.$queryRaw<{ n: bigint }[]>`
          SELECT count(*) AS n FROM pg_stat_activity
          WHERE wait_event_type = 'Lock' AND query ILIKE '%BankAccount%' AND datname = current_database()`;
        if (Number(waiting[0]?.n ?? 0) > 0) break;
        if (Date.now() > deadline) throw new Error('The second request never reached the row lock.');
        await new Promise((resolve) => setTimeout(resolve, 25));
      }

      release();
      await promoter;
      const response = await deactivation;

      expect(response.status).toBe(409);
      expect(response.body.error.message).toBe('Another change to the default happened at the same time. Try again.');
      expect(await prisma.bankAccount.findUniqueOrThrow({ where: { id: second.id } })).toMatchObject({
        active: true,
        isDefault: true,
      });
      expect((await prisma.bankAccount.findUniqueOrThrow({ where: { id: first.id } })).isDefault).toBe(false);
    });

    it('refuses to deactivate the default while another active account exists', async () => {
      const first = await make();
      await make({ bankName: 'JazzCash', accountNumber: '0300-1112223' });

      const response = await patch(first.id, { active: false }).expect(409);

      expect(response.body.error.message).toBe('Choose another default before deactivating this account.');
      const stored = await prisma.bankAccount.findUniqueOrThrow({ where: { id: first.id } });
      expect(stored).toMatchObject({ active: true, isDefault: true });
    });

    it('lets the default go once another account has taken over', async () => {
      const first = await make();
      const second = await make({ bankName: 'JazzCash', accountNumber: '0300-1112223' });
      await patch(second.id, { isDefault: true }).expect(200);

      const response = await patch(first.id, { active: false }).expect(200);

      expect(response.body.data).toMatchObject({ active: false, isDefault: false });
    });

    it('lets the only active account be deactivated, leaving no default', async () => {
      const only = await make();

      const response = await patch(only.id, { active: false }).expect(200);

      expect(response.body.data).toMatchObject({ active: false, isDefault: false });
      expect(await prisma.bankAccount.count({ where: { isDefault: true } })).toBe(0);
    });

    it('treats an inactive account as no obstacle to deactivating the default', async () => {
      const first = await make();
      const second = await make({ bankName: 'JazzCash', accountNumber: '0300-1112223' });
      // The second account is inactive, so the first is again the only active one.
      await patch(second.id, { active: false }).expect(200);

      await patch(first.id, { active: false }).expect(200);
    });

    it('never makes a reactivated account the default', async () => {
      const first = await make();
      const second = await make({ bankName: 'JazzCash', accountNumber: '0300-1112223' });
      await patch(second.id, { isDefault: true }).expect(200);
      await patch(first.id, { active: false }).expect(200);

      const response = await patch(first.id, { active: true }).expect(200);

      expect(response.body.data).toMatchObject({ active: true, isDefault: false });
      const byId = new Map((await list()).map((row) => [row.id, row.isDefault]));
      expect(byId.get(second.id)).toBe(true);
    });

    it('does not promote a reactivated account when the shop has no default', async () => {
      const only = await make();
      await patch(only.id, { active: false }).expect(200);

      const response = await patch(only.id, { active: true }).expect(200);

      expect(response.body.data.isDefault).toBe(false);
    });

    it('makes a new account the default when the only default was deactivated', async () => {
      const only = await make();
      await patch(only.id, { active: false }).expect(200);

      const response = await create({ bankName: 'JazzCash', accountNumber: '0300-1112223' }).expect(201);

      expect(response.body.data.isDefault).toBe(true);
    });

    it('refuses to make an inactive account the default', async () => {
      await make();
      const second = await make({ bankName: 'JazzCash', accountNumber: '0300-1112223' });
      await patch(second.id, { active: false }).expect(200);

      const response = await patch(second.id, { isDefault: true }).expect(422);

      expect(response.body.error.details.fieldErrors.isDefault).toBeDefined();
      expect(await prisma.bankAccount.count({ where: { isDefault: true } })).toBe(1);
    });

    it('lets an account be reactivated and made the default in one edit', async () => {
      const first = await make();
      const second = await make({ bankName: 'JazzCash', accountNumber: '0300-1112223' });
      await patch(second.id, { active: false }).expect(200);

      const response = await patch(second.id, { active: true, isDefault: true }).expect(200);

      expect(response.body.data).toMatchObject({ active: true, isDefault: true });
      const byId = new Map((await list()).map((row) => [row.id, row.isDefault]));
      expect(byId.get(first.id)).toBe(false);
    });
  });

  describe('account numbers', () => {
    it('refuses a duplicate number among active accounts', async () => {
      await make();

      const response = await create({ bankName: 'Another Bank' }).expect(409);

      expect(response.body.error.details.fieldErrors.accountNumber).toEqual([
        'Another active account already has this number.',
      ]);
      expect(await prisma.bankAccount.count()).toBe(1);
    });

    it('allows a number that belongs to an inactive account', async () => {
      const old = await make();
      await patch(old.id, { active: false }).expect(200);

      await create({ bankName: 'Replacement Bank' }).expect(201);
    });

    it('refuses to reactivate an account whose number an active account now uses', async () => {
      const old = await make();
      await patch(old.id, { active: false }).expect(200);
      await create({ bankName: 'Replacement Bank' }).expect(201);

      const response = await patch(old.id, { active: true }).expect(409);

      expect(response.body.error.details.fieldErrors.accountNumber).toEqual([
        'Another active account already has this number.',
      ]);
      expect((await prisma.bankAccount.findUniqueOrThrow({ where: { id: old.id } })).active).toBe(false);
    });

    it('refuses to edit a number onto one another active account holds', async () => {
      await make();
      const second = await make({ bankName: 'JazzCash', accountNumber: '0300-1112223' });

      const response = await patch(second.id, { accountNumber: '0101-2345678' }).expect(409);

      expect(response.body.error.details.fieldErrors.accountNumber).toEqual([
        'Another active account already has this number.',
      ]);
    });

    it('does not count an account as a duplicate of itself', async () => {
      const only = await make();

      await patch(only.id, { accountNumber: only.accountNumber, bankName: 'Meezan Bank Ltd' }).expect(200);
    });

    it('trims the number before comparing', async () => {
      await make();

      await create({ accountNumber: '  0101-2345678  ' }).expect(409);
    });
  });

  describe('the IBAN', () => {
    it('normalises the IBAN and rejects a malformed one', async () => {
      const response = await create({ iban: 'pk36 scbl 0000 0011 2345 6702' }).expect(201);
      expect(response.body.data.iban).toBe('PK36SCBL0000001123456702');
      expect((await prisma.bankAccount.findUniqueOrThrow({ where: { id: response.body.data.id } })).iban).toBe(
        'PK36SCBL0000001123456702',
      );

      const bad = await create({ accountNumber: '0300-1112223', iban: 'XX' }).expect(422);
      expect(bad.body.error.details.fieldErrors.iban).toBeDefined();
    });

    it('rejects a malformed IBAN on edit too', async () => {
      const account = await make();

      const response = await patch(account.id, { iban: 'PK36-SCBL!' }).expect(422);

      expect(response.body.error.details.fieldErrors.iban).toBeDefined();
    });

    it('normalises an IBAN on edit and clears it when blanked', async () => {
      const account = await make();

      const set = await patch(account.id, { iban: ' pk36scbl0000001123456702 ' }).expect(200);
      expect(set.body.data.iban).toBe('PK36SCBL0000001123456702');

      const blanked = await patch(account.id, { iban: '' }).expect(200);
      expect(blanked.body.data.iban).toBeNull();

      await patch(account.id, { iban: 'PK36SCBL0000001123456702' }).expect(200);
      const nulled = await patch(account.id, { iban: null }).expect(200);
      expect(nulled.body.data.iban).toBeNull();
    });

    it('treats a blank IBAN on create as none', async () => {
      const response = await create({ iban: '   ' }).expect(201);
      expect(response.body.data.iban).toBeNull();
    });
  });

  describe('field limits', () => {
    it.each([
      ['an empty bank name', { bankName: '' }, 'bankName'],
      ['a bank name over 80 characters', { bankName: 'B'.repeat(81) }, 'bankName'],
      ['an empty account title', { accountTitle: '  ' }, 'accountTitle'],
      ['an account title over 120 characters', { accountTitle: 'T'.repeat(121) }, 'accountTitle'],
      ['an account number under 4 characters', { accountNumber: ' 123 ' }, 'accountNumber'],
      ['an account number over 40 characters', { accountNumber: '9'.repeat(41) }, 'accountNumber'],
    ])('refuses %s', async (_label, overrides, field) => {
      const response = await create(overrides).expect(422);
      expect(response.body.error.details.fieldErrors[field]).toBeDefined();
    });

    it('accepts values at the limits and trims what it stores', async () => {
      const response = await create({
        bankName: ` ${'B'.repeat(80)} `,
        accountTitle: 'T'.repeat(120),
        accountNumber: ` ${'9'.repeat(40)} `,
      }).expect(201);

      expect(response.body.data.bankName).toBe('B'.repeat(80));
      expect(response.body.data.accountNumber).toBe('9'.repeat(40));
    });

    it('refuses an edit that changes nothing', async () => {
      const account = await make();
      await patch(account.id, {}).expect(422);
    });

    it('only accepts isDefault: true, since a default is replaced, never simply unset', async () => {
      const account = await make();
      const response = await patch(account.id, { isDefault: false }).expect(422);
      expect(response.body.error.details.fieldErrors.isDefault).toBeDefined();
    });

    it('does not let a create request pick the default or the active flag', async () => {
      await make();
      const response = await create({ bankName: 'JazzCash', accountNumber: '0300-1112223', isDefault: true, active: false });

      expect(response.status).toBe(201);
      expect(response.body.data).toMatchObject({ isDefault: false, active: true });
    });

    it('answers 404 for an account that does not exist', async () => {
      await patch('2f0c3b5e-7c7a-4f0e-9a43-0a1f3a6f9b11', { bankName: 'Ghost Bank' }).expect(404);
    });
  });

  describe('editing', () => {
    it('changes the bank name, title and number', async () => {
      const account = await make();

      const response = await patch(account.id, {
        bankName: 'Meezan Bank Ltd',
        accountTitle: 'Naimat Traders & Sons',
        accountNumber: '0101-7654321',
      }).expect(200);

      expect(response.body.data).toMatchObject({
        id: account.id,
        bankName: 'Meezan Bank Ltd',
        accountTitle: 'Naimat Traders & Sons',
        accountNumber: '0101-7654321',
        isDefault: true,
        active: true,
      });
    });
  });

  describe('the payment method', () => {
    it('stores the method that reaches the account and answers with its name', async () => {
      const response = await create({
        paymentMethodId: methodId.JazzCash,
        bankName: 'JazzCash',
        accountNumber: '0300-1112223',
      }).expect(201);

      expect(response.body.data.paymentMethod).toEqual({ id: methodId.JazzCash, name: 'JazzCash' });
    });

    it('requires a method on create', async () => {
      const response = await create({ paymentMethodId: undefined }).expect(422);
      expect(response.body.error.details.fieldErrors.paymentMethodId).toBeDefined();
      expect(await prisma.bankAccount.count()).toBe(0);
    });

    it('refuses cash, since money in the drawer is in no account', async () => {
      const response = await create({ paymentMethodId: methodId.Cash }).expect(422);
      expect(response.body.error.details.fieldErrors.paymentMethodId).toEqual([
        'Cash does not go into a bank account. Choose Bank or a wallet.',
      ]);
      expect(await prisma.bankAccount.count()).toBe(0);
    });

    it('refuses a method that is retired or does not exist', async () => {
      await prisma.paymentMethod.update({ where: { id: methodId.Easypaisa }, data: { active: false } });

      for (const paymentMethodId of [methodId.Easypaisa, '2f0c3b5e-7c7a-4f0e-9a43-0a1f3a6f9b11']) {
        const response = await create({ paymentMethodId }).expect(422);
        expect(response.body.error.details.fieldErrors.paymentMethodId).toEqual(['Choose an active payment method.']);
      }
      expect(await prisma.bankAccount.count()).toBe(0);
    });

    it('changes the method on edit, and refuses cash there too', async () => {
      const account = await make();

      const moved = await patch(account.id, { paymentMethodId: methodId.Easypaisa }).expect(200);
      expect(moved.body.data.paymentMethod).toEqual({ id: methodId.Easypaisa, name: 'Easypaisa' });

      const refused = await patch(account.id, { paymentMethodId: methodId.Cash }).expect(422);
      expect(refused.body.error.details.fieldErrors.paymentMethodId).toBeDefined();
      expect((await prisma.bankAccount.findUniqueOrThrow({ where: { id: account.id } })).paymentMethodId).toBe(
        methodId.Easypaisa,
      );
    });

    it('still edits an account whose method has since been retired', async () => {
      const account = await make({ paymentMethodId: methodId.JazzCash, bankName: 'JazzCash' });
      await prisma.paymentMethod.update({ where: { id: methodId.JazzCash }, data: { active: false } });

      // Sending the method it already has is not a change, so it is not checked.
      const response = await patch(account.id, {
        paymentMethodId: methodId.JazzCash,
        accountTitle: 'Naimat Traders & Sons',
      }).expect(200);
      expect(response.body.data).toMatchObject({
        accountTitle: 'Naimat Traders & Sons',
        paymentMethod: { id: methodId.JazzCash, name: 'JazzCash' },
      });
    });
  });

  describe('listing', () => {
    it('lists default first, then by bank name, with inactive accounts included by default', async () => {
      const zeta = await make({ bankName: 'Zeta Bank', accountNumber: '1000-0000001' });
      await make({ bankName: 'Beta Bank', accountNumber: '1000-0000002' });
      const alpha = await make({ bankName: 'Alpha Bank', accountNumber: '1000-0000003' });
      await patch(alpha.id, { active: false }).expect(200);

      const rows = await list();

      expect(rows.map((row) => row.bankName)).toEqual(['Zeta Bank', 'Alpha Bank', 'Beta Bank']);
      expect(rows[0]?.id).toBe(zeta.id);
    });

    it('lists active accounts, default first, for any signed-in user', async () => {
      await make({ bankName: 'Zeta Bank', accountNumber: '1000-0000001' });
      await make({ bankName: 'Beta Bank', accountNumber: '1000-0000002' });
      const alpha = await make({ bankName: 'Alpha Bank', accountNumber: '1000-0000003' });
      await patch(alpha.id, { active: false }).expect(200);

      const response = await request(app).get('/api/bank-accounts?active=true').set('Cookie', staffCookies).expect(200);

      const rows = response.body.data as BankAccountBody[];
      expect(rows.map((row) => row.bankName)).toEqual(['Zeta Bank', 'Beta Bank']);
      expect(rows[0]?.isDefault).toBe(true);
      // Not paginated: a shop has a handful of accounts.
      expect(response.body.meta).toBeUndefined();
    });

    it('can list only the inactive accounts', async () => {
      await make({ bankName: 'Zeta Bank', accountNumber: '1000-0000001' });
      const beta = await make({ bankName: 'Beta Bank', accountNumber: '1000-0000002' });
      await patch(beta.id, { active: false }).expect(200);

      const rows = await list('?active=false');

      expect(rows.map((row) => row.bankName)).toEqual(['Beta Bank']);
    });

    it('rejects an active filter that is not true or false', async () => {
      await request(app).get('/api/bank-accounts?active=maybe').set('Cookie', adminCookies).expect(422);
    });

    it('refuses anyone who is not signed in', async () => {
      await request(app).get('/api/bank-accounts').expect(401);
    });

    it('exposes the fields the client needs and nothing about balances', async () => {
      await make({ iban: 'PK36SCBL0000001123456702' });

      const [row] = await list();

      expect(Object.keys(row!).sort()).toEqual(
        [
          'accountNumber',
          'accountTitle',
          'active',
          'bankName',
          'createdAt',
          'iban',
          'id',
          'isDefault',
          'paymentMethod',
          'updatedAt',
        ].sort(),
      );
      expect(row!.paymentMethod).toEqual({ id: methodId.Bank, name: 'Bank' });
    });
  });

  describe('permissions', () => {
    it('refuses create and edit without business.manage', async () => {
      const account = await make();

      await create({ accountNumber: '0300-1112223' }, staffCookies).expect(403);
      await patch(account.id, { bankName: 'Sneaky Bank' }, staffCookies).expect(403);

      expect(await prisma.bankAccount.count()).toBe(1);
      expect((await prisma.bankAccount.findUniqueOrThrow({ where: { id: account.id } })).bankName).toBe('Meezan Bank');
    });
  });

  describe('the label snapshot', () => {
    it('joins the bank name and account number with a middle dot', () => {
      expect(bankAccountLabel({ bankName: 'Meezan Bank', accountNumber: '0101-2345678' })).toBe(
        'Meezan Bank · 0101-2345678',
      );
    });
  });
});
