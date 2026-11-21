import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { administrator } from '@/test/session';
import { dataResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, StubResponse } from '@/test/api-mock';
import { BankAccountSelect } from './bank-account-select';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });

const method = (name: string, isCash: boolean) => ({
  id: `m-${name}`,
  name,
  isCash,
  active: true,
  usageCount: 0,
  createdAt: '2026-08-01T09:00:00.000Z',
  updatedAt: '2026-08-01T09:00:00.000Z',
});

const methods: StubResponse = {
  status: 200,
  body: {
    data: [method('Cash', true), method('Bank', false), method('JazzCash', false), method('Other', false)],
    meta: { total: 4, page: 1, pageSize: 100, pageCount: 1 },
  },
};

const account = (id: string, bankName: string, accountNumber: string, isDefault: boolean) => ({
  id,
  bankName,
  accountTitle: 'Naimat Traders',
  accountNumber,
  iban: null,
  isDefault,
  active: true,
  createdAt: '2026-08-01T09:00:00.000Z',
  updatedAt: '2026-08-01T09:00:00.000Z',
});

const MEEZAN = '11111111-1111-4111-8111-111111111111';
const HABIB = '22222222-2222-4222-8222-222222222222';
const meezan = account(MEEZAN, 'Meezan Bank', '0123456789', true);
const habib = account(HABIB, 'Habib Bank', '9876543210', false);

/** Server order: the default first, then by bank name. */
const accounts = (rows: unknown[], delay?: number): StubResponse => ({ ...dataResponse(rows), delay });

const routes = (rows: unknown[], delay?: number) => ({
  'GET /api/auth/me': dataResponse(admin),
  'GET /api/payment-methods': methods,
  'GET /api/bank-accounts': accounts(rows, delay),
});

