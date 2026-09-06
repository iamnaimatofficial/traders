import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { renderWithProviders } from '@/test/render';
import { administrator } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub } from '@/test/api-mock';
import { DashboardPage } from './dashboard-page';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner Khan', email: 'owner@naimat.test' });

const summary = {
  currency: 'PKR',
  timezone: 'Asia/Karachi',
  today: '2026-09-02',
  sales: { todayTotal: '4350', todayCount: 3, monthTotal: '128400', monthCount: 41 },
  receivables: { total: '80576', parties: 3 },
  payables: { total: '123500', parties: 3 },
  counts: { customers: 5, products: 9, suppliers: 3 },
  stock: { inStock: 7, lowStock: 1, outOfStock: 1 },
  lowStockProducts: [
    {
      productId: 'p9',
      name: 'Dishwash Liquid 1L',
      sku: 'DISH-1L',
      unit: 'btl',
      currentStock: '0',
      threshold: '10',
      status: 'OUT_OF_STOCK' as const,
    },
    {
      productId: 'p8',
      name: 'Cooking Oil 5L',
      sku: 'OIL-5L',
      unit: 'can',
      currentStock: '4',
      threshold: '12',
      status: 'LOW_STOCK' as const,
    },
  ],
  recentInvoices: [
    {
      id: 'i2',
      invoiceNumber: 'NT-000008',
      date: '2026-09-02T06:30:00.000Z',
      customerName: 'Ayesha Khan',
      total: '2750',
      creditAmount: '0',
      status: 'POSTED' as const,
    },
    {
      id: 'i1',
      invoiceNumber: 'NT-000007',
      date: '2026-09-01T06:30:00.000Z',
      customerName: 'Bilal General Store',
      total: '13000',
      creditAmount: '13000',
      status: 'POSTED' as const,
    },
  ],
};

const charts = (days: number) => ({
  currency: 'PKR',
  days,
  salesOverview: Array.from({ length: days }, (_, index) => ({
    date: `2026-08-${String(index + 1).padStart(2, '0')}`,
    total: index === days - 1 ? '4350' : '0',
    cost: index === days - 1 ? '2610' : '0',
    profit: index === days - 1 ? '1740' : '0',
    invoices: index === days - 1 ? 3 : 0,
  })),
  topProducts: [
    { productId: 'p1', name: 'Basmati Rice 5kg', sku: 'RICE-BAS-5', quantity: '25', revenue: '51250' },
    { productId: 'p2', name: 'Wheat Flour 10kg', sku: 'FLOUR-10', quantity: '16', revenue: '20800' },
  ],
  profitSummary: {
    revenue: '4350',
    costOfGoodsSold: '2610',
    grossProfit: '1740',
    expenses: '500',
    expenseCount: 2,
    netProfit: '1240',
    byCategory: [
      { categoryId: 'c1', categoryName: 'Rent', amount: '300', count: 1 },
      { categoryId: 'c2', categoryName: 'Utilities', amount: '200', count: 1 },
    ],
  },
});

const BASE = {
  'GET /api/auth/me': dataResponse(admin),
  'GET /api/dashboard/summary': dataResponse(summary),
  'GET /api/dashboard/charts': dataResponse(charts(30)),
};

/** The dashboard links into other sections, so it needs a router with routes. */
function renderDashboard() {
  return renderWithProviders(
    <Routes>
      <Route path="/" element={<DashboardPage />} />
      <Route path="/stock" element={<p>Stock screen</p>} />
      <Route path="/payments" element={<p>Payments screen</p>} />
    </Routes>,
    { user: admin, route: '/' },
  );
}

