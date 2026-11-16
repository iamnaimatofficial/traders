import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { renderWithProviders } from '@/test/render';
import { administrator } from '@/test/session';
import { dataResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, RouteMap } from '@/test/api-mock';
import { DashboardPage } from './dashboard-page';
import { chartsFixture, salesInsightFixture, summaryFixture } from './dashboard.fixtures';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner Khan', email: 'owner@naimat.test' });

const BASE: RouteMap = {
  'GET /api/auth/me': dataResponse(admin),
  'GET /api/dashboard/summary': dataResponse(summaryFixture),
  'GET /api/dashboard/charts': dataResponse(chartsFixture(30)),
  'GET /api/dashboard/sales': dataResponse(salesInsightFixture(30)),
};

function renderSales(routes: RouteMap = {}) {
  stub = stubFetch({ ...BASE, ...routes });
  return renderWithProviders(
    <Routes>
      <Route path="/" element={<DashboardPage />} />
    </Routes>,
    { user: admin, route: '/?tab=sales' },
  );
}

/** One figure in the strip, by its label. The tile is the label's nearest div. */
const figure = (region: HTMLElement, label: string) =>
  within(region).getByText(label, { selector: 'p' }).closest('div') as HTMLElement;

/** A panel card, by its title, once its figures have arrived. */
async function panel(title: string) {
  const heading = await screen.findByRole('heading', { name: title });
  const card = heading.closest('[data-slot="card"]') as HTMLElement;
  await waitFor(() => expect(card).toHaveAttribute('aria-busy', 'false'));
  return card;
}

describe('Sales tab', () => {
  it('figures, the twelve months and categories render', async () => {
    renderSales();

    const figures = await screen.findByRole('region', { name: 'Last 30 days' });
    expect(within(figure(figures, 'Sales')).getByText(/1,225,400\.00/)).toBeInTheDocument();
    expect(within(figure(figures, 'Sales')).getByText('Across 552 invoices')).toBeInTheDocument();
    expect(within(figure(figures, 'Invoices')).getByText('552')).toBeInTheDocument();
    expect(within(figure(figures, 'Invoices')).getByText('18.4 a day on average')).toBeInTheDocument();

    const average = figure(figures, 'Average invoice');
    expect(within(average).getByText(/2,220\.00/)).toBeInTheDocument();
    expect(within(average).getByText('4.5%')).toBeInTheDocument();
    expect(within(average).getByText('vs the 30 days before')).toBeInTheDocument();

    const credit = figure(figures, 'Went on credit');
    expect(within(credit).getByText('38%')).toBeInTheDocument();
    expect(within(credit).getByText(/465,650\.00 of sales left on credit/)).toBeInTheDocument();

    // Twelve months, oldest first, every one reachable as a row.
    const months = await screen.findByRole('table', { name: 'Sales and gross profit by month, last twelve months' });
    const rows = within(months).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(12);
    expect(within(rows[0]!).getByRole('rowheader')).toHaveTextContent('October 2025');
    expect(within(months).getByRole('rowheader', { name: 'August 2026' }).closest('tr')).toHaveTextContent(
      /1,480,000\.00/,
    );
    const monthsCard = await panel('Sales and profit, last 12 months');
    expect(within(monthsCard).getByText('September 2026 so far')).toBeInTheDocument();
    expect(within(monthsCard).getByText(/^August 2026, .*1,480,000\.00$/)).toBeInTheDocument();

    // Categories, biggest first, each with what it left; a loss reads in red.
    const categories = within(await panel('Sales by category')).getAllByRole('listitem');
    expect(categories.map((item) => item.querySelector('.font-semibold')?.textContent)).toEqual([
      'Rice and grains',
      'Cooking oil',
      'Tea',
    ]);
    expect(categories[0]).toHaveTextContent('15% margin');
    expect(within(categories[2]!).getByText('-2% margin')).toHaveClass('text-danger');
  });

  it('the heat map labels the busiest hour', async () => {
    renderSales();

    const map = await screen.findByRole('table', { name: 'Sales by weekday and hour, last 30 days' });
    // The hours run 8 am to 7 pm, the shop's day, even with no sale at either end.
    const hours = within(map).getAllByRole('columnheader');
    expect(hours).toHaveLength(12);
    expect(hours[0]).toHaveAccessibleName('8 am');
    expect(hours.at(-1)).toHaveAccessibleName('7 pm');

    // Every cell names its day, hour and takings for a screen reader.
    expect(within(map).getByRole('cell', { name: 'Saturday 6 pm, Rs 96,500.00, 31 invoices' })).toBeInTheDocument();
    expect(within(map).getByRole('cell', { name: 'Sunday 8 am, no sales' })).toBeInTheDocument();

    expect(screen.getByText(/^Busiest:/)).toHaveTextContent('Busiest: Saturday 6 pm, Rs 96,500.00 across 31 invoices');
  });

  it('exposes the daily figures and the best sellers without the chart', async () => {
    renderSales();

    const daily = await screen.findByRole('table', { name: 'Daily revenue and profit for the last 30 days' });
    expect(within(daily).getByText(/79,915\.00/)).toBeInTheDocument();
    expect(within(daily).getByText(/19,815\.00/)).toBeInTheDocument();

    // Top products is a plain list, readable as it stands.
    const products = await panel('Top products');
    expect(within(products).getByText('Basmati Rice 5kg').closest('li')).toHaveTextContent(/51,250\.00/);
  });

  it('empty period', async () => {
    const charts = chartsFixture(30);
    const sales = salesInsightFixture(30);
    renderSales({
      'GET /api/dashboard/charts': dataResponse({
        ...charts,
        salesOverview: charts.salesOverview.map((day) => ({ ...day, total: '0', cost: '0', profit: '0', invoices: 0 })),
        topProducts: [],
      }),
      'GET /api/dashboard/sales': dataResponse({
        ...sales,
        kpis: {
          sales: '0',
          invoices: 0,
          averageInvoice: null,
          averageChange: null,
          creditAmount: '0',
          creditShare: null,
        },
        months: sales.months.map((month) => ({ ...month, sales: '0', grossProfit: '0' })),
        categories: [],
        hours: { from: 8, to: 19, cells: [] },
      }),
    });

    const figures = await screen.findByRole('region', { name: 'Last 30 days' });
    expect(within(figure(figures, 'Sales')).getByText('Nothing sold yet')).toBeInTheDocument();
    expect(within(figure(figures, 'Average invoice')).getByText('No sales to average')).toBeInTheDocument();
    // An average of nothing is not "new", so no change is offered for it.
    expect(within(figure(figures, 'Average invoice')).queryByText('New')).toBeNull();

    expect(await screen.findByText('No sales in the last 12 months')).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText('No sales in this period').length).toBeGreaterThanOrEqual(5));
  });
});
