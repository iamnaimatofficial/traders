import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { renderWithProviders } from '@/test/render';
import { administrator } from '@/test/session';
import { dataResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub } from '@/test/api-mock';
import { formatDateKey } from '@/lib/format';
import type { DashboardCharts } from './dashboard.api';
import { DashboardPage } from './dashboard-page';
import { chartsFixture, summaryFixture } from './dashboard.fixtures';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner Khan', email: 'owner@naimat.test' });

/** Overview, with the summary as it is and the charts as the test needs them. */
async function renderOverview(charts: Partial<DashboardCharts> = {}, summary = summaryFixture) {
  stub = stubFetch({
    'GET /api/auth/me': dataResponse(admin),
    'GET /api/dashboard/summary': dataResponse(summary),
    'GET /api/dashboard/charts': dataResponse({ ...chartsFixture(30), ...charts }),
  });
  renderWithProviders(
    <Routes>
      <Route path="/" element={<DashboardPage />} />
    </Routes>,
    { user: admin, route: '/' },
  );
  await screen.findByRole('region', { name: 'Today' });
}

/** A panel card, by its title, once a period panel's figures have arrived. */
async function panel(title: string) {
  const heading = await screen.findByRole('heading', { name: title });
  const card = heading.closest('[data-slot="card"]') as HTMLElement;
  if (card.hasAttribute('aria-busy')) await waitFor(() => expect(card).toHaveAttribute('aria-busy', 'false'));
  return card;
}

/** The value beside a label in a panel's figures. */
const valueOf = (container: HTMLElement, label: string) =>
  within(container).getByText(label, { selector: 'dt' }).nextElementSibling as HTMLElement;

describe('Overview: money received', () => {
  it('money received shows the total, the average and the change', async () => {
    await renderOverview();
    const card = await panel('Money received');

    expect(await within(card).findByText('Received', { selector: 'dt' })).toBeInTheDocument();
    expect(valueOf(card, 'Received')).toHaveTextContent(/9,800\.00/);
    // 9,800 over 30 days.
    expect(valueOf(card, 'A day on average')).toHaveTextContent(/326\.67/);
    expect(valueOf(card, 'Receipts')).toHaveTextContent('4');
    expect(valueOf(card, 'Against the 30 days before')).toHaveTextContent('Up 6.2%');

    // Dates are written as the app writes them, whatever the locale data says.
    const bestDay = `Best day: ${formatDateKey('2026-08-30')}, `;
    expect(within(card).getByText((text) => text.startsWith(bestDay) && text.includes('9,800.00'))).toBeInTheDocument();
  });

  it('shows how the money arrived, by payment method', async () => {
    await renderOverview();
    const card = await panel('Money received');

    const cash = (await within(card).findByText(/^Cash 80%/)).closest('li') as HTMLElement;
    expect(cash).toHaveTextContent(/7,800\.00/);
    expect(within(card).getByText(/^Bank 20%/)).toBeInTheDocument();
  });

  it('exposes every day as a table, so no figure is reachable only by hovering', async () => {
    await renderOverview();

    const table = await screen.findByRole('table', { name: 'Money received each day for the last 30 days' });
    const lastDay = within(table).getByRole('rowheader', { name: formatDateKey('2026-08-30') }).closest('tr') as HTMLElement;
    expect(lastDay).toHaveTextContent(/9,800\.00/);
    expect(lastDay).toHaveTextContent('4');
  });
});

