import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { administrator } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, StubResponse } from '@/test/api-mock';
import { PaymentMethodsPanel } from './payment-methods-panel';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });

const page = (rows: unknown[], total = rows.length): StubResponse => ({
  status: 200,
  body: { data: rows, meta: { total, page: 1, pageSize: 10, pageCount: 1 } },
});

const cash = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Cash',
  isCash: true,
  active: true,
  usageCount: 12,
  createdAt: '2026-08-01T09:00:00.000Z',
  updatedAt: '2026-08-01T09:00:00.000Z',
};

const bank = { ...cash, id: '22222222-2222-4222-8222-222222222222', name: 'Bank', isCash: false, usageCount: 0 };

const BASE = { 'GET /api/auth/me': dataResponse(admin) };

describe('PaymentMethodsPanel', () => {
  it('shows which methods count as cash, and how much history each carries', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/payment-methods': page([cash, bank]) });
    renderWithProviders(<PaymentMethodsPanel />, { user: admin });

    const cashRow = (await screen.findByText('Cash')).closest('tr') as HTMLElement;
    expect(within(cashRow).getByText('Counted')).toBeInTheDocument();
    expect(within(cashRow).getByText('12')).toBeInTheDocument();

    const bankRow = screen.getByText('Bank').closest('tr') as HTMLElement;
    expect(within(bankRow).getByText('Not counted')).toBeInTheDocument();
  });

  it('creates a method that does not count as cash unless it is ticked', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/payment-methods': page([]),
      'POST /api/payment-methods': dataResponse({ ...bank, name: 'Cheque' }, 201),
    });
    renderWithProviders(<PaymentMethodsPanel />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: /add method/i }));
    await userEvent.type(await screen.findByLabelText(/method name/i), ' Cheque ');
    await userEvent.click(screen.getByRole('button', { name: /create method/i }));

    await waitFor(() => {
      const post = stub?.calls.find((call) => call.key === 'POST /api/payment-methods');
      // Not cash by default: wrongly counting a method overstates the drawer.
      expect(post?.body).toEqual({ name: 'Cheque', isCash: false, active: true });
    });
  });

  it('warns that un-ticking cash re-counts the entries already recorded', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/payment-methods': page([cash]),
      [`PATCH /api/payment-methods/${cash.id}`]: dataResponse({ ...cash, isCash: false }),
    });
    renderWithProviders(<PaymentMethodsPanel />, { user: admin });

    const row = (await screen.findByText('Cash')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /edit/i }));

    expect(await screen.findByText(/12 recorded entries use this method/i)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('checkbox', { name: /counts as cash in hand/i }));

    expect(await screen.findByText(/re-counts all of them/i)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      const patch = stub?.calls.find((call) => call.key === `PATCH /api/payment-methods/${cash.id}`);
      // Only what changed — the name and active flag are left alone.
      expect(patch?.body).toEqual({ isCash: false });
    });
  });

  it('maps a duplicate-name rejection onto the name input', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/payment-methods': page([cash]),
      'POST /api/payment-methods': errorResponse(
        409,
        'DUPLICATE_RECORD',
        'A payment method with this name already exists.',
        { name: ['A payment method with this name already exists.'] },
      ),
    });
    renderWithProviders(<PaymentMethodsPanel />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: /add method/i }));
    await userEvent.type(await screen.findByLabelText(/method name/i), 'CASH');
    await userEvent.click(screen.getByRole('button', { name: /create method/i }));

    expect(await screen.findByText('A payment method with this name already exists.')).toBeInTheDocument();
    expect(screen.getByLabelText(/method name/i)).toHaveAttribute('aria-invalid', 'true');
  });
});
