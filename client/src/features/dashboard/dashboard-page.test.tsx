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
  // Today's revenue is today's sales; the month's is the month's sales.
  profit: {
    today: { revenue: '4350', costOfGoodsSold: '2900', grossProfit: '1450', expenses: '650', expenseCount: 1, netProfit: '800' },
    month: {
      revenue: '128400',
      costOfGoodsSold: '96000',
      grossProfit: '32400',
      expenses: '9600',
      expenseCount: 12,
      netProfit: '22800',
    },
  },
  sales: { todayTotal: '4350', todayCount: 3, monthTotal: '128400', monthCount: 41 },
  // Paid + credit = today's sales; received is its own figure, larger here
  // because a collector brought in money against an older invoice.
  todayMoney: {
    paidOnInvoices: '1350',
    creditGiven: '3000',
    received: '9800',
    receiptCount: 4,
    supplierPaid: '2400',
    expensesPaid: '650',
  },
  // Smaller than `received` on purpose: the rest of the day’s takings went to
  // the bank and never reached the till.
  cash: {
    inHand: '15250',
    openingBalance: '12000',
    openingDate: '2026-09-01T00:00:00.000Z',
    todayIn: '4500',
    todayOut: '1250',
  },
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
  cashCollected: Array.from({ length: days }, (_, index) => ({
    date: `2026-08-${String(index + 1).padStart(2, '0')}`,
    amount: index === days - 1 ? '9800' : '0',
    receipts: index === days - 1 ? 4 : 0,
  })),
  topProducts: [
    { productId: 'p1', name: 'Basmati Rice 5kg', sku: 'RICE-BAS-5', quantity: '25', revenue: '51250' },
    { productId: 'p2', name: 'Wheat Flour 10kg', sku: 'FLOUR-10', quantity: '16', revenue: '20800' },
  ],
  topCustomers: [
    { customerId: 'c1', name: 'Bilal General Store', revenue: '31960', invoices: 7 },
    { customerId: 'c2', name: 'Ayesha Khan', revenue: '4190', invoices: 2 },
  ],
  // Two bookers: one who sells and collects, one who sells and does not — the
  // contrast the chart exists to make visible.
  orderBookers: [
    { userId: 'u2', name: 'Imran Yousaf', invoices: 9, sales: '48200', credit: '30000', recovered: '26500' },
    { userId: 'u3', name: 'Sajid Ali', invoices: 4, sales: '21400', credit: '19000', recovered: '0' },
  ],
  paymentMethods: [
    { method: 'Cash', total: '56574', count: 12 },
    { method: 'Bank', total: '20000', count: 2 },
  ],
  // Sums to the receivables figure in the band above — the chart takes that
  // number apart rather than deriving it a second way.
  receivablesAgeing: [
    { bucket: 'DAYS_0_30' as const, total: '44226', customers: 2 },
    { bucket: 'DAYS_31_60' as const, total: '0', customers: 0 },
    { bucket: 'DAYS_61_90' as const, total: '0', customers: 0 },
    { bucket: 'DAYS_90_PLUS' as const, total: '36350', customers: 1 },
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
      <Route path="/sales-invoices" element={<p>Invoices screen</p>} />
      <Route path="/ledger/:partyType/:partyId" element={<p>Ledger screen</p>} />
    </Routes>,
    { user: admin, route: '/' },
  );
}

/** A titled strip of figures: Today, This month, Balances and stock. */
const strip = (name: string) => screen.getByRole('region', { name });

/** One figure in a strip, by its label. The tile is the label's nearest div. */
const figure = (region: HTMLElement, label: string) =>
  within(region).getByText(label, { selector: 'p' }).closest('div') as HTMLElement;

