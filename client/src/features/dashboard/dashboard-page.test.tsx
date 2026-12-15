import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes, useLocation } from 'react-router-dom';
import { renderWithProviders } from '@/test/render';
import { administrator } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub } from '@/test/api-mock';
import { formatDate } from '@/lib/format';
import { DashboardPage } from './dashboard-page';
import {
  chartsFixture,
  customersInsightFixture,
  moneyInsightFixture,
  salesInsightFixture,
  stockInsightFixture,
  summaryFixture,
} from './dashboard.fixtures';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner Khan', email: 'owner@naimat.test' });
const summary = summaryFixture;

const BASE = {
  'GET /api/auth/me': dataResponse(admin),
  'GET /api/dashboard/summary': dataResponse(summary),
  'GET /api/dashboard/charts': dataResponse(chartsFixture(30)),
  'GET /api/dashboard/sales': dataResponse(salesInsightFixture(30)),
  'GET /api/dashboard/money': dataResponse(moneyInsightFixture(30)),
  'GET /api/dashboard/stock': dataResponse(stockInsightFixture(30)),
  'GET /api/dashboard/customers': dataResponse(customersInsightFixture(30)),
};

/** Shows the address the dashboard has written, so a test can read it. */
function Address() {
  const location = useLocation();
  return <output aria-label="Address">{location.search}</output>;
}

/** The dashboard links into other sections, so it needs a router with routes. */
function renderDashboard(route = '/') {
  return renderWithProviders(
    <Routes>
      <Route
        path="/"
        element={
          <>
            <DashboardPage />
            <Address />
          </>
        }
      />
      <Route path="/stock" element={<p>Stock screen</p>} />
      <Route path="/payments" element={<p>Payments screen</p>} />
      <Route path="/sales-invoices" element={<p>Invoices screen</p>} />
    </Routes>,
    { user: admin, route },
  );
}

const address = () => screen.getByRole('status', { name: 'Address' });
const callsTo = (path: string) => (stub?.calls ?? []).filter((call) => call.key === `GET ${path}`);

/** A labelled region of the dashboard: Today, This month, Money position, Recent invoices. */
const strip = (name: string) => screen.getByRole('region', { name });

/** One line of a panel list (Money position, Recent invoices, Stock health), by its label. */
const row = (region: HTMLElement, label: string) =>
  within(region).getByText(label).closest('[data-slot="row"]') as HTMLElement;

/** One figure in a strip, by its label. The tile is the label's nearest div. */
const figure = (region: HTMLElement, label: string) =>
  within(region).getByText(label, { selector: 'p' }).closest('div') as HTMLElement;

/** A panel card, by its title. */
const card = (title: string) => screen.getByRole('heading', { name: title }).closest('[data-slot="card"]') as HTMLElement;