describe('Overview: order booker performance', () => {
  // Best seller first, as the server sends them. The two exact band edges are
  // here on purpose: 85% is emerald and 65% amber, not the band below.
  const bookers: DashboardCharts['orderBookers'] = [
    { userId: 'u2', name: 'Imran Yousaf', invoices: 9, sales: '48200', credit: '30000', recovered: '26500' },
    { userId: 'u3', name: 'Nadia Batool', invoices: 7, sales: '30000', credit: '20000', recovered: '17000' },
    { userId: 'u4', name: 'Faisal Rehman', invoices: 6, sales: '25000', credit: '20000', recovered: '13000' },
    { userId: 'u5', name: 'Sajid Ali', invoices: 4, sales: '21400', credit: '19000', recovered: '0' },
    { userId: 'u6', name: 'Kamran Butt', invoices: 3, sales: '9000', credit: '5000', recovered: '6200' },
    { userId: 'u7', name: 'Zeeshan Haider', invoices: 2, sales: '4000', credit: '0', recovered: '0' },
    { userId: 'u8', name: 'Bilal Aslam', invoices: 1, sales: '1200', credit: '0', recovered: '1500' },
  ];

  const bookerRow = async (name: string) => {
    const board = await panel('Order booker performance');
    return (await within(board).findByText(name)).closest('li') as HTMLElement;
  };

  it('ranks the bookers best seller first, with what each sold', async () => {
    await renderOverview({ orderBookers: bookers });
    const board = await panel('Order booker performance');

    const rows = within(within(board).getByRole('list', { name: 'Order bookers, best seller first' })).getAllByRole(
      'listitem',
    );
    expect(rows).toHaveLength(7);
    expect(rows[0]).toHaveTextContent('Rank 1');
    expect(rows[0]).toHaveTextContent('Imran Yousaf');
    expect(rows[0]).toHaveTextContent(/48,200\.00/);
    expect(rows[0]).toHaveTextContent('9 invoices');
  });

  it('tags recovery of 85% or more in emerald', async () => {
    await renderOverview({ orderBookers: bookers });

    expect(within(await bookerRow('Imran Yousaf')).getByText('88% recovered')).toHaveClass('text-success');
    expect(within(await bookerRow('Nadia Batool')).getByText('85% recovered')).toHaveClass('text-success');
  });

  it('tags recovery of 65% or more in amber', async () => {
    await renderOverview({ orderBookers: bookers });

    expect(within(await bookerRow('Faisal Rehman')).getByText('65% recovered')).toHaveClass('text-warning');
  });

  it('tags recovery below 65% in rose, and says what was left on credit', async () => {
    await renderOverview({ orderBookers: bookers });
    const row = await bookerRow('Sajid Ali');

    expect(within(row).getByText('0% recovered')).toHaveClass('text-danger');
    expect(row).toHaveTextContent(/Recovered .*0\.00 of the .*19,000\.00 put on credit/);
  });

  it('says older credit came back too when recovery passes 100%', async () => {
    await renderOverview({ orderBookers: bookers });

    expect(within(await bookerRow('Kamran Butt')).getByText('124%, older credit too')).toHaveClass('text-success');
  });

  it('gives no recovery tag to a booker who put nothing on credit', async () => {
    await renderOverview({ orderBookers: bookers });

    const none = await bookerRow('Zeeshan Haider');
    expect(none).toHaveTextContent('Nothing put on credit');
    expect(within(none).queryByText(/recovered|older credit/)).toBeNull();

    const older = await bookerRow('Bilal Aslam');
    expect(older).toHaveTextContent(/Nothing put on credit; recovered .*1,500\.00 of older credit/);
    expect(within(older).queryByText(/%/)).toBeNull();
  });

  it('links through to the full report', async () => {
    await renderOverview();
    const board = await panel('Order booker performance');

    expect(within(board).getByRole('link', { name: 'Full report' })).toHaveAttribute(
      'href',
      '/reports?report=order-booker-performance',
    );
  });

  it('says so when every sale was a counter sale, rather than drawing an empty ranking', async () => {
    await renderOverview({ orderBookers: [] });

    expect(await screen.findByText('No sales credited to a booker')).toBeInTheDocument();
  });
});

