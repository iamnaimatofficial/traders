import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { renderWithProviders } from '@/test/render';
import { administrator } from '@/test/session';
import { dataResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, RouteMap } from '@/test/api-mock';
import { DashboardPage } from './dashboard-page';
import { stockInsightFixture, summaryFixture } from './dashboard.fixtures';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner Khan', email: 'owner@naimat.test' });
const stock = stockInsightFixture(30);

function renderStock(routes: RouteMap = {}) {
  stub = stubFetch({
    'GET /api/auth/me': dataResponse(admin),
    'GET /api/dashboard/summary': dataResponse(summaryFixture),
    'GET /api/dashboard/stock': dataResponse(stock),
    ...routes,
  });
  return renderWithProviders(
    <Routes>
      <Route path="/" element={<DashboardPage />} />
    </Routes>,
    { user: admin, route: '/?tab=stock' },
  );
}

/** A panel card, by its title, once its figures have arrived. */
async function panel(title: string) {
  const heading = await screen.findByRole('heading', { name: title });
  const card = heading.closest('[data-slot="card"]') as HTMLElement;
  await waitFor(() => expect(card).toHaveAttribute('aria-busy', 'false'));
  return card;
}

/** One figure in the strip, by its label. The tile is the label's nearest div. */
const figure = (region: HTMLElement, label: string) =>
  within(region).getByText(label, { selector: 'p' }).closest('div') as HTMLElement;

describe('Stock tab', () => {
  it('shows what the stock is worth and how much of it is well stocked', async () => {
    renderStock();

    const figures = await screen.findByRole('region', { name: 'Stock now' });
    expect(figure(figures, 'Stock value at cost')).toHaveTextContent(/1,842,500\.00/);
    expect(figure(figures, 'Well stocked')).toHaveTextContent('124');
    expect(figure(figures, 'Well stocked')).toHaveTextContent('of 132 active products');
    expect(figure(figures, 'Low stock')).toHaveTextContent('6');
    expect(figure(figures, 'Out of stock')).toHaveTextContent('2');
  });

  it('days-left tags by colour band', async () => {
    renderStock();
    const card = await panel('Days of stock left');

    // Soonest to run out first, whatever order they sold in.
    const rows = within(card).getAllByRole('listitem');
    const tag = (row: HTMLElement) => row.querySelector('.rounded-full.text-xs') as HTMLElement;
    const read = rows.map((row) => [row.querySelector('.font-semibold')?.textContent, tag(row).textContent]);
    expect(read).toEqual([
      ['Tapal Danedar 950 g', '4 days left'],
      ['Basmati rice 5 kg', '9 days left'],
      ['Surf Excel 1 kg', '12 days left'],
      ['Dalda cooking oil 3 L', '20 days left'],
      ['Nestle milk pack 1 L', '30+ days left'],
      ['Lux soap', '30+ days left'],
    ]);

    // Rose under a week, amber under two, emerald after that.
    expect(tag(rows[0]!)).toHaveClass('text-danger');
    expect(tag(rows[1]!)).toHaveClass('text-warning');
    expect(tag(rows[2]!)).toHaveClass('text-warning');
    expect(tag(rows[3]!)).toHaveClass('text-success');
    expect(tag(rows[4]!)).toHaveClass('text-success');

    // The pace in words a person uses.
    expect(rows[0]).toHaveTextContent('58 pack left, sells about 14 a day');
    expect(rows[5]).toHaveTextContent('30 bar left, sells about 2 a week');
  });

  it('slow movers show never sold', async () => {
    renderStock();
    const card = await panel('Slow-moving stock');

    expect(card).toHaveTextContent(/86,400\.00 tied up at cost/);
    expect(card).toHaveTextContent('6 products');

    const olpers = within(card).getByText('Olpers cream 200 ml').closest('[data-slot="row"]') as HTMLElement;
    // 20 June to 2 September, on the shop's calendar.
    expect(olpers).toHaveTextContent('64 pack, last sold 74 days ago');
    expect(olpers).toHaveTextContent(/21,800\.00/);

    const shan = within(card).getByText('Shan biryani masala').closest('[data-slot="row"]') as HTMLElement;
    expect(shan).toHaveTextContent('55 pack, never sold');

    expect(card).toHaveTextContent('4 more sit on the shelf');
  });

  it('lists what is running low, emptiest first, with a written status', async () => {
    renderStock();
    const card = await screen.findByRole('heading', { name: 'Running low' });
    const list = card.closest('[data-slot="card"]') as HTMLElement;

    const out = (await within(list).findByText('Dishwash Liquid 1L')).closest('[data-slot="row"]') as HTMLElement;
    expect(out).toHaveTextContent('Out of stock');
    const low = within(list).getByText('Cooking Oil 5L').closest('[data-slot="row"]') as HTMLElement;
    expect(low).toHaveTextContent('Low stock');
    expect(low).toHaveTextContent('4 can left, minimum 12');
  });

  it('says so when nothing has sold and nothing is sitting', async () => {
    renderStock({
      'GET /api/dashboard/stock': dataResponse({
        ...stock,
        daysLeft: [],
        slowMoving: { totalValue: '0', count: 0, items: [] },
      }),
    });

    expect(await screen.findByText('No sales in this period')).toBeInTheDocument();
    expect(screen.getByText('Nothing is sitting on the shelf')).toBeInTheDocument();
  });
});
