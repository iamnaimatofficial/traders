import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { renderWithProviders } from '@/test/render';
import { staffUser } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, StubResponse } from '@/test/api-mock';
import { RecoveryPage } from './recovery-page';
import type { RecoveryChallanSheet } from './recovery.api';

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

const IMRAN = { id: 'b1', name: 'Imran Yousaf' };
const SAJID = { id: 'b2', name: 'Sajid Ali' };

const area = (id: string, name: string, routeDay: string, bookers: { id: string; name: string }[] = []) => ({
  id,
  name,
  routeDay,
  notes: null,
  active: true,
  customerCount: 3,
  bookers,
  createdAt: '2026-08-01T09:00:00.000Z',
  updatedAt: '2026-08-01T09:00:00.000Z',
});

const iqbalSheet: RecoveryChallanSheet = {
  area: { id: IQBAL, name: 'Iqbal Town', routeDay: 'MONDAY', notes: null },
  orderBookerNames: ['Imran Yousaf'],
  lines: [
    {
      index: 1,
      customerId: 'c1',
      name: 'Naimat Store',
      address: 'Shop 4, Iqbal Town',
      phone: '03001234567',
      balance: '18500',
      lastPaymentAt: '2026-08-22T09:00:00.000Z',
      lastSaleAt: '2026-09-03T09:00:00.000Z',
    },
    {
      index: 2,
      customerId: 'c2',
      name: 'Hassan Mart',
      address: null,
      phone: null,
      balance: '37550',
      lastPaymentAt: null,
      lastSaleAt: null,
    },
  ],
  totalOutstanding: '56050',
  customerCount: 2,
};

const canttSheet: RecoveryChallanSheet = {
  // The case the whole feature exists for: one round, two bookers.
  area: { id: CANTT, name: 'Cantt', routeDay: 'FRIDAY', notes: null },
  orderBookerNames: ['Imran Yousaf', 'Sajid Ali'],
  lines: [
    {
      index: 1,
      customerId: 'c3',
      name: 'Cantt Kiryana',
      address: 'Stall 9',
      phone: null,
      balance: '4000',
      lastPaymentAt: '2026-08-30T09:00:00.000Z',
    },
  ],
  totalOutstanding: '4000',
  customerCount: 1,
};

const business = {
  name: 'Naimat Traders',
  address: '12 Market Road',
  phones: ['0333-9969653'],
  currency: 'PKR',
  timezone: 'Asia/Karachi',
};

const challanOf = (sheets: RecoveryChallanSheet[]) => ({
  business,
  sheets,
  totalOutstanding: sheets.reduce((sum, sheet) => sum + Number(sheet.totalOutstanding), 0).toString(),
  customerCount: sheets.reduce((sum, sheet) => sum + sheet.customerCount, 0),
  generatedAt: '2026-09-05T06:00:00.000Z',
  filename: 'recovery-challan-2-rounds.pdf',
});

const BASE = {
  'GET /api/auth/me': dataResponse(staff),
  'GET /api/recovery-areas': page([
    area(IQBAL, 'Iqbal Town', 'MONDAY', [IMRAN]),
    area(CANTT, 'Cantt', 'FRIDAY', [IMRAN, SAJID]),
  ]),
  'GET /api/recovery/challan': dataResponse(challanOf([iqbalSheet, canttSheet])),
};

const encodedPdf = dataResponse({
  filename: 'recovery-challan-2-rounds.pdf',
  contentType: 'application/pdf',
  data: btoa('%PDF-1.7'),
});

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

/** The query string of the last request to a route, for asserting the filters. */
function lastUrl(key: string): string {
  const calls = stub!.calls.filter((call) => call.key === key);
  return calls[calls.length - 1]?.url ?? '';
}

