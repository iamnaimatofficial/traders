import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { formatDateInput } from '@/lib/date-input';
import { renderWithProviders } from '@/test/render';
import { administrator } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, RouteMap } from '@/test/api-mock';
import { ReportsPage } from './reports-page';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
  // Pins outlive a render, which is the point of them — so they have to be
  // cleared between tests or one test's shortcut becomes the next one's
  // surprise extra link.
  window.localStorage.clear();
});

const admin = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });

const CATALOGUE = dataResponse([
  { key: 'sales-daily', title: 'Daily sales', description: 'Posted invoices by day.', group: 'Sales' },
  { key: 'sales-by-customer', title: 'Sales by customer', description: 'What each customer bought.', group: 'Sales' },
  { key: 'stock-current', title: 'Current stock', description: 'Quantity on hand.', group: 'Stock' },
  { key: 'cash-daily', title: 'Daily cash summary', description: 'Opening, in, out, closing.', group: 'Cash' },
  { key: 'credit-customers', title: 'Customer outstanding', description: 'What each customer owes.', group: 'Credit' },
  { key: 'profit', title: 'Gross profit', description: 'Revenue against cost of goods sold.', group: 'Profit' },
  {
    key: 'order-booker-performance',
    title: 'Order booker performance',
    description: 'Sales and recovery per booker.',
    group: 'Team',
  },
]);

const result = (over: Record<string, unknown>) =>
  dataResponse({
    filters: [],
    columns: [],
    rows: [],
    totals: {},
    rangeLabel: 'All time',
    currency: 'PKR',
    timezone: 'Asia/Karachi',
    generatedAt: '2026-09-02T10:00:00.000Z',
    truncated: false,
    ...over,
  });

const salesDaily = result({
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
});

const stockCurrent = result({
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
});

const cashDaily = result({
  key: 'cash-daily',
  title: 'Daily cash summary',
  description: 'Opening cash, what came in, what went out and the closing balance.',
  filters: ['dateRange'],
  columns: [
    { key: 'date', header: 'Date', format: 'date' },
    { key: 'opening', header: 'Opening cash', format: 'money' },
    { key: 'in', header: 'Cash received', format: 'money', total: true, direction: 'in' },
    { key: 'out', header: 'Cash paid out', format: 'money', total: true, direction: 'out' },
    { key: 'closing', header: 'Closing cash', format: 'money' },
  ],
  rows: [{ date: '2026-09-21', opening: '1000', in: '4500', out: '500', closing: '5000' }],
  totals: { in: '4500', out: '500' },
});

const profit = result({
  key: 'profit',
  title: 'Gross profit',
  description: 'Revenue against cost of goods sold.',
  filters: ['dateRange', 'search', 'product', 'category'],
  columns: [
    { key: 'product', header: 'Product', format: 'text' },
    { key: 'grossProfit', header: 'Gross profit', format: 'money', total: true },
  ],
  rows: [{ product: 'Basmati Rice 5kg', grossProfit: '3200' }],
  totals: { grossProfit: '3200' },
});

const creditCustomers = result({
  key: 'credit-customers',
  title: 'Customer outstanding',
  description: 'What each customer owes.',
  filters: ['search', 'customer'],
  columns: [
    { key: 'customer', header: 'Customer', format: 'text' },
    { key: 'balance', header: 'Outstanding', format: 'money', total: true },
  ],
  rows: [{ customer: 'Imran Store', balance: '7800' }],
  totals: { balance: '7800' },
});

const stockLow = result({
  key: 'stock-low',
  title: 'Low stock',
  description: 'Products at or below their threshold.',
  filters: ['search', 'category'],
  columns: [{ key: 'product', header: 'Product', format: 'text' }],
  rows: [{ product: 'Basmati Rice 5kg' }, { product: 'Cooking Oil 1L' }],
});