describe('DashboardPage: tabs and period', () => {
  it('opens on Overview and moves to a tab through the address', async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard();

    const overview = await screen.findByRole('tab', { name: 'Overview' });
    expect(overview).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByRole('region', { name: 'Today' })).toBeInTheDocument();
    expect(screen.getByRole('tabpanel', { name: 'Overview' })).toBeInTheDocument();
    // The landing view keeps a plain address.
    expect(address()).toHaveTextContent(/^$/);

    await userEvent.click(screen.getByRole('tab', { name: 'Stock' }));

    expect(screen.getByRole('tab', { name: 'Stock' })).toHaveAttribute('aria-selected', 'true');
    expect(overview).toHaveAttribute('aria-selected', 'false');
    expect(address()).toHaveTextContent('?tab=stock');
    expect(screen.getByRole('tabpanel', { name: 'Stock' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Today' })).toBeNull();
  });

  it('opens the tab and period an address names', async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard('/?tab=money&days=7');

    expect(await screen.findByRole('tab', { name: 'Money' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { name: '7 days' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('falls back to Overview and 30 days for an address it does not know', async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard('/?tab=ledger&days=12');

    expect(await screen.findByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { name: '30 days' })).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByRole('region', { name: 'Today' })).toBeInTheDocument();
  });

  it('the period switch writes days and refetches the charts while Today stays', async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard();

    const today = await screen.findByRole('region', { name: 'Today' });
    await screen.findByRole('heading', { name: 'Money received' });
    const summaryCalls = callsTo('/api/dashboard/summary').length;

    await userEvent.click(screen.getByRole('button', { name: '7 days' }));

    expect(address()).toHaveTextContent('?days=7');
    await waitFor(() => {
      expect(callsTo('/api/dashboard/charts').some((call) => call.url.includes('days=7'))).toBe(true);
    });
    // Today and the month are fixed points: the same panel, never refetched.
    expect(today).toBeInTheDocument();
    expect(callsTo('/api/dashboard/summary')).toHaveLength(summaryCalls);
  });

  it('arrow keys move between tabs, and only the open one takes Tab', async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard();

    const tab = (name: string) => screen.getByRole('tab', { name });
    (await screen.findByRole('tab', { name: 'Overview' })).focus();

    await userEvent.keyboard('{ArrowRight}');
    expect(tab('Sales')).toHaveFocus();
    expect(tab('Sales')).toHaveAttribute('aria-selected', 'true');
    expect(address()).toHaveTextContent('?tab=sales');

    await userEvent.keyboard('{End}');
    expect(tab('Customers')).toHaveFocus();

    // Off either end, round to the other.
    await userEvent.keyboard('{ArrowRight}');
    expect(tab('Overview')).toHaveFocus();
    await userEvent.keyboard('{ArrowLeft}');
    expect(tab('Customers')).toHaveFocus();

    await userEvent.keyboard('{Home}');
    expect(tab('Overview')).toHaveFocus();
    expect(tab('Overview')).toHaveAttribute('tabindex', '0');
    expect(tab('Sales')).toHaveAttribute('tabindex', '-1');
  });

  it('marks the selected period as pressed', async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard();

    const thirty = await screen.findByRole('button', { name: '30 days' });
    expect(thirty).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '7 days' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('puts the period switch beside the tabs, above everything it scopes', async () => {
    // It drives every panel on every tab, so sitting inside any one card would
    // claim it belonged to that card alone.
    stub = stubFetch({ ...BASE });
    renderDashboard();

    const group = await screen.findByRole('group', { name: 'Period' });
    await screen.findByRole('heading', { name: 'Money received' });
    expect(group.closest('[data-slot="card"]')).toBeNull();
    expect(group.compareDocumentPosition(screen.getByRole('tabpanel')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('DashboardPage: Overview', () => {
  it("puts today's figures in the navy panel, against the same weekday last week", async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard();

    const today = await screen.findByRole('region', { name: 'Today' });
    expect(within(today).getByText('Compared with last Wednesday')).toBeInTheDocument();

    const sales = figure(today, 'Sales');
    expect(within(sales).getByText(/4,350\.00/)).toBeInTheDocument();
    expect(within(sales).getByText('12%')).toBeInTheDocument();
    expect(within(sales).getByText('3 invoices')).toBeInTheDocument();
    // What went on the book is part of the day's sales, so it is said there.
    expect(within(sales).getByText(/3,000\.00 went on credit/)).toBeInTheDocument();

    const gross = figure(today, 'Gross profit');
    expect(within(gross).getByText(/1,450\.00/)).toBeInTheDocument();
    expect(within(gross).getByText('9%')).toBeInTheDocument();
    expect(within(gross).getByText('33.3% margin')).toBeInTheDocument();
    expect(within(gross).getByText(/Net .*800\.00 after today's expenses/)).toBeInTheDocument();
  });

  it('says "New" when there is nothing to compare with', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/dashboard/summary': dataResponse({
        ...summary,
        comparison: { ...summary.comparison, today: { ...summary.comparison.today, salesChange: null } },
      }),
    });
    renderDashboard();

    const today = await screen.findByRole('region', { name: 'Today' });
    expect(within(figure(today, 'Sales')).getByText('New')).toBeInTheDocument();
  });

  it("shows the month's profit and loss with its margins", async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard();

    const month = await screen.findByRole('region', { name: 'This month' });
    expect(within(month).getByText('1 to 2 Sep')).toBeInTheDocument();

    const sales = figure(month, 'Sales');
    expect(within(sales).getByText(/128,400\.00/)).toBeInTheDocument();
    expect(within(sales).getByText('8.2%')).toBeInTheDocument();
    expect(within(sales).getByText('vs 1 to 2 Aug')).toBeInTheDocument();
    expect(within(sales).getByText('41 invoices')).toBeInTheDocument();

    const gross = figure(month, 'Gross profit');
    expect(within(gross).getByText(/32,400\.00/)).toBeInTheDocument();
    expect(within(gross).getByText(/25\.2% margin, goods cost .*96,000\.00/)).toBeInTheDocument();

    const expenses = figure(month, 'Expenses');
    expect(within(expenses).getByText(/9,600\.00/)).toBeInTheDocument();
    expect(within(expenses).getByText('7.5% of sales, 12 recorded')).toBeInTheDocument();

    const net = figure(month, 'Net profit');
    expect(within(net).getByText(/22,800\.00/)).toBeInTheDocument();
    expect(within(net).getByText('17.8% margin after all costs')).toBeInTheDocument();
  });

  it('shows the money position: what is owed both ways, how much is old, and the two netted', async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard();

    const position = await screen.findByRole('region', { name: 'Money position' });

    expect(within(row(position, 'Cash in hand')).getByText(/15,250\.00/)).toBeInTheDocument();
    expect(within(row(position, 'Cash in hand')).getByText(`Counted from ${formatDate(summary.cash.openingDate)}`)).toBeInTheDocument();

    const owed = row(position, 'Customers owe you');
    expect(within(owed).getByText(/80,576\.00/)).toBeInTheDocument();
    expect(within(owed).getByText('3 customers, 1 over 90 days')).toBeInTheDocument();

    expect(within(row(position, 'You owe suppliers')).getByText(/123,500\.00/)).toBeInTheDocument();

    // Owing more than is owed reads as a negative net, in red.
    const net = within(row(position, 'Net owed to you')).getByText(/-\D*42,924\.00/);
    expect(net.closest('.tabular')).toHaveClass('text-danger');
  });

  it('shows the drawer, and does not conflate it with all money received', async () => {
    // The distinction most likely to be misread on this screen: "Received"
    // counts every method, "Cash in hand" only the till ones. The two are
    // allowed to disagree, and the figures must not imply otherwise.
    stub = stubFetch({ ...BASE });
    renderDashboard();

    const today = await screen.findByRole('region', { name: 'Today' });

    const inHand = figure(today, 'Cash in hand');
    expect(within(inHand).getByText(/15,250\.00/)).toBeInTheDocument();
    expect(within(inHand).getByText(/4,500\.00 in, .*1,250\.00 out today/)).toBeInTheDocument();

    const received = figure(today, 'Received');
    expect(within(received).getByText(/9,800\.00/)).toBeInTheDocument();
    expect(within(received).getByText('4 receipts')).toBeInTheDocument();
    expect(within(received).getByText('Including recoveries')).toBeInTheDocument();
  });

  it('says the balance is movement only when no opening position is declared', async () => {
    // Without an opening figure the total cannot match a physical count, and
    // saying so is better than implying a balance the system cannot know.
    stub = stubFetch({
      ...BASE,
      'GET /api/dashboard/summary': dataResponse({
        ...summary,
        cash: { ...summary.cash, openingBalance: '0', openingDate: null },
      }),
    });
    renderDashboard();

    expect(await screen.findByText(/movement only/)).toBeInTheDocument();
    expect(within(row(strip('Money position'), 'Cash in hand')).getByText('No opening balance set')).toBeInTheDocument();
  });

  it('names the date and timezone the figures belong to', async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard();

    // Without this the operator cannot tell which day "today" means.
    expect(await screen.findByText('Wednesday 2 September 2026, Asia/Karachi')).toBeInTheDocument();
  });

  it('titles the page by what it is rather than greeting', async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard();

    await screen.findByRole('region', { name: 'Today' });
    expect(screen.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
    expect(screen.queryByText(/Welcome/)).toBeNull();
  });

  it('surfaces a load failure with a retry rather than an empty dashboard', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/dashboard/summary': errorResponse(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.'),
    });
    renderDashboard();

    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
    // The tabs stay usable: another tab may load where this one could not.
    expect(screen.getByRole('tab', { name: 'Sales' })).toBeEnabled();
  });

  it('keeps the headline figures when only the charts fail', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/dashboard/charts': errorResponse(500, 'INTERNAL_ERROR', 'Charts are unavailable.'),
    });
    renderDashboard();

    // The summary is a separate query, so a chart failure must not blank the page.
    expect(await screen.findByText(/80,576\.00/)).toBeInTheDocument();
    expect(await screen.findAllByText('Charts are unavailable.')).not.toHaveLength(0);
    expect(screen.getByRole('region', { name: 'Today' })).toBeInTheDocument();
  });

  it('tags each recent invoice by how it was paid', async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard();

    const recent = await screen.findByRole('region', { name: 'Recent invoices' });

    const credit = row(recent, 'Bilal General Store');
    expect(within(credit).getByText('On credit')).toBeInTheDocument();
    expect(within(credit).getByText(/13,000\.00/)).toBeInTheDocument();
    expect(within(credit).getByText(/NT-000007/)).toBeInTheDocument();

    expect(within(row(recent, 'Ayesha Khan')).getByText('Paid')).toBeInTheDocument();
  });

  it('lists products needing restocking with a text status, not colour alone', async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard();

    await screen.findByRole('region', { name: 'Today' });
    const stock = card('Stock health');

    // Short on screen ("Out", "Low"), whole to a screen reader.
    expect(row(stock, 'Dishwash Liquid 1L')).toHaveTextContent('Out of stock');

    const low = row(stock, 'Cooking Oil 5L');
    expect(low).toHaveTextContent('Low stock');
    expect(within(low).getByText(/minimum 12/)).toBeInTheDocument();
  });

  it('shows the stock health breakdown by status, with counts and a percentage', async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard();

    // The bar is drawn for the eye; the caption says it in words.
    expect(
      await screen.findByText('Stock health across 9 active products: 7 well stocked, 1 low, 1 out of stock.'),
    ).toBeInTheDocument();

    const stock = card('Stock health');
    expect(within(stock).getByText('78%')).toBeInTheDocument();
    expect(within(stock).getByText('of 9 active products are well stocked')).toBeInTheDocument();
  });

  it('reports an all-stocked catalogue rather than showing a blank card', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/dashboard/summary': dataResponse({ ...summary, lowStockProducts: [] }),
    });
    renderDashboard();

    expect(await screen.findByText('Everything is stocked')).toBeInTheDocument();
  });

  it('marks a loss in red, with its minus sign', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/dashboard/summary': dataResponse({
        ...summary,
        profit: {
          today: { ...summary.profit.today, grossProfit: '-150', netProfit: '-800', grossMargin: '-3.4' },
          month: { ...summary.profit.month, expenses: '35660', netProfit: '-3260', netMargin: '-2.5' },
        },
      }),
    });
    renderDashboard();

    // The exact currency symbol is Intl's choice; the minus sign ahead of the
    // figure, and the red, are the things actually under test.
    const today = await screen.findByRole('region', { name: 'Today' });
    const todayLoss = within(figure(today, 'Gross profit')).getByText(/-\D*150\.00/).closest('p');
    expect(todayLoss).toHaveClass('text-sidebar-danger');

    const net = within(figure(strip('This month'), 'Net profit')).getByText(/-\D*3,260\.00/).closest('p');
    expect(net).toHaveClass('text-danger');
  });

  it('shows a profit in emerald', async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard();

    const month = await screen.findByRole('region', { name: 'This month' });
    expect(within(figure(month, 'Net profit')).getByText(/22,800\.00/).closest('p')).toHaveClass('text-success');

    const today = strip('Today');
    expect(within(figure(today, 'Gross profit')).getByText(/1,450\.00/).closest('p')).toHaveClass('text-sidebar-marker');
  });

  it('handles a completely empty system without showing blanks', async () => {
    const nothing = {
      revenue: '0',
      costOfGoodsSold: '0',
      grossProfit: '0',
      expenses: '0',
      expenseCount: 0,
      netProfit: '0',
      grossMargin: null,
      netMargin: null,
      expenseShare: null,
    };
    stub = stubFetch({
      ...BASE,
      'GET /api/dashboard/summary': dataResponse({
        ...summary,
        profit: { today: nothing, month: nothing },
        comparison: {
          today: {
            date: '2026-08-26',
            sales: '0',
            received: '0',
            grossProfit: '0',
            salesChange: null,
            receivedChange: null,
            grossProfitChange: null,
          },
          month: { from: '2026-08-01', to: '2026-08-02', sales: '0', salesChange: null },
        },
        profitTrend: summary.profitTrend?.map((day) => ({ ...day, grossProfit: '0' })),
        sales: { todayTotal: '0', todayCount: 0, monthTotal: '0', monthCount: 0 },
        todayMoney: {
          paidOnInvoices: '0',
          creditGiven: '0',
          received: '0',
          receiptCount: 0,
          supplierPaid: '0',
          expensesPaid: '0',
        },
        cash: { inHand: '0', openingBalance: '0', openingDate: null, todayIn: '0', todayOut: '0' },
        receivables: { total: '0', parties: 0, over90: 0 },
        payables: { total: '0', parties: 0 },
        netOwed: '0',
        counts: { customers: 0, products: 0, suppliers: 0 },
        stock: { inStock: 0, lowStock: 0, outOfStock: 0 },
        lowStockProducts: [],
        recentInvoices: [],
      }),
    });
    renderDashboard();

    const today = await screen.findByRole('region', { name: 'Today' });
    const sales = figure(today, 'Sales');
    expect(within(sales).getByText(/0\.00/)).toBeInTheDocument();
    expect(within(sales).getByText('0 invoices')).toBeInTheDocument();
    // Nothing to compare with, and nothing went on credit: said, not blank.
    expect(within(sales).getByText('New')).toBeInTheDocument();
    expect(within(sales).getByText('Nothing went on credit')).toBeInTheDocument();
    expect(within(figure(today, 'Gross profit')).getByText('No sales yet')).toBeInTheDocument();

    const month = strip('This month');
    expect(within(figure(month, 'Net profit')).getByText('Gross profit less expenses')).toBeInTheDocument();
    expect(screen.getByText('No invoices yet')).toBeInTheDocument();
    expect(screen.getByText('No active products yet')).toBeInTheDocument();
  });

  it('links the money position to the screens behind it', async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard();

    const position = await screen.findByRole('region', { name: 'Money position' });
    await userEvent.click(within(position).getByRole('link', { name: 'Customers owe you' }));
    expect(await screen.findByText('Payments screen')).toBeInTheDocument();
  });

  it('opens a tab from a panel link, keeping the period', async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard('/?days=7');

    await screen.findByRole('heading', { name: 'Stock health' });
    await userEvent.click(within(card('Stock health')).getByRole('link', { name: 'Stock tab' }));

    expect(screen.getByRole('tab', { name: 'Stock' })).toHaveAttribute('aria-selected', 'true');
    expect(address()).toHaveTextContent('?tab=stock&days=7');
  });

  it('opens each profit and sales figure on its own report, for the same days', async () => {
    // A figure is only trustworthy if it can be traced. Following one lands on
    // the statement that produced it, not on a default range that disagrees.
    stub = stubFetch({ ...BASE });
    renderDashboard();

    const today = await screen.findByRole('region', { name: 'Today' });
    expect(within(today).getByRole('link', { name: 'Gross profit' })).toHaveAttribute(
      'href',
      '/reports?report=profit-summary&from=2026-09-02&to=2026-09-02',
    );

    const month = strip('This month');
    expect(within(month).getByRole('link', { name: /^Net profit/ })).toHaveAttribute(
      'href',
      '/reports?report=profit-summary&from=2026-09-01&to=2026-09-02',
    );
    expect(within(month).getByRole('link', { name: /^Sales/ })).toHaveAttribute(
      'href',
      '/reports?report=sales-daily&from=2026-09-01&to=2026-09-02',
    );
  });
});
