import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { renderWithProviders } from '@/test/render';
import { staffUser } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, StubResponse } from '@/test/api-mock';
import { RecoveryPage } from './recovery-page';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const staff = staffUser({ id: 'u1', name: 'Sara', email: 'sara@naimat.test' });

const IQBAL = '44444444-4444-4444-8444-444444444444';
const CANTT = '55555555-5555-4555-8555-555555555555';

const page = (rows: unknown[], total = rows.length): StubResponse => ({
  status: 200,
  body: { data: rows, meta: { total, page: 1, pageSize: 100, pageCount: 1 } },
});

const area = (id: string, name: string, routeDay: string) => ({
  id,
  name,
  routeDay,
  notes: null,
  active: true,
  customerCount: 3,
  createdAt: '2026-08-01T09:00:00.000Z',
  updatedAt: '2026-08-01T09:00:00.000Z',
});

const challan = {
  business: {
    name: 'Naimat Traders',
    address: '12 Market Road',
    phones: ['0333-9969653'],
    currency: 'PKR',
    timezone: 'Asia/Karachi',
  },
  area: { id: IQBAL, name: 'Iqbal Town', routeDay: 'MONDAY', notes: null },
  lines: [
    {
      index: 1,
      customerId: 'c1',
      name: 'Naimat Store',
      address: 'Shop 4, Iqbal Town',
      phone: '03001234567',
      balance: '18500',
      lastPaymentAt: '2026-08-22T09:00:00.000Z',
    },
    {
      index: 2,
      customerId: 'c2',
      name: 'Hassan Mart',
      address: null,
      phone: null,
      balance: '37550',
      lastPaymentAt: null,
    },
  ],
  totalOutstanding: '56050',
  customerCount: 2,
  generatedAt: '2026-09-05T06:00:00.000Z',
  filename: 'recovery-challan-iqbal-town.pdf',
};

const BASE = {
  'GET /api/auth/me': dataResponse(staff),
  'GET /api/recovery-areas': page([area(IQBAL, 'Iqbal Town', 'MONDAY'), area(CANTT, 'Cantt', 'FRIDAY')]),
  'GET /api/recovery/challan': dataResponse(challan),
};

/** The page links into the ledger, so it needs a router with routes. */
function renderRecovery() {
  return renderWithProviders(
    <Routes>
      <Route path="/recovery" element={<RecoveryPage />} />
      <Route path="/ledger/:partyType/:partyId" element={<p>Ledger screen</p>} />
    </Routes>,
    { user: staff, route: '/recovery' },
  );
}

