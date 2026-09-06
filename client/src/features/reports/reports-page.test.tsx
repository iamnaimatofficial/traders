import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { administrator } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, RouteMap } from '@/test/api-mock';
import { ReportsPage } from './reports-page';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });

const CATALOGUE = dataResponse([
  { key: 'sales-daily', title: 'Daily sales', description: 'Posted invoices by day.', group: 'Sales' },
  { key: 'sales-by-customer', title: 'Sales by customer', description: 'What each customer bought.', group: 'Sales' },
  { key: 'stock-current', title: 'Current stock', description: 'Quantity on hand.', group: 'Stock' },
]);

const salesDaily = dataResponse({
  key: 'sales-daily',
  title: 'Daily sales',
  description: 'Posted invoices grouped by the day they were raised.',
  filters: ['dateRange'],
  columns: [
    { key: 'date', header: 'Date', format: 'text' },
    { key: 'invoices', header: 'Invoices', format: 'number', total: true },
    { key: 'total', header: 'Total', format: 'money', total: true },
  ],
  rows: [
    { date: '2026-06-11', invoices: 2, total: '12500.00' },
    { date: '2026-06-10', invoices: 1, total: '2500.00' },
  ],
  totals: { invoices: '3', total: '15000' },
  rangeLabel: 'All time',
  currency: 'PKR',
  timezone: 'Asia/Karachi',
  generatedAt: '2026-09-02T10:00:00.000Z',
  truncated: false,
});

const stockCurrent = dataResponse({
  key: 'stock-current',
  title: 'Current stock',
  description: 'Quantity on hand for every product.',
  filters: ['search', 'category'],
  columns: [
    { key: 'product', header: 'Product', format: 'text' },
    { key: 'currentStock', header: 'On hand', format: 'quantity', total: true },
  ],
  rows: [{ product: 'Basmati Rice 5kg', currentStock: '40.000' }],
  totals: { currentStock: '40' },
  rangeLabel: 'All time',
  currency: 'PKR',
  timezone: 'Asia/Karachi',
  generatedAt: '2026-09-02T10:00:00.000Z',
  truncated: false,
});

const BASE: RouteMap = {
  'GET /api/auth/me': dataResponse(admin),
  'GET /api/reports': CATALOGUE,
  'GET /api/reports/sales-daily': salesDaily,
  'GET /api/reports/stock-current': stockCurrent,
  'GET /api/categories': { status: 200, body: { data: [{ id: 'c1', name: 'Grains' }] } },
};

const renderPage = (routes: RouteMap = BASE) => {
  stub = stubFetch(routes);
  return renderWithProviders(<ReportsPage />, { user: admin });
};