/** A form that keeps the chosen account, as a real one does. */
function Form({
  methodName,
  initial = '',
  onChange,
}: {
  methodName: string;
  initial?: string;
  onChange: (id: string) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <BankAccountSelect
      aria-label="Bank account"
      methodName={methodName}
      value={value}
      onChange={(id) => {
        onChange(id);
        setValue(id);
      }}
    />
  );
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

describe('BankAccountSelect', () => {
  it('is hidden for Cash', async () => {
    stub = stubFetch(routes([meezan, habib]));
    const onChange = vi.fn();
    renderWithProviders(<Form methodName="Cash" onChange={onChange} />, { user: admin });

    await waitFor(() => expect(stub?.calls.some((call) => call.key === 'GET /api/bank-accounts')).toBe(true));
    await settle();

    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('appears for Bank with the default account already chosen', async () => {
    stub = stubFetch(routes([meezan, habib]));
    const onChange = vi.fn();
    renderWithProviders(<Form methodName="Bank" onChange={onChange} />, { user: admin });

    const select = await screen.findByRole('combobox', { name: 'Bank account' });
    expect(screen.getByRole('option', { name: 'Meezan Bank · 0123456789 (default)' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Habib Bank · 9876543210' })).toBeInTheDocument();
    await waitFor(() => expect(select).toHaveValue(MEEZAN));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(MEEZAN);
  });

  it('chooses the first account when none is the default, so the form matches what the select shows', async () => {
    // Reachable: deactivating the only active account clears the default, and reactivating does not restore it.
    // With no default the server lists them by bank name, so Habib comes first.
    const first = account(HABIB, 'Habib Bank', '9876543210', false);
    const second = account(MEEZAN, 'Meezan Bank', '0123456789', false);
    stub = stubFetch(routes([first, second]));
    const onChange = vi.fn();
    renderWithProviders(<Form methodName="Bank" onChange={onChange} />, { user: admin });

    const select = await screen.findByRole('combobox', { name: 'Bank account' });
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(HABIB));
    expect(select).toHaveValue(HABIB);
    await settle();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('option', { name: 'Habib Bank · 9876543210' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Meezan Bank · 0123456789' })).toBeInTheDocument();
  });

  it('does not choose an account before the list has loaded', async () => {
    stub = stubFetch(routes([meezan, habib], 80));
    const onChange = vi.fn();
    renderWithProviders(<Form methodName="Bank" onChange={onChange} />, { user: admin });

    // The accounts are still on the wire: nothing is chosen, and nothing is shown.
    await waitFor(() => expect(stub?.calls.some((call) => call.key === 'GET /api/bank-accounts')).toBe(true));
    await settle();
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();

    // Once it arrives the default is chosen — once, never one account and then another.
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(MEEZAN));
    await settle();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('is hidden when no accounts exist', async () => {
    stub = stubFetch(routes([]));
    const onChange = vi.fn();
    renderWithProviders(<Form methodName="Bank" onChange={onChange} />, { user: admin });

    await waitFor(() => expect(stub?.calls.some((call) => call.key === 'GET /api/bank-accounts')).toBe(true));
    await settle();

    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('replaces an account that is no longer active with the default, and never shows its id', async () => {
    // Only a form that is taking a new payment uses this picker, so a value that has
    // dropped out of the active list is one the form itself held — an account closed
    // while the form was open — and is not worth keeping.
    stub = stubFetch(routes([meezan, habib]));
    const retired = '33333333-3333-4333-8333-333333333333';
    const onChange = vi.fn();
    renderWithProviders(<Form methodName="Bank" initial={retired} onChange={onChange} />, { user: admin });

    const select = await screen.findByRole('combobox', { name: 'Bank account' });
    await waitFor(() => expect(select).toHaveValue(MEEZAN));
    // Cleared first, then the usual choice of the default — not a jump from one id to another.
    expect(onChange.mock.calls.map(([id]) => id)).toEqual(['', MEEZAN]);
    // Only the open accounts are offered, and no raw id leaks into the list.
    expect(within(select).getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Meezan Bank · 0123456789 (default)',
      'Habib Bank · 9876543210',
    ]);
    expect(screen.queryByText(new RegExp(retired))).not.toBeInTheDocument();
    expect(screen.queryByText(/not active/i)).not.toBeInTheDocument();
    await settle();
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('replaces a closed account with the first one when no account is the default', async () => {
    const first = account(HABIB, 'Habib Bank', '9876543210', false);
    const second = account(MEEZAN, 'Meezan Bank', '0123456789', false);
    stub = stubFetch(routes([first, second]));
    const retired = '33333333-3333-4333-8333-333333333333';
    renderWithProviders(<Form methodName="Bank" initial={retired} onChange={vi.fn()} />, { user: admin });

    const select = await screen.findByRole('combobox', { name: 'Bank account' });
    await waitFor(() => expect(select).toHaveValue(HABIB));
  });

  it('does not touch an account the list still has', async () => {
    stub = stubFetch(routes([meezan, habib]));
    const onChange = vi.fn();
    renderWithProviders(<Form methodName="Bank" initial={HABIB} onChange={onChange} />, { user: admin });

    const select = await screen.findByRole('combobox', { name: 'Bank account' });
    expect(select).toHaveValue(HABIB);
    await settle();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps the form’s value, whatever it is, until the list has loaded', async () => {
    stub = stubFetch(routes([meezan, habib], 80));
    const retired = '33333333-3333-4333-8333-333333333333';
    const onChange = vi.fn();
    renderWithProviders(<Form methodName="Bank" initial={retired} onChange={onChange} />, { user: admin });

    // The list is on the wire: an empty list is not proof the account has gone.
    await waitFor(() => expect(stub?.calls.some((call) => call.key === 'GET /api/bank-accounts')).toBe(true));
    await settle();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('reads the method name the way the method picker does, ignoring case', async () => {
    stub = stubFetch(routes([meezan]));
    renderWithProviders(<Form methodName=" bank " onChange={vi.fn()} />, { user: admin });

    expect(await screen.findByRole('combobox', { name: 'Bank account' })).toBeInTheDocument();
  });

  describe('by the method that reaches each account', () => {
    const JAZZ = '44444444-4444-4444-8444-444444444444';
    const reachedBy = <T extends object>(row: T, name: string) => ({ ...row, paymentMethod: { id: `m-${name}`, name } });
    // Server order: the default first, then by name.
    const shopAccounts = [
      reachedBy(meezan, 'Bank'),
      reachedBy(habib, 'Bank'),
      reachedBy(account(JAZZ, 'JazzCash', '03001112223', false), 'JazzCash'),
    ];

    /** A payment form whose method can be changed after the account was chosen. */
    function SwitchingForm({ onChange }: { onChange: (id: string) => void }) {
      const [methodName, setMethodName] = useState('Bank');
      return (
        <>
          <button type="button" onClick={() => setMethodName('JazzCash')}>
            Pay by JazzCash
          </button>
          <Form methodName={methodName} onChange={onChange} />
        </>
      );
    }

    it('offers a wallet payment only the wallets, starting on the first even though it is not the default', async () => {
      stub = stubFetch(routes(shopAccounts));
      const onChange = vi.fn();
      renderWithProviders(<Form methodName="JazzCash" onChange={onChange} />, { user: admin });

      const select = await screen.findByRole('combobox', { name: 'Bank account' });
      await waitFor(() => expect(select).toHaveValue(JAZZ));
      expect(within(select).getAllByRole('option').map((option) => option.textContent)).toEqual([
        'JazzCash · 03001112223',
      ]);
      expect(onChange.mock.calls.map(([id]) => id)).toEqual([JAZZ]);
    });

    it('offers a bank payment only the bank accounts, on the default', async () => {
      stub = stubFetch(routes(shopAccounts));
      renderWithProviders(<Form methodName="Bank" onChange={vi.fn()} />, { user: admin });

      const select = await screen.findByRole('combobox', { name: 'Bank account' });
      await waitFor(() => expect(select).toHaveValue(MEEZAN));
      expect(within(select).getAllByRole('option').map((option) => option.textContent)).toEqual([
        'Meezan Bank · 0123456789 (default)',
        'Habib Bank · 9876543210',
      ]);
    });

    it('offers every account for a method that reaches none of its own', async () => {
      stub = stubFetch(routes(shopAccounts));
      renderWithProviders(<Form methodName="Other" onChange={vi.fn()} />, { user: admin });

      const select = await screen.findByRole('combobox', { name: 'Bank account' });
      await waitFor(() => expect(select).toHaveValue(MEEZAN));
      expect(within(select).getAllByRole('option')).toHaveLength(3);
    });

    it('moves to the new method’s account when the method changes', async () => {
      stub = stubFetch(routes(shopAccounts));
      const onChange = vi.fn();
      renderWithProviders(<SwitchingForm onChange={onChange} />, { user: admin });

      const select = await screen.findByRole('combobox', { name: 'Bank account' });
      await waitFor(() => expect(select).toHaveValue(MEEZAN));

      await userEvent.click(screen.getByRole('button', { name: 'Pay by JazzCash' }));

      // The bank account held is not one JazzCash reaches: cleared, then the wallet chosen.
      await waitFor(() => expect(select).toHaveValue(JAZZ));
      expect(onChange.mock.calls.map(([id]) => id)).toEqual([MEEZAN, '', JAZZ]);
    });
  });

  it('is hidden for a method the shop does not have', async () => {
    stub = stubFetch(routes([meezan]));
    const onChange = vi.fn();
    renderWithProviders(<Form methodName="Barter" onChange={onChange} />, { user: admin });

    await waitFor(() => expect(stub?.calls.some((call) => call.key === 'GET /api/bank-accounts')).toBe(true));
    await settle();

    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });
});
