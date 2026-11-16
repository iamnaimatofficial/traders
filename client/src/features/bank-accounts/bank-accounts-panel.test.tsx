import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { renderWithProviders } from '@/test/render';
import { administrator, staffUser } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub } from '@/test/api-mock';
import { PERMISSIONS } from '@/features/auth/permissions';
import { Toaster } from '@/components/ui/toaster';
import { SettingsLayout } from '@/features/settings/settings-layout';
import { SettingsSectionPage } from '@/features/settings/settings-section-page';
import { BankAccountsPanel } from './bank-accounts-panel';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });

const hbl = {
  id: '11111111-1111-4111-8111-111111111111',
  bankName: 'HBL',
  accountTitle: 'Naimat Traders',
  accountNumber: '1234567890',
  iban: 'PK36SCBL0000001123456702',
  paymentMethod: { id: 'm-Bank', name: 'Bank' } as { id: string; name: string } | null,
  isDefault: true,
  active: true,
  createdAt: '2026-08-01T09:00:00.000Z',
  updatedAt: '2026-08-01T09:00:00.000Z',
};

const meezan = {
  ...hbl,
  id: '22222222-2222-4222-8222-222222222222',
  bankName: 'Meezan Bank',
  accountNumber: '9876543210',
  iban: null,
  isDefault: false,
};

const allied = {
  ...hbl,
  id: '33333333-3333-4333-8333-333333333333',
  bankName: 'Allied Bank',
  accountNumber: '5555555555',
  iban: null,
  // From before accounts named a method, in a shop that had no Bank to backfill it with.
  paymentMethod: null,
  isDefault: false,
  active: false,
};

const method = (name: string, isCash: boolean) => ({
  id: `m-${name}`,
  name,
  isCash,
  active: true,
  usageCount: 0,
  createdAt: '2026-08-01T09:00:00.000Z',
  updatedAt: '2026-08-01T09:00:00.000Z',
});

/** The standard set, as the server lists it: cash first, then by name. */
const methods = {
  status: 200,
  body: {
    data: [
      method('Cash', true),
      method('Bank', false),
      method('Easypaisa', false),
      method('JazzCash', false),
      method('Other', false),
    ],
    meta: { total: 5, page: 1, pageSize: 100, pageCount: 1 },
  },
};

const BASE = { 'GET /api/auth/me': dataResponse(admin), 'GET /api/payment-methods': methods };

const rowOf = (text: string) => screen.getByText(text).closest('tr') as HTMLElement;