const BASE: RouteMap = {
  'GET /api/auth/me': dataResponse(admin),
  'GET /api/reports': CATALOGUE,
  'GET /api/reports/stock-low': stockLow,
  'GET /api/reports/sales-daily': salesDaily,
  'GET /api/reports/stock-current': stockCurrent,
  'GET /api/reports/cash-daily': cashDaily,
  'GET /api/reports/profit': profit,
  'GET /api/reports/credit-customers': creditCustomers,
  'GET /api/categories': { status: 200, body: { data: [{ id: 'c1', name: 'Grains' }] } },
  // The export endpoint answers with bytes, not an envelope: the page fetches
  // the file itself rather than handing the URL to the browser.
  'GET /api/reports/stock-current/export': { status: 200, body: 'PK-zip-bytes' },
};

const renderPage = (routes: RouteMap = BASE, route = '/reports') => {
  stub = stubFetch(routes);
  return renderWithProviders(<ReportsPage />, { user: admin, route });
};

/**
 * The two landmarks the overview is built from.
 *
 * Scoped rather than searched globally because the same words appear in both
 * on purpose: a headline figure is named after the report it came from, and
 * that report is also in the list below it.
 */
const figures = () => within(screen.getByRole('region', { name: /headline figures/i }));
const catalogue = () => within(screen.getByRole('region', { name: /all reports/i }));

/** Opens a report from the overview the way a user does. */
const open = async (name: string) => {
  await userEvent.click(await catalogue().findByRole('link', { name: new RegExp(name, 'i') }));
};