describe('RecoveryPage', () => {
  it('builds every round straight away, without being asked to choose one', async () => {
    // The commonest job is "print them all", so selecting nothing means
    // everything rather than nothing.
    stub = stubFetch({ ...BASE });
    renderRecovery();

    expect(await screen.findByRole('heading', { name: 'Iqbal Town' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Cantt' })).toBeInTheDocument();

    const url = lastUrl('GET /api/recovery/challan');
    expect(url).not.toContain('routeDays=');
    expect(url).not.toContain('areaIds=');
  });

  it('shows each round with its own customers and its own totals', async () => {
    stub = stubFetch({ ...BASE });
    renderRecovery();

    const row = (await screen.findByText('Naimat Store')).closest('tr') as HTMLElement;
    expect(within(row).getByText('Shop 4, Iqbal Town')).toBeInTheDocument();
    expect(within(row).getByText(/18,500\.00/)).toBeInTheDocument();
    // Day-month-year numerals: one token that never wraps in a narrow column.
    expect(within(row).getByText('22-08-2026')).toBeInTheDocument();

    // The totals come from the server, not from adding up rows on screen.
    const totalTile = (await screen.findByText('Total outstanding')).closest('div') as HTMLElement;
    expect(within(totalTile).getByText(/60,050\.00/)).toBeInTheDocument();
    const countTile = screen.getByText('Customers to visit').closest('div') as HTMLElement;
    expect(within(countTile).getByText('3')).toBeInTheDocument();
  });

  it('names every booker on a round that two of them share', async () => {
    stub = stubFetch({ ...BASE });
    renderRecovery();

    await screen.findByRole('heading', { name: 'Cantt' });
    expect(screen.getByText(/Imran Yousaf, Sajid Ali/)).toBeInTheDocument();
  });

  it('says so plainly when a customer has never paid', async () => {
    stub = stubFetch({ ...BASE });
    renderRecovery();

    const row = (await screen.findByText('Hassan Mart')).closest('tr') as HTMLElement;
    // "Never" rather than a blank: it is the most useful thing on the row.
    expect(within(row).getByText('Never')).toBeInTheDocument();
  });

  it('shows when each customer last bought, and a dash rather than "Never" when no sale is on record', async () => {
    stub = stubFetch({ ...BASE });
    renderRecovery();

    const bought = (await screen.findByText('Naimat Store')).closest('tr') as HTMLElement;
    expect(within(bought).getByText('03-09-2026')).toBeInTheDocument();

    // Hassan owes money and has no sale here. "Never" would claim he has never
    // bought, which the data cannot say: a balance can be carried in from older
    // books. The payment column still says Never — that one is a fact.
    // Cells in order: S.No, Customer, Address, Last sale, Last payment, Outstanding.
    const unsold = within(screen.getByText('Hassan Mart').closest('tr') as HTMLElement).getAllByRole('cell');
    expect(unsold[3]).toHaveTextContent('—');
    expect(unsold[3]).not.toHaveTextContent('Never');
    expect(unsold[4]).toHaveTextContent('Never');
  });

  it('narrows to the days chosen, and offers only the rounds walked on them', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/recovery/challan': dataResponse(challanOf([canttSheet])) });
    renderRecovery();

    await userEvent.click(await screen.findByRole('button', { name: 'Friday' }));

    await waitFor(() => expect(lastUrl('GET /api/recovery/challan')).toContain('routeDays=FRIDAY'));
    // Iqbal Town is a Monday round, so it is no longer offered as a choice.
    expect(screen.queryByRole('button', { name: /Iqbal Town/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Cantt/ })).toBeInTheDocument();
  });

  it('takes several days at once', async () => {
    stub = stubFetch({ ...BASE });
    renderRecovery();

    await userEvent.click(await screen.findByRole('button', { name: 'Monday' }));
    await userEvent.click(screen.getByRole('button', { name: 'Friday' }));

    await waitFor(() => expect(lastUrl('GET /api/recovery/challan')).toContain('routeDays=MONDAY%2CFRIDAY'));
  });

  it('takes hand-picked rounds', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/recovery/challan': dataResponse(challanOf([iqbalSheet])) });
    renderRecovery();

    await userEvent.click(await screen.findByRole('button', { name: /Iqbal Town/ }));

    await waitFor(() => expect(lastUrl('GET /api/recovery/challan')).toContain(`areaIds=${IQBAL}`));
  });

  it('drops a round the day filter has hidden rather than asking for a contradiction', async () => {
    stub = stubFetch({ ...BASE });
    renderRecovery();

    await userEvent.click(await screen.findByRole('button', { name: /Iqbal Town/ }));
    await waitFor(() => expect(lastUrl('GET /api/recovery/challan')).toContain('areaIds='));

    // Iqbal Town is a Monday round: asking for Friday must not keep it in the
    // request, or the server would be asked for something the screen no longer
    // offers and would answer with nothing.
    await userEvent.click(screen.getByRole('button', { name: 'Friday' }));

    await waitFor(() => {
      const url = lastUrl('GET /api/recovery/challan');
      expect(url).toContain('routeDays=FRIDAY');
      expect(url).not.toContain('areaIds=');
    });
  });

  it('sends the same selection to the download as to the screen', async () => {
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: () => 'blob:challan' });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: () => {} });

    stub = stubFetch({ ...BASE, 'GET /api/recovery/challan/pdf': encodedPdf });
    renderRecovery();

    await userEvent.click(await screen.findByRole('button', { name: 'Friday' }));
    await waitFor(() => expect(lastUrl('GET /api/recovery/challan')).toContain('routeDays=FRIDAY'));
    await userEvent.click(screen.getByRole('button', { name: /download pdf/i }));

    await waitFor(() => expect(lastUrl('GET /api/recovery/challan/pdf')).toContain('routeDays=FRIDAY'));
    // A button, not a link: a plain href to the API is what a download-manager
    // extension intercepts, re-requesting it without the session cookie.
    expect(screen.queryByRole('link', { name: /download pdf/i })).not.toBeInTheDocument();
  });

  it('opens a preview of the server-rendered stack', async () => {
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: () => 'blob:challan' });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: () => undefined });

    stub = stubFetch({ ...BASE, 'GET /api/recovery/challan/pdf': encodedPdf });
    renderRecovery();

    await userEvent.click(await screen.findByRole('button', { name: /view & print/i }));

    expect(await screen.findByTitle(/recovery challan preview/i)).toHaveAttribute('src', 'blob:challan');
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

    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  it('links a name straight to that customer’s ledger', async () => {
    stub = stubFetch({ ...BASE });
    renderRecovery();

    await userEvent.click(await screen.findByRole('link', { name: 'Naimat Store' }));

    expect(await screen.findByText('Ledger screen')).toBeInTheDocument();
  });

  it('states there is nothing to collect rather than showing an empty grid', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/recovery/challan': dataResponse(
        challanOf([{ ...iqbalSheet, lines: [], customerCount: 0, totalOutstanding: '0' }]),
      ),
    });
    renderRecovery();

    expect(await screen.findByText('Nothing to collect')).toBeInTheDocument();
  });

  it('explains a selection that matches no round, and offers nothing to print', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/recovery/challan': dataResponse(challanOf([])) });
    renderRecovery();

    expect(await screen.findByText('No round matches this selection')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /view & print/i })).not.toBeInTheDocument();
  });

  it('offers the bookers read off the rounds, and narrows to one of them', async () => {
    // No users-list permission needed: the rounds already say who works them.
    stub = stubFetch({ ...BASE, 'GET /api/recovery/challan': dataResponse(challanOf([canttSheet])) });
    renderRecovery();

    await userEvent.click(await screen.findByRole('button', { name: 'Sajid Ali' }));

    await waitFor(() => expect(lastUrl('GET /api/recovery/challan')).toContain('orderBookerId=b2'));
    // Sajid works only Cantt, so Iqbal Town is no longer offered.
    expect(screen.queryByRole('button', { name: /Iqbal Town/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Cantt/ })).toBeInTheDocument();
  });

  it('mentions a round with nothing to collect rather than giving it a table, and keeps it off the print', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/recovery/challan': dataResponse(
        challanOf([iqbalSheet, { ...canttSheet, lines: [], customerCount: 0, totalOutstanding: '0' }]),
      ),
    });
    renderRecovery();

    expect(await screen.findByRole('heading', { name: 'Iqbal Town' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Cantt' })).not.toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent(/Nothing to collect on Cantt/);
    // The count is of what will print, and says what was left out.
    const tile = screen.getByText('Rounds to print').closest('div') as HTMLElement;
    expect(within(tile).getByText('1')).toBeInTheDocument();
    expect(within(tile).getByText(/1 with nothing to collect/)).toBeInTheDocument();
  });

  it('shows pressed chips with legible text', async () => {
    // The pressed fill is the brand colour; its text must be the brand ink. A
    // token that does not exist leaves the button inheriting the page colour,
    // which in the dark theme is white on a near-white fill.
    stub = stubFetch({ ...BASE });
    renderRecovery();

    const chip = await screen.findByRole('button', { name: 'Every day' });
    expect(chip).toHaveAttribute('aria-pressed', 'true');
    expect(chip.className).toContain('text-brand-ink');
    expect(chip.className).not.toContain('text-brand-foreground');
  });
});