describe('BankAccountsPanel', () => {
  it('lists accounts with the default marked', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/bank-accounts': dataResponse([hbl, meezan, allied]) });
    renderWithProviders(<BankAccountsPanel />, { user: admin });

    await screen.findByText('HBL');
    const defaultRow = rowOf('HBL');
    expect(within(defaultRow).getByText('Naimat Traders')).toBeInTheDocument();
    expect(within(defaultRow).getByText('1234567890')).toBeInTheDocument();
    expect(within(defaultRow).getByText('Default')).toBeInTheDocument();
    expect(within(defaultRow).getByText('Bank')).toBeInTheDocument();
    // "Make default" is for the others; the default is already it.
    expect(within(defaultRow).queryByRole('button', { name: /make default/i })).not.toBeInTheDocument();

    const otherRow = rowOf('Meezan Bank');
    expect(within(otherRow).queryByText('Default')).not.toBeInTheDocument();
    expect(within(otherRow).getByRole('button', { name: /make default/i })).toBeInTheDocument();

    // Everything is listed, so a closed account can be brought back.
    const closedRow = rowOf('Allied Bank');
    expect(within(closedRow).getByText('Inactive')).toBeInTheDocument();
    expect(within(closedRow).getByText('Not set')).toBeInTheDocument();
    expect(within(closedRow).getByRole('button', { name: /reactivate/i })).toBeInTheDocument();
    // An inactive account cannot be the default: the server refuses it, so it is not offered.
    expect(within(closedRow).queryByRole('button', { name: /make default/i })).not.toBeInTheDocument();

    // Asked for with no filter: the active-only list belongs to the payment pickers.
    expect(stub.calls.find((call) => call.key === 'GET /api/bank-accounts')?.url).not.toContain('active=');
  });

  it('shows an IBAN in groups of four, in the list and when editing', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/bank-accounts': dataResponse([hbl]) });
    renderWithProviders(<BankAccountsPanel />, { user: admin });

    const row = (await screen.findByText('HBL')).closest('tr') as HTMLElement;
    expect(within(row).getByText('PK36 SCBL 0000 0011 2345 6702')).toBeInTheDocument();

    await userEvent.click(within(row).getByRole('button', { name: /edit/i }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(/iban/i)).toHaveValue('PK36 SCBL 0000 0011 2345 6702');
  });

  it('adds an account and shows server field errors on the right field', async () => {
    const duplicate = 'Another active account already has this number.';
    stub = stubFetch({
      ...BASE,
      'GET /api/bank-accounts': dataResponse([hbl]),
      'POST /api/bank-accounts': errorResponse(409, 'DUPLICATE_RECORD', duplicate, { accountNumber: [duplicate] }),
    });
    renderWithProviders(<BankAccountsPanel />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: /add account/i }));
    const dialog = await screen.findByRole('dialog');
    // A new account starts on Bank once the methods arrive.
    await waitFor(() => expect(within(dialog).getByLabelText(/payment method/i)).toHaveValue('m-Bank'));
    await userEvent.type(within(dialog).getByLabelText(/wallet name/i), 'Meezan Bank');
    await userEvent.type(within(dialog).getByLabelText(/account title/i), 'Naimat Traders');
    await userEvent.type(within(dialog).getByLabelText(/account number/i), ' 1234567890 ');
    await userEvent.type(within(dialog).getByLabelText(/iban/i), 'pk36 scbl 0000 0011 2345 6702');
    await userEvent.click(within(dialog).getByRole('button', { name: /create account/i }));

    // Under Account number, not in a banner and not on another field.
    expect(await within(dialog).findByText(duplicate)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/account number/i)).toHaveAttribute('aria-invalid', 'true');
    expect(within(dialog).getByLabelText(/wallet name/i)).not.toHaveAttribute('aria-invalid', 'true');
    expect(within(dialog).getByLabelText(/iban/i)).not.toHaveAttribute('aria-invalid', 'true');

    const post = stub.calls.find((call) => call.key === 'POST /api/bank-accounts');
    // Trimmed, and the IBAN as typed: the server removes the spaces and upper-cases it.
    expect(post?.body).toEqual({
      paymentMethodId: 'm-Bank',
      bankName: 'Meezan Bank',
      accountTitle: 'Naimat Traders',
      accountNumber: '1234567890',
      iban: 'pk36 scbl 0000 0011 2345 6702',
    });
  });

  it('leaves the IBAN out of a new account when it is blank, and refreshes every bank-account list', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/bank-accounts': dataResponse([]),
      'POST /api/bank-accounts': dataResponse({ ...hbl, iban: null }, 201),
    });
    renderWithProviders(<BankAccountsPanel />, { user: admin });

    // An empty list offers the same control in its empty state as in the header.
    await userEvent.click((await screen.findAllByRole('button', { name: /add account/i }))[0]!);
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByLabelText(/payment method/i)).toHaveValue('m-Bank'));
    await userEvent.type(within(dialog).getByLabelText(/wallet name/i), 'HBL');
    await userEvent.type(within(dialog).getByLabelText(/account title/i), 'Naimat Traders');
    await userEvent.type(within(dialog).getByLabelText(/account number/i), '1234567890');
    await userEvent.click(within(dialog).getByRole('button', { name: /create account/i }));

    await waitFor(() => {
      const post = stub?.calls.find((call) => call.key === 'POST /api/bank-accounts');
      expect(post?.body).toEqual({
        bankName: 'HBL',
        accountTitle: 'Naimat Traders',
        accountNumber: '1234567890',
        paymentMethodId: 'm-Bank',
      });
    });
    // The dialog closes, and the list is read again.
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(stub.calls.filter((call) => call.key === 'GET /api/bank-accounts')).toHaveLength(2);
  });

  it('checks the fields before anything is sent', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/bank-accounts': dataResponse([hbl]) });
    renderWithProviders(<BankAccountsPanel />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: /add account/i }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/account number/i), '123');
    await userEvent.type(within(dialog).getByLabelText(/iban/i), 'not an iban');
    await userEvent.click(within(dialog).getByRole('button', { name: /create account/i }));

    expect(await within(dialog).findByText('Bank or wallet name is required.')).toBeInTheDocument();
    expect(within(dialog).getByText('Account title is required.')).toBeInTheDocument();
    expect(within(dialog).getByText('Account number must be at least 4 characters.')).toBeInTheDocument();
    expect(within(dialog).getByText(/enter a valid iban/i)).toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === 'POST /api/bank-accounts')).toBe(false);
  });

  it('sends only what changed when an account is edited, and null to clear the IBAN', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/bank-accounts': dataResponse([hbl]),
      [`PATCH /api/bank-accounts/${hbl.id}`]: dataResponse({ ...hbl, iban: null }),
    });
    renderWithProviders(<BankAccountsPanel />, { user: admin });

    const row = (await screen.findByText('HBL')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /edit/i }));
    const dialog = await screen.findByRole('dialog');

    // Nothing to save until something changes.
    expect(within(dialog).getByRole('button', { name: /save changes/i })).toBeDisabled();

    await userEvent.clear(within(dialog).getByLabelText(/iban/i));
    await userEvent.click(within(dialog).getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      const patch = stub?.calls.find((call) => call.key === `PATCH /api/bank-accounts/${hbl.id}`);
      expect(patch?.body).toEqual({ iban: null });
    });
  });

  describe('the payment method', () => {
    const optionNames = (select: HTMLElement) =>
      within(select)
        .getAllByRole('option')
        .map((option) => option.textContent);

    it('offers the non-cash methods and names a wallet after the one chosen', async () => {
      stub = stubFetch({
        ...BASE,
        'GET /api/bank-accounts': dataResponse([hbl]),
        'POST /api/bank-accounts': dataResponse({ ...meezan, paymentMethod: { id: 'm-JazzCash', name: 'JazzCash' } }, 201),
      });
      renderWithProviders(<BankAccountsPanel />, { user: admin });

      await userEvent.click(await screen.findByRole('button', { name: /add account/i }));
      const dialog = await screen.findByRole('dialog');
      const select = within(dialog).getByLabelText(/payment method/i);
      const name = within(dialog).getByLabelText(/wallet name/i);
      await waitFor(() => expect(select).toHaveValue('m-Bank'));

      // Cash is in no account, so it is not offered.
      expect(optionNames(select)).toEqual(['Bank', 'Easypaisa', 'JazzCash', 'Other']);

      await userEvent.selectOptions(select, 'JazzCash');
      expect(name).toHaveValue('JazzCash');
      // Still the previous method's name, so it follows the method.
      await userEvent.selectOptions(select, 'Easypaisa');
      expect(name).toHaveValue('Easypaisa');
      // A bank account is named after its bank, not "Bank".
      await userEvent.selectOptions(select, 'Bank');
      expect(name).toHaveValue('');

      // A name the administrator typed is theirs.
      await userEvent.type(name, 'Mobilink wallet');
      await userEvent.selectOptions(select, 'JazzCash');
      expect(name).toHaveValue('Mobilink wallet');

      await userEvent.type(within(dialog).getByLabelText(/account title/i), 'Naimat Traders');
      await userEvent.type(within(dialog).getByLabelText(/account number/i), '03001112223');
      await userEvent.click(within(dialog).getByRole('button', { name: /create account/i }));

      await waitFor(() => {
        const post = stub?.calls.find((call) => call.key === 'POST /api/bank-accounts');
        expect(post?.body).toMatchObject({ paymentMethodId: 'm-JazzCash', bankName: 'Mobilink wallet' });
      });
    });

    it('sends a changed method on edit, and leaves a bank name alone', async () => {
      stub = stubFetch({
        ...BASE,
        'GET /api/bank-accounts': dataResponse([hbl]),
        [`PATCH /api/bank-accounts/${hbl.id}`]: dataResponse({
          ...hbl,
          paymentMethod: { id: 'm-Easypaisa', name: 'Easypaisa' },
        }),
      });
      renderWithProviders(<BankAccountsPanel />, { user: admin });

      await screen.findByText('HBL');
      await userEvent.click(within(rowOf('HBL')).getByRole('button', { name: /edit/i }));
      const dialog = await screen.findByRole('dialog');
      const select = within(dialog).getByLabelText(/payment method/i);
      expect(select).toHaveValue('m-Bank');

      await userEvent.selectOptions(select, 'Easypaisa');
      expect(within(dialog).getByLabelText(/wallet name/i)).toHaveValue('HBL');
      await userEvent.click(within(dialog).getByRole('button', { name: /save changes/i }));

      await waitFor(() => {
        const patch = stub?.calls.find((call) => call.key === `PATCH /api/bank-accounts/${hbl.id}`);
        expect(patch?.body).toEqual({ paymentMethodId: 'm-Easypaisa' });
      });
    });

    it('keeps a retired method on show when editing, and never sends it back', async () => {
      const wallet = { ...meezan, bankName: 'SadaPay', paymentMethod: { id: 'm-SadaPay', name: 'SadaPay' } };
      stub = stubFetch({
        ...BASE,
        'GET /api/bank-accounts': dataResponse([hbl, wallet]),
        [`PATCH /api/bank-accounts/${wallet.id}`]: dataResponse({ ...wallet, accountTitle: 'Naimat & Sons' }),
      });
      renderWithProviders(<BankAccountsPanel />, { user: admin });

      // By number: the name is in the row twice, as the account and as its method.
      await screen.findByText('9876543210');
      await userEvent.click(within(rowOf('9876543210')).getByRole('button', { name: /edit/i }));
      const dialog = await screen.findByRole('dialog');
      const select = within(dialog).getByLabelText(/payment method/i);
      await waitFor(() => expect(select).toHaveValue('m-SadaPay'));
      expect(within(select).getByRole('option', { name: 'SadaPay (not active)' })).toBeDisabled();

      const title = within(dialog).getByLabelText(/account title/i);
      await userEvent.clear(title);
      await userEvent.type(title, 'Naimat & Sons');
      await userEvent.click(within(dialog).getByRole('button', { name: /save changes/i }));

      await waitFor(() => {
        const patch = stub?.calls.find((call) => call.key === `PATCH /api/bank-accounts/${wallet.id}`);
        expect(patch?.body).toEqual({ accountTitle: 'Naimat & Sons' });
      });
    });

    it('asks for a method on an account that has none', async () => {
      stub = stubFetch({ ...BASE, 'GET /api/bank-accounts': dataResponse([hbl, allied]) });
      renderWithProviders(<BankAccountsPanel />, { user: admin });

      await screen.findByText('Allied Bank');
      await userEvent.click(within(rowOf('Allied Bank')).getByRole('button', { name: /edit/i }));
      const dialog = await screen.findByRole('dialog');
      const select = within(dialog).getByLabelText(/payment method/i);
      await waitFor(() => expect(optionNames(select)).toContain('Bank'));
      // Not quietly given one: which method reaches it is the administrator's call.
      expect(select).toHaveValue('');

      await userEvent.type(within(dialog).getByLabelText(/account title/i), ' & Sons');
      await userEvent.click(within(dialog).getByRole('button', { name: /save changes/i }));

      expect(await within(dialog).findByText('Choose the payment method for this account.')).toBeInTheDocument();
      expect(stub.calls.some((call) => call.key.startsWith('PATCH'))).toBe(false);
    });
  });

  it('makes another account the default', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/bank-accounts': dataResponse([hbl, meezan]),
      [`PATCH /api/bank-accounts/${meezan.id}`]: dataResponse({ ...meezan, isDefault: true }),
    });
    renderWithProviders(<BankAccountsPanel />, { user: admin });

    await screen.findByText('Meezan Bank');
    await userEvent.click(within(rowOf('Meezan Bank')).getByRole('button', { name: /make default/i }));

    await waitFor(() => {
      const patch = stub?.calls.find((call) => call.key === `PATCH /api/bank-accounts/${meezan.id}`);
      expect(patch?.body).toEqual({ isDefault: true });
    });
    // The list is read again, so the badge moves to the account that now holds it.
    await waitFor(() =>
      expect(stub?.calls.filter((call) => call.key === 'GET /api/bank-accounts')).toHaveLength(2),
    );
  });

  it('disables Deactivate on the default with the hint', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/bank-accounts': dataResponse([hbl, meezan]),
      [`PATCH /api/bank-accounts/${meezan.id}`]: dataResponse({ ...meezan, active: false }),
    });
    renderWithProviders(<BankAccountsPanel />, { user: admin });

    await screen.findByText('HBL');
    const defaultRow = rowOf('HBL');
    const deactivate = within(defaultRow).getByRole('button', { name: /deactivate/i });
    expect(deactivate).toBeDisabled();
    expect(within(defaultRow).getByText('Choose another default first.')).toBeInTheDocument();
    // Said to a screen reader too: a disabled button is skipped by the keyboard, so the
    // reason has to be part of the button's own description.
    expect(deactivate).toHaveAccessibleDescription('Choose another default first.');

    // The other account can still be deactivated, and carries no hint.
    const otherRow = rowOf('Meezan Bank');
    expect(within(otherRow).queryByText('Choose another default first.')).not.toBeInTheDocument();
    await userEvent.click(within(otherRow).getByRole('button', { name: /deactivate/i }));
    await waitFor(() => {
      const patch = stub?.calls.find((call) => call.key === `PATCH /api/bank-accounts/${meezan.id}`);
      expect(patch?.body).toEqual({ active: false });
    });
  });

  it('lets the only active account be deactivated even when it is the default', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/bank-accounts': dataResponse([hbl, allied]) });
    renderWithProviders(<BankAccountsPanel />, { user: admin });

    await screen.findByText('HBL');
    const row = rowOf('HBL');
    // There is no other active account to hand the default to, and the server allows it.
    expect(within(row).getByRole('button', { name: /deactivate/i })).toBeEnabled();
    expect(within(row).queryByText('Choose another default first.')).not.toBeInTheDocument();
  });

  it('reactivates an inactive account', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/bank-accounts': dataResponse([hbl, allied]),
      [`PATCH /api/bank-accounts/${allied.id}`]: dataResponse({ ...allied, active: true }),
    });
    renderWithProviders(<BankAccountsPanel />, { user: admin });

    await screen.findByText('Allied Bank');
    await userEvent.click(within(rowOf('Allied Bank')).getByRole('button', { name: /reactivate/i }));

    await waitFor(() => {
      const patch = stub?.calls.find((call) => call.key === `PATCH /api/bank-accounts/${allied.id}`);
      expect(patch?.body).toEqual({ active: true });
    });
  });

  it('says so when the server refuses a change the list did not expect', async () => {
    const refusal = 'Choose another default before deactivating this account.';
    // The list shows one active account, so Deactivate is on offer. The server knows better.
    stub = stubFetch({
      ...BASE,
      'GET /api/bank-accounts': dataResponse([hbl, allied]),
      [`PATCH /api/bank-accounts/${hbl.id}`]: errorResponse(409, 'CONFLICT', refusal),
    });
    renderWithProviders(
      <>
        <BankAccountsPanel />
        <Toaster />
      </>,
      { user: admin },
    );

    await screen.findByText('HBL');
    await userEvent.click(within(rowOf('HBL')).getByRole('button', { name: /deactivate/i }));

    const notifications = await screen.findByRole('region', { name: /notifications/i });
    expect(await within(notifications).findByText(refusal)).toBeInTheDocument();
    // The list is read again, so the next click is made on what the server now holds.
    await waitFor(() =>
      expect(stub?.calls.filter((call) => call.key === 'GET /api/bank-accounts')).toHaveLength(2),
    );
  });
});