describe('DashboardPage', () => {
  it('shows the headline figures exactly as the server reported them', async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard();

    const todayTile = (await screen.findByText("Today's sales")).closest('div') as HTMLElement;
    expect(within(todayTile).getByText(/4,350\.00/)).toBeInTheDocument();
    expect(within(todayTile).getByText('3 invoices')).toBeInTheDocument();

    const receivable = screen.getByText('Receivable').closest('div') as HTMLElement;
    expect(within(receivable).getByText(/80,576\.00/)).toBeInTheDocument();
    expect(within(receivable).getByText('3 customers owing')).toBeInTheDocument();

    const payable = screen.getByText('Payable').closest('div') as HTMLElement;
    expect(within(payable).getByText(/123,500\.00/)).toBeInTheDocument();
  });

  it('names the date and timezone the figures belong to', async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard();

    // Without this the operator cannot tell which day "today" means.
    expect(await screen.findByText(/Asia\/Karachi/)).toBeInTheDocument();
  });

  it('greets the signed-in user', async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard();
    expect(await screen.findByText('Welcome, Owner')).toBeInTheDocument();
  });

  it('surfaces a load failure with a retry rather than an empty dashboard', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/dashboard/summary': errorResponse(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.'),
    });
    renderDashboard();

    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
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
  });

  it('refetches only the charts when the period changes', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/dashboard/charts': dataResponse(charts(7)) });
    renderDashboard();

    await screen.findByText('Revenue & profit');
    const summaryCallsBefore = stub.calls.filter((call) => call.key === 'GET /api/dashboard/summary').length;

    await userEvent.click(screen.getByRole('button', { name: '7 days' }));

    await waitFor(() => {
      expect(stub?.calls.filter((call) => call.key === 'GET /api/dashboard/charts').length).toBeGreaterThan(1);
    });
    // The headline figures should not have been refetched, so they do not flash.
    expect(stub.calls.filter((call) => call.key === 'GET /api/dashboard/summary')).toHaveLength(summaryCallsBefore);
  });

  it('marks the selected period as pressed', async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard();

    const thirty = await screen.findByRole('button', { name: '30 days' });
    expect(thirty).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '7 days' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('lists recent invoices with what each left on credit', async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard();

    const row = (await screen.findByText('NT-000007')).closest('tr') as HTMLElement;
    expect(within(row).getByText('Bilal General Store')).toBeInTheDocument();
    expect(within(row).getByText(/13,000\.00 on credit/)).toBeInTheDocument();
  });

  it('lists products needing restocking with a text status, not colour alone', async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard();

    const outRow = (await screen.findByText('Dishwash Liquid 1L')).closest('tr') as HTMLElement;
    expect(within(outRow).getByText('Out of stock')).toBeInTheDocument();

    const lowRow = screen.getByText('Cooking Oil 5L').closest('tr') as HTMLElement;
    expect(within(lowRow).getByText('Low stock')).toBeInTheDocument();
    expect(within(lowRow).getByText(/min 12/)).toBeInTheDocument();
  });

  it('exposes the chart data as a table for anything that cannot read the SVG', async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard();

    // The sales figures must be reachable without seeing the chart.
    const salesTable = await screen.findByRole('table', { name: /daily revenue and profit for the last 30 days/i });
    expect(within(salesTable).getByText(/4,350\.00/)).toBeInTheDocument();
    expect(within(salesTable).getByText(/1,740\.00/)).toBeInTheDocument();

    const productsTable = screen.getByRole('table', { name: /best-selling products/i });
    expect(within(productsTable).getByText('Basmati Rice 5kg')).toBeInTheDocument();
    expect(within(productsTable).getByText(/51,250\.00/)).toBeInTheDocument();

    const expensesTable = screen.getByRole('table', { name: /expenses by category/i });
    expect(within(expensesTable).getByText('Rent')).toBeInTheDocument();
    expect(within(expensesTable).getByText(/300\.00/)).toBeInTheDocument();

    const stockTable = screen.getByRole('table', { name: /stock health/i });
    expect(within(stockTable).getByText('In stock')).toBeInTheDocument();
  });

  it('explains an empty top-products chart instead of drawing nothing', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/dashboard/charts': dataResponse({ ...charts(30), topProducts: [] }),
    });
    renderDashboard();

    expect(await screen.findByText('No sales in this period')).toBeInTheDocument();
  });

  it('explains an empty expenses-by-category chart instead of drawing nothing', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/dashboard/charts': dataResponse({ ...charts(30), profitSummary: { ...charts(30).profitSummary, byCategory: [] } }),
    });
    renderDashboard();

    expect(await screen.findByText('No expenses in this period')).toBeInTheDocument();
  });

  it('shows revenue, gross profit, expenses and net profit for the charted period, using the Expenses screen’s own wording', async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard();

    const netProfitTile = (await screen.findByText('Net profit')).closest('div') as HTMLElement;
    expect(within(netProfitTile).getByText(/1,240\.00/)).toBeInTheDocument();

    const expensesTile = screen.getByText('Expenses', { selector: 'p' }).closest('div') as HTMLElement;
    expect(within(expensesTile).getByText(/500\.00/)).toBeInTheDocument();
    expect(within(expensesTile).getByText('2 recorded')).toBeInTheDocument();
  });

  it('tints net profit as a loss when expenses outrun what was made', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/dashboard/charts': dataResponse({
        ...charts(30),
        profitSummary: { ...charts(30).profitSummary, expenses: '5000', netProfit: '-3260' },
      }),
    });
    renderDashboard();

    const netProfitTile = (await screen.findByText('Net profit')).closest('div') as HTMLElement;
    // The exact currency symbol is Intl's choice; the minus sign ahead of the
    // figure is the thing actually under test.
    expect(within(netProfitTile).getByText(/-\D*3,260\.00/)).toBeInTheDocument();
  });

  it('shows the stock health breakdown by status, with counts and a percentage, not colour alone', async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard();

    // Scoped by the chart's own <figure>, not the card's title — a card's
    // header and body are sibling elements, so climbing from the title with
    // `closest('div')` lands on the header row, not the body beside it.
    const caption = await screen.findByText(/stock health across 9 active products/i);
    const stockChart = caption.closest('figure') as HTMLElement;

    // Each label appears twice inside the figure: once in the visible legend,
    // once in the sr-only table fallback beside it.
    expect(within(stockChart).getAllByText('In stock').length).toBeGreaterThan(0);
    expect(within(stockChart).getAllByText('Low stock').length).toBeGreaterThan(0);
    expect(within(stockChart).getAllByText('Out of stock').length).toBeGreaterThan(0);
    // The centre of the donut names the total the ring represents.
    expect(within(stockChart).getByText('9')).toBeInTheDocument();
  });

  it('reports an all-stocked catalogue rather than showing a blank card', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/dashboard/summary': dataResponse({ ...summary, lowStockProducts: [] }),
    });
    renderDashboard();

    expect(await screen.findByText('Everything is stocked')).toBeInTheDocument();
  });

  it('handles a completely empty system without showing blanks', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/dashboard/summary': dataResponse({
        ...summary,
        sales: { todayTotal: '0', todayCount: 0, monthTotal: '0', monthCount: 0 },
        receivables: { total: '0', parties: 0 },
        payables: { total: '0', parties: 0 },
        counts: { customers: 0, products: 0, suppliers: 0 },
        stock: { inStock: 0, lowStock: 0, outOfStock: 0 },
        lowStockProducts: [],
        recentInvoices: [],
      }),
      'GET /api/dashboard/charts': dataResponse({ ...charts(30), topProducts: [] }),
    });
    renderDashboard();

    const todayTile = (await screen.findByText("Today's sales")).closest('div') as HTMLElement;
    expect(within(todayTile).getByText(/0\.00/)).toBeInTheDocument();
    // Singular wording when there is exactly nothing, not "0 invoices" oddities.
    expect(within(todayTile).getByText('0 invoices')).toBeInTheDocument();
    expect(screen.getByText('No invoices yet')).toBeInTheDocument();
  });

  it('links the headline figures to the screens behind them', async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard();

    // "Low stock" is both a count tile and a row badge, so the tile is picked
    // by the link that wraps it.
    const tileLink = (await screen.findAllByText('Low stock'))
      .map((element) => element.closest('a'))
      .find((link): link is HTMLAnchorElement => link !== null);

    await userEvent.click(tileLink as HTMLElement);
    expect(await screen.findByText('Stock screen')).toBeInTheDocument();
  });
});