describe('Overview: top customers, expenses and stock health', () => {
  it("gives each top customer's share of all sales, and opens their ledger", async () => {
    await renderOverview();
    const card = await panel('Top customers');

    // 31,960 of 79,915 in sales.
    const bilal = (await within(card).findByRole('link', { name: 'Bilal General Store' })).closest('li') as HTMLElement;
    expect(bilal).toHaveTextContent('40% of sales');
    expect(bilal).toHaveTextContent('7 invoices');
    expect(within(card).getByRole('link', { name: 'Bilal General Store' })).toHaveAttribute('href', '/ledger/customer/c1');
  });

  it('expenses past five are grouped as Other', async () => {
    const categories = [
      ['Salaries', '38000'],
      ['Shop rent', '25000'],
      ['Electricity', '9800'],
      ['Phone and internet', '3200'],
      ['Refreshments', '2600'],
      ['Stationery', '1150.50'],
      ['Cleaning', '749.50'],
    ].map(([categoryName, amount], index) => ({
      categoryId: `e${index}`,
      categoryName: categoryName!,
      amount: amount!,
      count: 2,
    }));
    const base = chartsFixture(30).profitSummary;
    await renderOverview({ profitSummary: { ...base, expenses: '80500', expenseCount: 14, byCategory: categories } });

    const card = await panel('Expenses by category');
    // The legend is drawn for the eye (the table below speaks for it), so it is
    // hidden from the accessibility tree and found with `hidden`.
    const legend = within(card).getAllByRole('listitem', { hidden: true });
    expect(legend.map((item) => item.textContent?.split(/Rs|₨/)[0]?.trim())).toEqual([
      'Salaries',
      'Shop rent',
      'Electricity',
      'Phone and internet',
      'Refreshments',
      'Other',
    ]);
    // 1,150.50 and 749.50 together, to the paisa.
    expect(legend[5]).toHaveTextContent(/1,900\.00/);
    expect(within(card).queryByText('Stationery')).toBeNull();

    const table = within(card).getByRole('table', { name: 'Expenses by category, last 30 days' });
    expect(within(table).getByRole('rowheader', { name: 'Other, 2 categories' })).toBeInTheDocument();
    // The total sits in the middle of the ring.
    expect(within(card).getByText(/81k/)).toBeInTheDocument();
  });

  it('stock health puts out of stock first, then the lowest against its minimum', async () => {
    // As the server sends them: by stock left, lowest first.
    const lowStockProducts = [
      { productId: 'p1', name: 'Dishwash Liquid 1L', sku: 'D', unit: 'btl', currentStock: '0', threshold: '10', status: 'OUT_OF_STOCK' as const },
      { productId: 'p2', name: 'Surf 500g', sku: 'S', unit: 'pack', currentStock: '2', threshold: '3', status: 'LOW_STOCK' as const },
      { productId: 'p3', name: 'Basmati Rice 5kg', sku: 'R', unit: 'bag', currentStock: '4', threshold: '100', status: 'LOW_STOCK' as const },
      { productId: 'p4', name: 'Tea 950g', sku: 'T', unit: 'pack', currentStock: '5', threshold: '6', status: 'LOW_STOCK' as const },
    ];
    await renderOverview({}, { ...summaryFixture, stock: { inStock: 20, lowStock: 3, outOfStock: 1 }, lowStockProducts });

    const card = await panel('Stock health');
    const names = Array.from(card.querySelectorAll('[data-slot="row"] a')).map((link) => link.textContent);
    // 4 of 100 is more urgent than 2 of 3; only the three most urgent are named.
    expect(names).toEqual(['Dishwash Liquid 1L', 'Basmati Rice 5kg', 'Surf 500g']);
  });

  it('an empty period says so in every period panel', async () => {
    const charts = chartsFixture(30);
    await renderOverview({
      cashCollected: charts.cashCollected.map((day) => ({ ...day, amount: '0', receipts: 0 })),
      paymentMethods: [],
      receivedTotal: '0',
      receiptCount: 0,
      receivedChange: null,
      topCustomers: [],
      orderBookers: [],
      profitSummary: { ...charts.profitSummary, expenses: '0', expenseCount: 0, byCategory: [] },
    });

    expect(await screen.findByText('Nothing received in this period')).toBeInTheDocument();
    expect(screen.getByText('No sales in this period')).toBeInTheDocument();
    expect(screen.getByText('No sales credited to a booker')).toBeInTheDocument();
    expect(screen.getByText('No expenses in this period')).toBeInTheDocument();
    // Stock health is a position, not a period: it still shows.
    expect(screen.getByText('of 9 active products are well stocked')).toBeInTheDocument();
  });
});