describe('Bank accounts in Settings', () => {
  const emptyPage = { status: 200, body: { data: [], meta: { total: 0, page: 1, pageSize: 10, pageCount: 1 } } };

  const renderSettings = (route: string, user: ReturnType<typeof staffUser>) =>
    renderWithProviders(
      <Routes>
        <Route path="/settings" element={<SettingsLayout />}>
          <Route path=":slug" element={<SettingsSectionPage />} />
        </Route>
      </Routes>,
      { route, user },
    );

  it('is offered after Payment methods to a user who manages the business, and lists the accounts', async () => {
    const owner = staffUser({
      id: 'u3',
      name: 'Manager',
      email: 'manager@naimat.test',
      permissions: [PERMISSIONS.BUSINESS_MANAGE, PERMISSIONS.REFERENCE_MANAGE],
    });
    stub = stubFetch({
      'GET /api/auth/me': dataResponse(owner),
      'GET /api/settings/summary': dataResponse({}),
      'GET /api/bank-accounts': dataResponse([hbl]),
    });
    renderSettings('/settings/bank-accounts', owner);

    const menu = await screen.findByRole('navigation', { name: 'Settings sections' });
    const names = within(menu)
      .getAllByRole('link')
      .map((link) => link.textContent);
    expect(names.indexOf('Bank accounts')).toBe(names.indexOf('Payment methods') + 1);
    expect(await screen.findByText('HBL')).toBeInTheDocument();
  });

  it('is not offered to a user without business.manage, and the list is never asked for', async () => {
    const clerk = staffUser({
      id: 'u2',
      name: 'Clerk',
      email: 'clerk@naimat.test',
      permissions: [PERMISSIONS.REFERENCE_MANAGE],
    });
    stub = stubFetch({
      'GET /api/auth/me': dataResponse(clerk),
      'GET /api/settings/summary': dataResponse({}),
      'GET /api/payment-methods': emptyPage,
    });
    renderSettings('/settings/payment-methods', clerk);

    expect(await screen.findByRole('heading', { name: 'Payment methods' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Bank accounts' })).not.toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === 'GET /api/bank-accounts')).toBe(false);
  });
});
