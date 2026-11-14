import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { administrator } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, StubResponse } from '@/test/api-mock';
import { toIsoDate } from '@/lib/date-ranges';
import { InvoicesPage } from './invoices-page';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });

const AREA_ID = '44444444-4444-4444-8444-444444444444';

const page = (rows: unknown[]): StubResponse => ({
  status: 200,
  body: { data: rows, meta: { total: rows.length, page: 1, pageSize: 15, pageCount: 1 } },
});

const invoice = {
  id: '11111111-1111-4111-8111-111111111111',
  invoiceNumber: 'NT-000001',
  date: '2026-09-02T10:00:00.000Z',
  customerId: '22222222-2222-4222-8222-222222222222',
  customerCode: 'C-000001',
  customerName: 'Ali Traders',
  customerPhone: null,
  subtotal: '1000',
  itemDiscount: '0',
  discount: '0',
  total: '1000',
  paidAmount: '400',
  creditAmount: '600',
  status: 'POSTED' as const,
  itemCount: 2,
  createdByName: 'Owner',
  orderBookerId: null,
  orderBookerName: null,
  createdAt: '2026-09-02T10:00:00.000Z',
};

const stats = {
  sales: '3800',
  invoices: 4,
  paidAtSale: '1200',
  onCredit: '2600',
  average: '950',
  cancelled: { count: 1, value: '900' },
  drafts: { count: 1, value: '700' },
};

const BASE = {
  'GET /api/auth/me': dataResponse(admin),
  'GET /api/business': dataResponse({ id: 'b1', currency: 'PKR', name: 'Naimat Traders' }),
  'GET /api/invoices': page([invoice]),
  'GET /api/invoices/stats': dataResponse(stats),
  'GET /api/customers': page([{ id: invoice.customerId, name: 'Ali Traders', phone: null, address: null, creditLimit: null }]),
  'GET /api/recovery-areas': page([
    { id: AREA_ID, name: 'Iqbal Town', routeDay: 'MONDAY', notes: null, active: true, customerCount: 3 },
  ]),
};

const renderPage = () => renderWithProviders(<InvoicesPage />, { user: admin });

/** The most recent request to a path, with its query string. */
const lastRequest = (path: string) => stub?.calls.filter((call) => call.key === `GET ${path}`).at(-1)?.url ?? '';