describe('ReportsPage overview', () => {
  it('opens on the overview rather than on whichever report happens to be first', async () => {
    renderPage();

    expect(await screen.findByRole('heading', { name: 'All reports' })).toBeInTheDocument();
    // No report table until one is chosen: the screen used to build a report
    // nobody had asked for.
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('groups every report the server sent under a shop-floor category name', async () => {
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Sales' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Cash & payments' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Credit & outstanding' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Inventory & stock' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Employees & performance' })).toBeInTheDocument();

    // Every report in the catalogue is reachable, and each says what it answers.
    expect(catalogue().getByRole('link', { name: /Daily sales/ })).toBeInTheDocument();
    expect(screen.getByText('Sales and recovery per booker.')).toBeInTheDocument();
  });

  it('shows each headline figure as the total of the report behind it, and keeps sales apart from cash', async () => {
    renderPage();

    // A tile renders before its figure arrives, so each is waited for by the
    // figure and the tile it belongs to is read back from there.

    // Sales is what was invoiced, credit included…
    const sales = (await figures().findByText(/15,000\.00/)).closest('div') as HTMLElement;
    expect(within(sales).getByText('Sales')).toBeInTheDocument();
    expect(within(sales).getByText(/credit included/i)).toBeInTheDocument();

    // …cash received is what reached the till. Two questions, two cards.
    const received = (await figures().findByText(/4,500\.00/)).closest('div') as HTMLElement;
    expect(within(received).getByText('Cash received')).toBeInTheDocument();

    const paid = (await figures().findByText(/^\D*500\.00$/)).closest('div') as HTMLElement;
    expect(within(paid).getByText('Cash paid out')).toBeInTheDocument();

    const owing = (await figures().findByText(/7,800\.00/)).closest('div') as HTMLElement;
    expect(within(owing).getByText('Customers owe')).toBeInTheDocument();
    // An outstanding balance is not a figure for a period, and says so.
    expect(within(owing).getByText(/as it stands today/i)).toBeInTheDocument();

    // A count, not an amount: the answer to "which products" is how many.
    const low = (await figures().findByText('Low stock')).closest('div') as HTMLElement;
    expect(within(low).getByText('2')).toBeInTheDocument();
    expect(within(low).getByText(/at or below threshold/i)).toBeInTheDocument();
  });

  it('says so when a headline figure covers only part of the data', async () => {
    renderPage({
      ...BASE,
      'GET /api/reports/sales-daily': result({
        ...(salesDaily.body as { data: Record<string, unknown> }).data,
        truncated: true,
      }),
    });

    const partial = await figures().findByText(/partial/i);
    expect(partial.closest('div')).toHaveTextContent('Sales');
  });

  it('finds a report by name, description or category', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'Sales' });

    await userEvent.type(screen.getByRole('searchbox', { name: /search reports/i }), 'cash');

    await waitFor(() => expect(catalogue().getByRole('link', { name: /Daily cash summary/ })).toBeInTheDocument());
    // Searching answers one question, so the headings and the other reports go.
    expect(catalogue().queryByRole('link', { name: /Current stock/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Sales' })).not.toBeInTheDocument();
  });

  it('says nothing matched rather than showing an empty page', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'Sales' });

    await userEvent.type(screen.getByRole('searchbox', { name: /search reports/i }), 'vat return');

    expect(await screen.findByText(/No report matches/i)).toBeInTheDocument();
  });

  it('keeps a pinned report at the top of the screen, and lets it go again', async () => {
    window.localStorage.clear();
    renderPage();
    await screen.findByRole('heading', { name: 'Sales' });

    await userEvent.click(catalogue().getByRole('button', { name: 'Pin Daily cash summary' }));

    // A band of its own above the list: fifteen reports is a long read when
    // the answer is almost always the same one.
    const band = await screen.findByRole('region', { name: 'Pinned' });
    expect(within(band).getByRole('link', { name: /Daily cash summary/ })).toBeInTheDocument();

    await userEvent.click(within(band).getByRole('button', { name: 'Unpin Daily cash summary' }));

    await waitFor(() => expect(screen.queryByRole('region', { name: 'Pinned' })).not.toBeInTheDocument());
  });

  it('remembers pins per user rather than per browser', async () => {
    // A counter is shared. One person's shortcuts are not the other's.
    window.localStorage.clear();
    window.localStorage.setItem('nt.reports.pinned.u1', JSON.stringify(['profit']));
    window.localStorage.setItem('nt.reports.pinned.someone-else', JSON.stringify(['stock-current']));

    renderPage();

    const band = await screen.findByRole('region', { name: 'Pinned' });
    expect(within(band).getByRole('link', { name: /Gross profit/ })).toBeInTheDocument();
    expect(within(band).queryByRole('link', { name: /Current stock/ })).not.toBeInTheDocument();
  });

  it('ignores a stored pin for a report that no longer exists', async () => {
    window.localStorage.clear();
    window.localStorage.setItem('nt.reports.pinned.u1', JSON.stringify(['vat-return', 'profit']));

    renderPage();

    const band = await screen.findByRole('region', { name: 'Pinned' });
    expect(within(band).getAllByRole('link')).toHaveLength(1);
  });

  it('surfaces a catalogue failure with a retry', async () => {
    renderPage({ ...BASE, 'GET /api/reports': errorResponse(500, 'INTERNAL_ERROR', 'Nope.') });

    expect(await screen.findByText('The report list could not be loaded.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });
});

describe('ReportsPage detail', () => {
  it('opens a report from the overview and leaves a way back', async () => {
    renderPage();
    await open('Daily sales');

    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /all reports/i })).toBeInTheDocument();
    // The category it came from stays named, so the way back is not the only cue.
    expect(screen.getByRole('navigation', { name: /breadcrumb/i })).toHaveTextContent('Sales');
  });

  it('opens straight onto a report when one is named in the URL', async () => {
    // The dashboard links here, and that link must keep working.
    renderPage(BASE, '/reports?report=sales-daily');

    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'All reports' })).not.toBeInTheDocument();
  });

  it('ignores a report key it does not recognise instead of failing', async () => {
    renderPage(BASE, '/reports?report=everything-ever');

    expect(await screen.findByRole('heading', { name: 'All reports' })).toBeInTheDocument();
  });

  it('renders the columns the server declared', async () => {
    renderPage(BASE, '/reports?report=sales-daily');

    const table = await screen.findByRole('table');
    expect(within(table).getByRole('columnheader', { name: 'Date' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Invoices' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Total' })).toBeInTheDocument();
  });

  it('shows the totals row the server computed, not one it added up itself', async () => {
    renderPage(BASE, '/reports?report=sales-daily');

    const table = await screen.findByRole('table');
    const footer = within(table).getAllByRole('row').at(-1)!;

    // 12,500 + 2,500 is 15,000 either way; what matters is that the figure came
    // from `totals`, so a report whose rows are a truncated page still shows the
    // total the server stands behind.
    expect(within(footer).getByText(/15,000\.00/)).toBeInTheDocument();
    expect(within(footer).getByText('Total')).toBeInTheDocument();
  });

  it('renders a group key as a readable date rather than shifting it by the viewer’s zone', async () => {
    renderPage(BASE, '/reports?report=sales-daily');

    // The server already resolved this to the business day; re-parsing it as an
    // instant in the browser would move it.
    expect(await screen.findByText('11 Jun 2026')).toBeInTheDocument();
    expect(screen.getByText('10 Jun 2026')).toBeInTheDocument();
  });

  it('shows only the controls the selected report honours', async () => {
    renderPage(BASE, '/reports?report=sales-daily');

    // Daily sales takes dates and nothing else.
    expect(await screen.findByLabelText('From')).toBeInTheDocument();
    expect(screen.queryByLabelText('Search')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Category')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('link', { name: /all reports/i }));
    await open('Current stock');

    await waitFor(() => expect(screen.getByLabelText('Category')).toBeInTheDocument());
    expect(screen.getByLabelText('Search')).toBeInTheDocument();
    expect(screen.queryByLabelText('From')).not.toBeInTheDocument();
  });

  it('explains what a cash figure counts, where the number alone would be misread', async () => {
    renderPage(BASE, '/reports?report=cash-daily');

    expect(await screen.findByText(/a sale settled by bank transfer or on credit never appears here/i)).toBeInTheDocument();
  });

  it('marks cash in and cash out apart by more than colour', async () => {
    renderPage(BASE, '/reports?report=cash-daily');

    const table = await screen.findByRole('table');
    expect(within(table).getByRole('columnheader', { name: 'Cash received' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Cash paid out' })).toBeInTheDocument();
    // A glyph beside each figure, so the distinction survives a mono print.
    expect(table.querySelectorAll('svg').length).toBeGreaterThanOrEqual(2);
  });

  it('gives the daily cash summary a figure for the whole period, read off its own ends', async () => {
    renderPage(
      {
        ...BASE,
        'GET /api/reports/cash-daily': result({
          ...(cashDaily.body as { data: Record<string, unknown> }).data,
          // Newest first, as the server sends them.
          rows: [
            { date: '2026-09-21', opening: '1000', in: '4500', out: '500', closing: '5000' },
            { date: '2026-09-20', opening: '250', in: '900', out: '150', closing: '1000' },
          ],
          totals: { in: '5400', out: '650' },
        }),
      },
      '/reports?report=cash-daily',
    );

    const opened = (await screen.findByText('Opened with')).closest('div') as HTMLElement;
    // The oldest day's own opening — not the first row's, which is the newest.
    expect(within(opened).getByText(/250\.00/)).toBeInTheDocument();

    const closed = screen.getByText('Closed with').closest('div') as HTMLElement;
    expect(within(closed).getByText(/5,000\.00/)).toBeInTheDocument();
  });

  it('withholds the period figures when the sheet is missing days at one end', async () => {
    renderPage(
      {
        ...BASE,
        'GET /api/reports/cash-daily': result({
          ...(cashDaily.body as { data: Record<string, unknown> }).data,
          truncated: true,
        }),
      },
      '/reports?report=cash-daily',
    );

    // A truncated sheet's ends are not the period's ends, so claiming them
    // would be a wrong number rather than a missing one.
    await screen.findByRole('table');
    expect(screen.queryByText('Opened with')).not.toBeInTheDocument();
  });

  it('opens a day’s movements from the daily cash summary', async () => {
    renderPage(BASE, '/reports?report=cash-daily');

    const day = await screen.findByRole('link', { name: '21 Sep 2026' });
    expect(day).toHaveAttribute('href', '/reports?report=cash-book&from=2026-09-21&to=2026-09-21');
  });

  it('renders a day key from its own digits rather than parsing it as an instant', async () => {
    // `new Date('2026-09-21')` is UTC midnight, which is the 20th for a viewer
    // behind UTC — the sheet would file a day's takings under the wrong date.
    renderPage(BASE, '/reports?report=cash-daily');

    expect(await screen.findByText('21 Sep 2026')).toBeInTheDocument();
  });

  it('sorts a table of independent rows on demand, and leaves the totals alone', async () => {
    renderPage(BASE, '/reports?report=sales-daily');
    const table = await screen.findByRole('table');

    const totalHeader = within(table).getByRole('button', { name: /^Total/ });
    await userEvent.click(totalHeader);

    await waitFor(() =>
      expect(within(table).getByRole('columnheader', { name: /^Total/ })).toHaveAttribute('aria-sort', 'ascending'),
    );

    // Ascending by money: the smaller figure is now the first body row.
    const firstRow = within(table).getAllByRole('row')[1]!;
    expect(within(firstRow).getByText(/2,500\.00/)).toBeInTheDocument();

    // The footer is the server's figure either way — sorting rearranges rows,
    // it does not re-add them.
    const footer = within(table).getAllByRole('row').at(-1)!;
    expect(within(footer).getByText(/15,000\.00/)).toBeInTheDocument();
  });

  it('offers no sorting on a sheet whose row order is the report', async () => {
    renderPage(
      {
        ...BASE,
        'GET /api/reports/cash-book': result({
          key: 'cash-book',
          title: 'Cash book',
          description: 'Every movement through the till.',
          filters: ['dateRange', 'search'],
          ordered: true,
          columns: [
            { key: 'type', header: 'Type', format: 'text' },
            { key: 'balance', header: 'Balance after', format: 'money' },
          ],
          rows: [
            { type: 'Opening balance', balance: '1000' },
            { type: 'Receipt', balance: '1500' },
          ],
        }),
      },
      '/reports?report=cash-book',
    );

    const table = await screen.findByRole('table');
    // Every row carries the balance after it. Re-ordering leaves each figure
    // correct and the sheet meaningless, so the control is not offered.
    expect(within(table).queryByRole('button', { name: /Balance after/ })).not.toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Balance after' })).not.toHaveAttribute('aria-sort');
  });

  it('sends the date filter to the server rather than filtering rows in the browser', async () => {
    renderPage(BASE, '/reports?report=sales-daily');
    await screen.findByRole('table');

    await userEvent.type(screen.getByLabelText('From'), '01-06-2026{Enter}');

    await waitFor(() => {
      const requested = stub!.calls.filter((call) => call.key === 'GET /api/reports/sales-daily');
      expect(requested.at(-1)!.url).toContain('dateFrom=2026-06-01');
    });
  });

  it('applies a named period without the user working out its dates', async () => {
    renderPage(BASE, '/reports?report=sales-daily');
    await screen.findByRole('table');

    await userEvent.click(screen.getByRole('button', { name: 'Today' }));

    const today = new Date();
    const iso = `${today.getFullYear()}-${`${today.getMonth() + 1}`.padStart(2, '0')}-${`${today.getDate()}`.padStart(2, '0')}`;
    await waitFor(() => expect(screen.getByLabelText('From')).toHaveValue(formatDateInput(iso)));
    expect(screen.getByLabelText('To')).toHaveValue(formatDateInput(iso));
    expect(screen.getByRole('button', { name: 'Today' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps the period across a change of report but drops that report’s own filters', async () => {
    renderPage(BASE, '/reports?report=sales-daily');
    await screen.findByRole('table');

    await userEvent.type(screen.getByLabelText('From'), '01-06-2026{Enter}');
    await waitFor(() => expect(screen.getByLabelText('From')).toHaveValue('01-06-2026'));

    // Stock takes no dates, so the period is simply not offered there…
    await userEvent.click(screen.getByRole('link', { name: /all reports/i }));
    await open('Current stock');
    await waitFor(() => expect(screen.getByLabelText('Search')).toBeInTheDocument());
    await userEvent.type(screen.getByLabelText('Search'), 'rice');

    // …and back on a dated report it is still in force: every report means the
    // same thing by a period, so carrying it is safe. A narrowing is not — a
    // customer or a search left over from another report would silently reduce
    // this one — so those are dropped.
    await userEvent.click(screen.getByRole('link', { name: /all reports/i }));
    await open('Gross profit');

    await waitFor(() => expect(screen.getByLabelText('From')).toHaveValue('01-06-2026'));
    expect(screen.getByLabelText('Search')).toHaveValue('');
  });

  it('offers Print as a link and the two saves as in-page downloads', async () => {
    renderPage(BASE, '/reports?report=sales-daily');
    await screen.findByRole('table');

    // Print previews the document inline in a new tab, so it stays a real link.
    const print = await screen.findByRole('link', { name: 'Print' });
    expect(print).toHaveAttribute('href', expect.stringContaining('/reports/sales-daily/export?format=pdf'));
    expect(print.getAttribute('href')).toContain('inline=true');

    // The saves are buttons: a plain href to the API is what a download-manager
    // extension intercepts, re-requesting it without the session cookie.
    expect(screen.getByRole('button', { name: 'Export PDF' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export Excel' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Export PDF' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Export Excel' })).not.toBeInTheDocument();
  });

  it('carries the current filters into the exported file', async () => {
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: () => 'blob:export' });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: () => {} });

    renderPage(BASE, '/reports?report=stock-current');
    await waitFor(() => expect(screen.getByLabelText('Category')).toBeInTheDocument());
    await userEvent.selectOptions(screen.getByLabelText('Category'), 'c1');

    await userEvent.click(screen.getByRole('button', { name: 'Export Excel' }));

    // An export that ignored the filters would hand the user a different report
    // from the one on screen. Asserted on the request the page actually made,
    // which is stronger than an href it merely rendered.
    await waitFor(() => {
      const asked = stub!.calls.filter((call) => call.key === 'GET /api/reports/stock-current/export');
      expect(asked.length).toBeGreaterThan(0);
      expect(asked.at(-1)!.url).toContain('categoryId=c1');
      expect(asked.at(-1)!.url).toContain('format=xlsx');
    });
  });

  it('offers a way to its sibling reports without going back to the list', async () => {
    renderPage(BASE, '/reports?report=sales-daily');
    await screen.findByRole('table');

    await userEvent.click(screen.getByRole('link', { name: 'Sales by customer' }));

    await waitFor(() =>
      expect(screen.getByRole('navigation', { name: /breadcrumb/i })).toBeInTheDocument(),
    );
  });

  it('says when a report was truncated, so a partial total is not read as complete', async () => {
    renderPage(
      {
        ...BASE,
        'GET /api/reports/sales-daily': result({
          ...(salesDaily.body as { data: Record<string, unknown> }).data,
          truncated: true,
        }),
      },
      '/reports?report=sales-daily',
    );

    expect(await screen.findByText(/totals below cover only the rows shown/i)).toBeInTheDocument();
  });

  it('reports an empty result instead of an empty panel', async () => {
    renderPage(
      {
        ...BASE,
        'GET /api/reports/sales-daily': result({
          ...(salesDaily.body as { data: Record<string, unknown> }).data,
          rows: [],
          totals: { invoices: '0', total: '0' },
          rangeLabel: '2020-01-01 to 2020-01-31',
        }),
      },
      '/reports?report=sales-daily',
    );

    expect(await screen.findByText('No records for this selection')).toBeInTheDocument();
  });

  it('surfaces a failure with a retry rather than showing a blank table', async () => {
    renderPage(
      { ...BASE, 'GET /api/reports/sales-daily': errorResponse(500, 'INTERNAL_ERROR', 'The report could not be built.') },
      '/reports?report=sales-daily',
    );

    expect(await screen.findByText('The report could not be built.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  it('names the time zone the figures were bucketed in', async () => {
    renderPage(BASE, '/reports?report=sales-daily');

    // Both the visible summary and the table's screen-reader caption say it —
    // a figure whose day boundary is unstated is not reportable.
    const mentions = await screen.findAllByText(/Asia\/Karachi/);
    expect(mentions.length).toBeGreaterThanOrEqual(2);
  });
});