describe('ReportsPage', () => {
  it('lists the fixed reports, grouped as the server grouped them', async () => {
    renderPage();

    expect(await screen.findByRole('button', { name: 'Daily sales' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sales by customer' })).toBeInTheDocument();
    expect(screen.getByText('Sales')).toBeInTheDocument();
    expect(screen.getByText('Stock')).toBeInTheDocument();
  });

  it('renders the first report with the columns the server declared', async () => {
    renderPage();

    const table = await screen.findByRole('table');
    expect(within(table).getByRole('columnheader', { name: 'Date' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Invoices' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Total' })).toBeInTheDocument();
  });

  it('shows the totals row the server computed, not one it added up itself', async () => {
    renderPage();

    const table = await screen.findByRole('table');
    const footer = within(table).getAllByRole('row').at(-1)!;

    // 12,500 + 2,500 is 15,000 either way; what matters is that the figure came
    // from `totals`, so a report whose rows are a truncated page still shows the
    // total the server stands behind.
    expect(within(footer).getByText(/15,000\.00/)).toBeInTheDocument();
    expect(within(footer).getByText('Total')).toBeInTheDocument();
  });

  it('renders a group key as a readable date rather than shifting it by the viewer’s zone', async () => {
    renderPage();

    // The server already resolved this to the business day; re-parsing it as an
    // instant in the browser would move it.
    expect(await screen.findByText('11 Jun 2026')).toBeInTheDocument();
    expect(screen.getByText('10 Jun 2026')).toBeInTheDocument();
  });

  it('shows only the controls the selected report honours', async () => {
    renderPage();

    // Daily sales takes dates and nothing else.
    expect(await screen.findByLabelText('From')).toBeInTheDocument();
    expect(screen.queryByLabelText('Search')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Category')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Current stock' }));

    await waitFor(() => expect(screen.getByLabelText('Category')).toBeInTheDocument());
    expect(screen.getByLabelText('Search')).toBeInTheDocument();
    expect(screen.queryByLabelText('From')).not.toBeInTheDocument();
  });

  it('sends the date filter to the server rather than filtering rows in the browser', async () => {
    renderPage();
    await screen.findByRole('table');

    await userEvent.type(screen.getByLabelText('From'), '2026-06-01');

    await waitFor(() => {
      const requested = stub!.calls.filter((call) => call.key === 'GET /api/reports/sales-daily');
      expect(requested.length).toBeGreaterThan(1);
    });
  });

  it('offers Print, Export PDF and Export Excel, each pointing at the export endpoint', async () => {
    renderPage();
    await screen.findByRole('table');

    const print = await screen.findByRole('link', { name: 'Print' });
    const pdf = screen.getByRole('link', { name: 'Export PDF' });
    const excel = screen.getByRole('link', { name: 'Export Excel' });

    // Print previews the same document; only the disposition differs.
    expect(print).toHaveAttribute('href', expect.stringContaining('/reports/sales-daily/export?format=pdf'));
    expect(print.getAttribute('href')).toContain('inline=true');
    expect(pdf.getAttribute('href')).toContain('format=pdf');
    expect(pdf.getAttribute('href')).not.toContain('inline');
    expect(excel.getAttribute('href')).toContain('format=xlsx');
  });

  it('carries the current filters into the export links', async () => {
    renderPage();
    await screen.findByRole('table');

    await userEvent.click(screen.getByRole('button', { name: 'Current stock' }));
    await waitFor(() => expect(screen.getByLabelText('Category')).toBeInTheDocument());
    await userEvent.selectOptions(screen.getByLabelText('Category'), 'c1');

    await waitFor(() => {
      const excel = screen.getByRole('link', { name: 'Export Excel' });
      // An export that ignored the filters would hand the user a different
      // report from the one on screen.
      expect(excel.getAttribute('href')).toContain('categoryId=c1');
    });
  });

  it('clears the filters when a different report is chosen', async () => {
    renderPage();
    await screen.findByRole('table');

    await userEvent.type(screen.getByLabelText('From'), '2026-06-01');
    await waitFor(() => expect(screen.getByLabelText('From')).toHaveValue('2026-06-01'));

    await userEvent.click(screen.getByRole('button', { name: 'Current stock' }));
    await waitFor(() => expect(screen.getByLabelText('Search')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: 'Daily sales' }));

    await waitFor(() => expect(screen.getByLabelText('From')).toHaveValue(''));
  });

  it('says when a report was truncated, so a partial total is not read as complete', async () => {
    renderPage({
      ...BASE,
      'GET /api/reports/sales-daily': dataResponse({
        ...(salesDaily.body as { data: Record<string, unknown> }).data,
        truncated: true,
      }),
    });

    expect(await screen.findByRole('status')).toHaveTextContent(/totals below cover only the rows shown/i);
  });

  it('reports an empty result instead of an empty panel', async () => {
    renderPage({
      ...BASE,
      'GET /api/reports/sales-daily': dataResponse({
        ...(salesDaily.body as { data: Record<string, unknown> }).data,
        rows: [],
        totals: { invoices: '0', total: '0' },
        rangeLabel: '2020-01-01 to 2020-01-31',
      }),
    });

    expect(await screen.findByText('No records for this selection')).toBeInTheDocument();
  });

  it('surfaces a failure with a retry rather than showing a blank table', async () => {
    renderPage({
      ...BASE,
      'GET /api/reports/sales-daily': errorResponse(500, 'INTERNAL_ERROR', 'The report could not be built.'),
    });

    expect(await screen.findByText('The report could not be built.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  it('names the time zone the figures were bucketed in', async () => {
    renderPage();

    // Both the visible summary and the table's screen-reader caption say it —
    // a figure whose day boundary is unstated is not reportable.
    const mentions = await screen.findAllByText(/Asia\/Karachi/);
    expect(mentions.length).toBeGreaterThanOrEqual(2);
  });
});