describe('RecoveryPage', () => {
  it('asks for an area before building anything', async () => {
    stub = stubFetch({ ...BASE });
    renderRecovery();

    expect(await screen.findByLabelText(/^area$/i)).toHaveValue('');
    // Nothing is fetched until a round is chosen.
    expect(stub.calls.some((call) => call.key === 'GET /api/recovery/challan')).toBe(false);
    expect(screen.queryByText('Recovery list')).not.toBeInTheDocument();
  });

  it('builds the list for the chosen area, showing only what the server sent', async () => {
    stub = stubFetch({ ...BASE });
    renderRecovery();

    await userEvent.selectOptions(await screen.findByLabelText(/^area$/i), IQBAL);

    const row = (await screen.findByText('Naimat Store')).closest('tr') as HTMLElement;
    expect(within(row).getByText('Shop 4, Iqbal Town')).toBeInTheDocument();
    expect(within(row).getByText(/18,500\.00/)).toBeInTheDocument();

    // The total and the headcount come from the server, not from adding up rows.
    const totalTile = (await screen.findByText('Total outstanding')).closest('div') as HTMLElement;
    expect(within(totalTile).getByText(/56,050\.00/)).toBeInTheDocument();
    const countTile = screen.getByText('Customers to visit').closest('div') as HTMLElement;
    expect(within(countTile).getByText('2')).toBeInTheDocument();
  });

  it('says so plainly when a customer has never paid', async () => {
    stub = stubFetch({ ...BASE });
    renderRecovery();

    await userEvent.selectOptions(await screen.findByLabelText(/^area$/i), IQBAL);

    const row = (await screen.findByText('Hassan Mart')).closest('tr') as HTMLElement;
    // "Never" rather than a blank: it is the most useful thing on the row.
    expect(within(row).getByText('Never')).toBeInTheDocument();
  });

  it('narrows the area picker to the chosen day', async () => {
    stub = stubFetch({ ...BASE });
    renderRecovery();

    const areaSelect = await screen.findByLabelText(/^area$/i);
    expect(within(areaSelect).getAllByRole('option')).toHaveLength(3); // placeholder + two areas

    await userEvent.selectOptions(screen.getByLabelText(/route day/i), 'FRIDAY');

    await waitFor(() => expect(within(areaSelect).getAllByRole('option')).toHaveLength(2));
    expect(within(areaSelect).getByRole('option', { name: /Cantt/ })).toBeInTheDocument();
  });

  it('drops a selection the day filter has hidden rather than showing a mismatched sheet', async () => {
    stub = stubFetch({ ...BASE });
    renderRecovery();

    await userEvent.selectOptions(await screen.findByLabelText(/^area$/i), IQBAL);
    await screen.findByText('Recovery list');

    // Iqbal Town is a Monday round, so a Friday filter must not leave its sheet up.
    await userEvent.selectOptions(screen.getByLabelText(/route day/i), 'FRIDAY');

    await waitFor(() => expect(screen.queryByText('Recovery list')).not.toBeInTheDocument());
  });

  it('offers print and download only once a round is chosen', async () => {
    stub = stubFetch({ ...BASE });
    renderRecovery();

    await screen.findByLabelText(/^area$/i);
    expect(screen.queryByRole('button', { name: /view & print/i })).not.toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText(/^area$/i), IQBAL);

    expect(await screen.findByRole('button', { name: /view & print/i })).toBeInTheDocument();
    // A button, not a link: a plain href to the API is what a download-manager
    // extension intercepts, re-requesting it without the session cookie.
    expect(screen.getByRole('button', { name: /download pdf/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /download pdf/i })).not.toBeInTheDocument();
  });

  it('fetches the challan in the page rather than navigating to it', async () => {
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: () => 'blob:challan' });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: () => {} });

    stub = stubFetch({
      ...BASE,
      'GET /api/recovery/challan/pdf': dataResponse({
        filename: 'recovery-challan-iqbal-town.pdf',
        contentType: 'application/pdf',
        data: btoa('%PDF-1.7'),
      }),
    });
    renderRecovery();

    await screen.findByLabelText(/^area$/i);
    await userEvent.selectOptions(screen.getByLabelText(/^area$/i), IQBAL);
    await userEvent.click(await screen.findByRole('button', { name: /download pdf/i }));

    await waitFor(() => {
      const asked = stub!.calls.find((call) => call.key === 'GET /api/recovery/challan/pdf');
      expect(asked).toBeDefined();
      expect(asked!.url).toContain(`areaId=${IQBAL}`);
    });
  });

  it('opens a preview of the server-rendered sheet', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/recovery/challan/pdf': dataResponse({
        filename: 'recovery-challan-iqbal-town.pdf',
        contentType: 'application/pdf',
        data: btoa('%PDF-1.7'),
      }),
    });
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: () => 'blob:challan' });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: () => undefined });
    renderRecovery();

    await userEvent.selectOptions(await screen.findByLabelText(/^area$/i), IQBAL);
    await userEvent.click(await screen.findByRole('button', { name: /view & print/i }));

    expect(await screen.findByTitle(/Iqbal Town challan preview/i)).toHaveAttribute('src', 'blob:challan');
    expect(stub.calls.some((call) => call.key === 'GET /api/recovery/challan/pdf')).toBe(true);
  });

  it('explains an empty system rather than showing an unusable picker', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/recovery-areas': page([]) });
    renderRecovery();

    expect(await screen.findByText('No recovery areas yet')).toBeInTheDocument();
  });

  it('surfaces a failure to build the list with a retry', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/recovery/challan': errorResponse(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.'),
    });
    renderRecovery();

    await userEvent.selectOptions(await screen.findByLabelText(/^area$/i), IQBAL);

    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  it('links a name straight to that customer’s ledger', async () => {
    stub = stubFetch({ ...BASE });
    renderRecovery();

    await userEvent.selectOptions(await screen.findByLabelText(/^area$/i), IQBAL);
    await userEvent.click(await screen.findByRole('link', { name: 'Naimat Store' }));

    expect(await screen.findByText('Ledger screen')).toBeInTheDocument();
  });

  it('states there is nothing to collect rather than showing an empty grid', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/recovery/challan': dataResponse({ ...challan, lines: [], customerCount: 0, totalOutstanding: '0' }),
    });
    renderRecovery();

    await userEvent.selectOptions(await screen.findByLabelText(/^area$/i), IQBAL);

    expect(await screen.findByText('Nothing to collect')).toBeInTheDocument();
  });
});