describe('InvoicesPage — the totals band', () => {
  it('adds up the posted sales and says what share was paid and what was left on credit', async () => {
    stub = stubFetch({ ...BASE });
    renderPage();

    const sales = (await screen.findByText('Total sales')).closest('div') as HTMLElement;
    expect(within(sales).getByText('Rs 3,800.00')).toBeInTheDocument();
    expect(within(sales).getByText('4 posted invoices')).toBeInTheDocument();

    const paid = screen.getByText('Paid at sale').closest('div') as HTMLElement;
    expect(within(paid).getByText('Rs 1,200.00')).toBeInTheDocument();
    expect(within(paid).getByText('32% of sales')).toBeInTheDocument();

    const credit = screen.getByText('On credit', { selector: 'p' }).closest('div') as HTMLElement;
    expect(within(credit).getByText('Rs 2,600.00')).toBeInTheDocument();
    expect(within(credit).getByText('68% of sales')).toBeInTheDocument();

    const count = screen.getByText('Invoices', { selector: 'p' }).closest('div') as HTMLElement;
    expect(within(count).getByText('Average Rs 950.00')).toBeInTheDocument();

    const cancelled = screen.getByText('Cancelled', { selector: 'p' }).closest('div') as HTMLElement;
    expect(within(cancelled).getByText('1 draft not yet posted')).toBeInTheDocument();
  });

  it('says nothing about a share when nothing was sold, rather than "NaN%"', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/invoices/stats': dataResponse({
        sales: '0',
        invoices: 0,
        paidAtSale: '0',
        onCredit: '0',
        average: null,
        cancelled: { count: 0, value: '0' },
        drafts: { count: 0, value: '0' },
      }),
    });
    renderPage();

    const credit = (await screen.findByText('On credit', { selector: 'p' })).closest('div') as HTMLElement;
    expect(within(credit).getByText('— of sales')).toBeInTheDocument();
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
    expect(screen.getByText('Nothing sold yet')).toBeInTheDocument();
  });

  it('starts over all time, and says so', async () => {
    stub = stubFetch({ ...BASE });
    renderPage();

    await screen.findByText('Total sales');
    const caption = screen.getByText('Showing').closest('p') as HTMLElement;
    expect(within(caption).getByText('All time')).toBeInTheDocument();
  });

  it('narrows the band and the list to one route together', async () => {
    stub = stubFetch({ ...BASE });
    renderPage();

    await screen.findByText('Total sales');
    await userEvent.selectOptions(screen.getByLabelText(/filter by route/i), AREA_ID);

    // Both are asked the same question. A band that was asked something else would
    // be adding up rows the table is not showing.
    await waitFor(() => expect(lastRequest('/api/invoices/stats')).toContain(`areaId=${AREA_ID}`));
    expect(lastRequest('/api/invoices')).toContain(`areaId=${AREA_ID}`);

    // …and the caption names the route in words.
    const caption = screen.getByText('Showing').closest('p') as HTMLElement;
    await waitFor(() => expect(within(caption).getByText('Iqbal Town')).toBeInTheDocument());
  });

  it('offers the customers no route covers', async () => {
    stub = stubFetch({ ...BASE });
    renderPage();

    await screen.findByText('Total sales');
    await userEvent.selectOptions(screen.getByLabelText(/filter by route/i), 'none');

    await waitFor(() => expect(lastRequest('/api/invoices/stats')).toContain('areaId=none'));
    const caption = screen.getByText('Showing').closest('p') as HTMLElement;
    expect(within(caption).getByText('No route assigned')).toBeInTheDocument();
  });

  it('applies "Today" to the band and the list in one click, and calls it Today', async () => {
    stub = stubFetch({ ...BASE });
    renderPage();

    await screen.findByText('Total sales');
    await userEvent.click(screen.getByRole('button', { name: 'Today' }));

    const today = toIsoDate(new Date());
    await waitFor(() => expect(lastRequest('/api/invoices/stats')).toContain(`dateFrom=${today}&dateTo=${today}`));
    expect(lastRequest('/api/invoices')).toContain(`dateFrom=${today}&dateTo=${today}`);

    const caption = screen.getByText('Showing').closest('p') as HTMLElement;
    expect(within(caption).getByText('Today')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Today' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('reads a day and a route together — what the owner asked for', async () => {
    stub = stubFetch({ ...BASE });
    renderPage();

    await screen.findByText('Total sales');
    await userEvent.click(screen.getByRole('button', { name: 'Today' }));
    await userEvent.selectOptions(screen.getByLabelText(/filter by route/i), AREA_ID);

    const today = toIsoDate(new Date());
    await waitFor(() => {
      const url = lastRequest('/api/invoices/stats');
      expect(url).toContain(`dateFrom=${today}`);
      expect(url).toContain(`areaId=${AREA_ID}`);
    });

    const caption = screen.getByText('Showing').closest('p') as HTMLElement;
    await waitFor(() => {
      expect(within(caption).getByText('Today')).toBeInTheDocument();
      expect(within(caption).getByText('Iqbal Town')).toBeInTheDocument();
    });
  });

  it('keeps the status filter out of the band, which reports posted, cancelled and draft side by side', async () => {
    stub = stubFetch({ ...BASE });
    renderPage();

    await screen.findByText('Total sales');
    await userEvent.selectOptions(screen.getByLabelText(/filter by status/i), 'CANCELLED');

    await waitFor(() => expect(lastRequest('/api/invoices')).toContain('invoiceStatus=CANCELLED'));
    // Were the band narrowed to cancelled invoices, "Total sales" would read Rs 0
    // — correct, and useless, since it is the status the filter exists to choose.
    expect(lastRequest('/api/invoices/stats')).not.toContain('invoiceStatus');
  });

  it('carries the search term into the band and shows it in the caption', async () => {
    stub = stubFetch({ ...BASE });
    renderPage();

    await screen.findByText('Total sales');
    await userEvent.type(screen.getByLabelText('Search invoices'), 'Ali');

    await waitFor(() => expect(lastRequest('/api/invoices/stats')).toContain('search=Ali'));
    const caption = screen.getByText('Showing').closest('p') as HTMLElement;
    await waitFor(() => expect(within(caption).getByText('“Ali”')).toBeInTheDocument());
  });

  it('keeps the list when only the band fails, and lets the band be retried', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/invoices/stats': errorResponse(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.'),
    });
    renderPage();

    // The table is not held hostage by a failed total.
    expect(await screen.findByText('NT-000001')).toBeInTheDocument();
    expect(await screen.findByText('The figures could not be loaded.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
  });

  it('tags each invoice by how it was paid, beside the customer\'s initials', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/invoices': page([
        invoice,
        {
          ...invoice,
          id: '33333333-3333-4333-8333-333333333332',
          invoiceNumber: 'NT-000002',
          customerName: 'Bilal General Store',
          paidAmount: '0',
          creditAmount: '1000',
        },
        { ...invoice, id: '33333333-3333-4333-8333-333333333333', invoiceNumber: 'NT-000003', status: 'CANCELLED' as const },
      ]),
    });
    renderPage();

    // 400 of 1000 paid at the counter: part paid.
    const partPaid = (await screen.findByText('NT-000001')).closest('tr') as HTMLElement;
    expect(within(partPaid).getByText('Part paid')).toBeInTheDocument();
    expect(within(partPaid).getByText('AT')).toBeInTheDocument();

    const credit = screen.getByText('NT-000002').closest('tr') as HTMLElement;
    expect(within(credit).getByText('On credit')).toBeInTheDocument();
    expect(within(credit).getByText('BG')).toBeInTheDocument();

    const cancelled = screen.getByText('NT-000003').closest('tr') as HTMLElement;
    expect(within(cancelled).getByText('Cancelled')).toBeInTheDocument();
  });
});

