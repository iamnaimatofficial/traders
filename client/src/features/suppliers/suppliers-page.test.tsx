import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { administrator } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, StubResponse } from '@/test/api-mock';
import { SuppliersPage } from './suppliers-page';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });

const page = (rows: unknown[]): StubResponse => ({
  status: 200,
  body: { data: rows, meta: { total: rows.length, page: 1, pageSize: 15, pageCount: 1 } },
});

const metro = {
  id: '11111111-1111-4111-8111-111111111111',
  companyName: 'Metro Wholesale',
  contactPerson: 'Imran',
  phone: '03001234567',
  address: 'Industrial Estate, Lahore',
  openingBalance: '40000',
  notes: null,
  active: true,
  createdAt: '2026-08-01T09:00:00.000Z',
  updatedAt: '2026-08-01T09:00:00.000Z',
};

const stats = {
  suppliers: 4,
  active: 3,
  inactive: 1,
  payable: '41000',
  owed: 2,
  advance: '5000',
  inAdvance: 1,
};

const BASE = {
  'GET /api/auth/me': dataResponse(admin),
  'GET /api/business': dataResponse({ id: 'b1', currency: 'PKR', name: 'Naimat Traders' }),
  'GET /api/suppliers': page([metro]),
  'GET /api/suppliers/stats': dataResponse(stats),
};

/** The most recent request to a path, with its query string. */
const lastRequest = (path: string) => stub?.calls.filter((call) => call.key === `GET ${path}`).at(-1)?.url ?? '';

describe('SuppliersPage — totals band', () => {
  it('adds up what is owed to suppliers and what was paid ahead', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<SuppliersPage />, { user: admin });

    const suppliers = (await screen.findByText('Suppliers', { selector: 'p' })).closest('div') as HTMLElement;
    expect(within(suppliers).getByText('4')).toBeInTheDocument();
    expect(within(suppliers).getByText('3 active · 1 inactive')).toBeInTheDocument();

    const payable = screen.getByText('Payable', { selector: 'p' }).closest('div') as HTMLElement;
    expect(within(payable).getByText('Rs 41,000.00')).toBeInTheDocument();
    expect(within(payable).getByText('owed to 2 suppliers')).toBeInTheDocument();

    const owed = screen.getByText('Suppliers owed', { selector: 'p' }).closest('div') as HTMLElement;
    expect(within(owed).getByText('2')).toBeInTheDocument();
    expect(within(owed).getByText('of 4 in this list')).toBeInTheDocument();

    const ahead = screen.getByText('Paid ahead', { selector: 'p' }).closest('div') as HTMLElement;
    expect(within(ahead).getByText('Rs 5,000.00')).toBeInTheDocument();
    expect(within(ahead).getByText('1 supplier in advance')).toBeInTheDocument();
  });

  it('starts over every supplier, and says so', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<SuppliersPage />, { user: admin });

    await screen.findByText('Payable', { selector: 'p' });
    const caption = screen.getByText('Showing').closest('p') as HTMLElement;
    expect(within(caption).getByText('All suppliers')).toBeInTheDocument();
  });

  it('applies the status filter to the band as well as the list', async () => {
    // Whether a supplier is active is who is in the list, so "4 suppliers" has to
    // mean the four rows the table is paging through.
    stub = stubFetch({ ...BASE });
    renderWithProviders(<SuppliersPage />, { user: admin });

    await screen.findByText('Payable', { selector: 'p' });
    await userEvent.selectOptions(screen.getByLabelText(/filter by status/i), 'active');

    await waitFor(() => expect(lastRequest('/api/suppliers/stats')).toContain('status=active'));
    expect(lastRequest('/api/suppliers')).toContain('status=active');

    const caption = screen.getByText('Showing').closest('p') as HTMLElement;
    await waitFor(() => expect(within(caption).getByText('Active only')).toBeInTheDocument());
  });

  it('carries the search term into the band and shows it in the caption', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<SuppliersPage />, { user: admin });

    await screen.findByText('Payable', { selector: 'p' });
    await userEvent.type(screen.getByLabelText('Search suppliers'), 'metro');

    await waitFor(() => expect(lastRequest('/api/suppliers/stats')).toContain('search=metro'));
    const caption = screen.getByText('Showing').closest('p') as HTMLElement;
    await waitFor(() => expect(within(caption).getByText('“metro”')).toBeInTheDocument());
  });

  it('keeps the list when only the band fails', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/suppliers/stats': errorResponse(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.'),
    });
    renderWithProviders(<SuppliersPage />, { user: admin });

    expect(await screen.findByText('Metro Wholesale')).toBeInTheDocument();
    expect(await screen.findByText('The figures could not be loaded.')).toBeInTheDocument();
  });
});