describe('DashboardPage', () => {
  it("puts today's profit beside today's sales", async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard();

    const today = await screen.findByRole('region', { name: 'Today' });

    const sales = figure(today, 'Sales');
    expect(within(sales).getByText(/4,350\.00/)).toBeInTheDocument();
    // What went on the book is part of the day's sales, so it is said there.
    expect(within(sales).getByText(/3 invoices, .*3,000\.00 on credit/)).toBeInTheDocument();

    const gross = figure(today, 'Gross profit');
    expect(within(gross).getByText(/1,450\.00/)).toBeInTheDocument();
    expect(within(gross).getByText(/Net .*800\.00 after today's expenses/)).toBeInTheDocument();
  });

  it("shows the month's profit and loss in one strip, in the order a statement reads", async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard();

    const month = await screen.findByRole('region', { name: 'This month' });

    const sales = figure(month, 'Sales');
    expect(within(sales).getByText(/128,400\.00/)).toBeInTheDocument();
    expect(within(sales).getByText('41 invoices')).toBeInTheDocument();

    const gross = figure(month, 'Gross profit');
    expect(within(gross).getByText(/32,400\.00/)).toBeInTheDocument();
    expect(within(gross).getByText(/Goods cost .*96,000\.00/)).toBeInTheDocument();

    const expenses = figure(month, 'Expenses');
    expect(within(expenses).getByText(/9,600\.00/)).toBeInTheDocument();
    expect(within(expenses).getByText('12 recorded')).toBeInTheDocument();

    expect(within(figure(month, 'Net profit')).getByText(/22,800\.00/)).toBeInTheDocument();
  });

  it('shows what is owed both ways', async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard();

    const balances = await screen.findByRole('region', { name: 'Balances and stock' });

    const owed = figure(balances, 'Customers owe');
    expect(within(owed).getByText(/80,576\.00/)).toBeInTheDocument();
    expect(within(owed).getByText('3 customers')).toBeInTheDocument();

    expect(within(figure(balances, 'Owed to suppliers')).getByText(/123,500\.00/)).toBeInTheDocument();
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
    expect(within(received).getByText('4 receipts, including recoveries')).toBeInTheDocument();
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
  });
  it('names the date and timezone the figures belong to', async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard();

    // Without this the operator cannot tell which day "today" means.
    expect(await screen.findByText(/Asia\/Karachi/)).toBeInTheDocument();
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

  it('marks a loss in red, with its minus sign', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/dashboard/summary': dataResponse({
        ...summary,
        profit: {
          today: { ...summary.profit.today, grossProfit: '-150', netProfit: '-800' },
          month: { ...summary.profit.month, expenses: '35660', netProfit: '-3260' },
        },
      }),
    });
    renderDashboard();

    // The exact currency symbol is Intl's choice; the minus sign ahead of the
    // figure, and the red, are the things actually under test.
    const today = await screen.findByRole('region', { name: 'Today' });
    expect(within(figure(today, 'Gross profit')).getByText(/-\D*150\.00/)).toHaveClass('text-danger');

    const net = within(figure(strip('This month'), 'Net profit')).getByText(/-\D*3,260\.00/);
    expect(net).toHaveClass('text-danger');
  });

  it('leaves a profit in ordinary ink: colour on a figure means a problem', async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard();

    const month = await screen.findByRole('region', { name: 'This month' });
    expect(within(figure(month, 'Net profit')).getByText(/22,800\.00/)).toHaveClass('text-ink');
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
    const nothing = { revenue: '0', costOfGoodsSold: '0', grossProfit: '0', expenses: '0', expenseCount: 0, netProfit: '0' };
    stub = stubFetch({
      ...BASE,
      'GET /api/dashboard/summary': dataResponse({
        ...summary,
        profit: { today: nothing, month: nothing },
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

    const today = await screen.findByRole('region', { name: 'Today' });
    const sales = figure(today, 'Sales');
    expect(within(sales).getByText(/0\.00/)).toBeInTheDocument();
    // No credit line when nothing went on credit.
    expect(within(sales).getByText('0 invoices')).toBeInTheDocument();
    expect(within(figure(today, 'Gross profit')).getByText(/^\D*0\.00$/)).toHaveClass('text-ink');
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

  it('opens each profit and sales figure on its own report, for the same days', async () => {
    // A figure is only trustworthy if it can be traced. Following one lands on
    // the statement that produced it, not on a default range that disagrees.
    stub = stubFetch({ ...BASE });
    renderDashboard();

    const today = await screen.findByRole('region', { name: 'Today' });
    expect(within(today).getByRole('link', { name: /^Gross profit/ })).toHaveAttribute(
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

  it('puts the period control above the charts it scopes, not inside one of them', async () => {
    // It drives every chart on the page, so sitting in the first chart's header
    // claimed it belonged to that card alone.
    stub = stubFetch({ ...BASE });
    renderDashboard();

    const group = await screen.findByRole('group', { name: /chart period/i });
    // Not inside any card at all — Card marks itself, so this asks the real
    // question rather than matching on a class name.
    expect(screen.getAllByRole('heading', { name: 'Revenue & profit' })[0]!.closest('[data-slot="card"]')).not.toBeNull();
    expect(group.closest('[data-slot="card"]')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Trends' })).toBeInTheDocument();
  });

  it('exposes every new chart as a table, so no value is reachable only by hovering', async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard();

    // Money received, day by day.
    const received = await screen.findByRole('table', { name: /money received, last 30 days/i });
    expect(within(received).getByText(/9,800\.00/)).toBeInTheDocument();

    // Outstanding by age — every band present, including the empty ones, so the
    // scale does not silently change shape.
    const ageing = screen.getByRole('table', { name: /outstanding by time since last payment/i });
    expect(within(ageing).getByRole('rowheader', { name: '0–30 days' })).toBeInTheDocument();
    expect(within(ageing).getByRole('rowheader', { name: '31–60 days' })).toBeInTheDocument();
    expect(within(ageing).getByRole('rowheader', { name: '61–90 days' })).toBeInTheDocument();
    expect(within(ageing).getByRole('rowheader', { name: /90\+ days/ })).toBeInTheDocument();

    expect(screen.getByRole('table', { name: /top customers, last 30 days/i })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: /receipts by payment method/i })).toBeInTheDocument();
  });

  it('reports the ageing bands as a decomposition of the receivable figure', async () => {
    // The bands are the "Customers owe" figure taken apart. If they stopped
    // adding up to it, one of the two would be deriving the number its own way.
    stub = stubFetch({ ...BASE });
    renderDashboard();

    await screen.findByRole('table', { name: /outstanding by time since last payment/i });
    expect(44226 + 0 + 0 + 36350).toBe(80576);

    const tile = figure(strip('Balances and stock'), 'Customers owe');
    expect(within(tile).getByText(/80,576\.00/)).toBeInTheDocument();
  });

  it('explains an empty ageing chart rather than drawing four bars of nothing', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/dashboard/charts': dataResponse({
        ...charts(30),
        receivablesAgeing: [
          { bucket: 'DAYS_0_30', total: '0', customers: 0 },
          { bucket: 'DAYS_31_60', total: '0', customers: 0 },
          { bucket: 'DAYS_61_90', total: '0', customers: 0 },
          { bucket: 'DAYS_90_PLUS', total: '0', customers: 0 },
        ],
      }),
    });
    renderDashboard();

    expect(await screen.findByText('Nothing outstanding')).toBeInTheDocument();
  });

  it('ranks order bookers by sales and shows what each brought back', async () => {
    // A long bar with nothing collected is the case this card exists to make
    // visible, so the recovery figure rides beside the bar rather than being
    // reachable only by hovering it.
    stub = stubFetch({ ...BASE });
    renderDashboard();

    const table = await screen.findByRole('table', { name: /order booker performance, last 30 days/i });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(within(rows[0]!).getByRole('rowheader').textContent).toBe('Imran Yousaf');

    // Sold well, collected nothing — stated in words, not left to the eye.
    // The figures sit in their own spans, so the row is what carries the claim.
    const row = screen.getByText(/Sajid Ali · 4 invoices/).closest('li')!;
    expect(row.textContent).toContain('21,400.00');
    expect(row.textContent).toMatch(/sold/);
    expect(row.textContent).toMatch(/0.00 collected/);
  });

  it('links through to the full report, landing on it rather than on the default', async () => {
    stub = stubFetch({ ...BASE });
    renderDashboard();

    const link = await screen.findByRole('link', { name: /full report/i });
    expect(link).toHaveAttribute('href', '/reports?report=order-booker-performance');
  });

  it('says so when every sale was a counter sale, rather than drawing an empty ranking', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/dashboard/charts': dataResponse({ ...charts(30), orderBookers: [] }),
    });
    renderDashboard();

    expect(await screen.findByText('No sales credited to a booker')).toBeInTheDocument();
  });
});
