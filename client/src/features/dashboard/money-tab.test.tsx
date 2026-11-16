import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { renderWithProviders } from '@/test/render';
import { administrator } from '@/test/session';
import { dataResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, RouteMap } from '@/test/api-mock';
import { formatDate } from '@/lib/format';
import { DashboardPage } from './dashboard-page';
import { chartsFixture, moneyInsightFixture, summaryFixture } from './dashboard.fixtures';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner Khan', email: 'owner@naimat.test' });
const money = moneyInsightFixture(30);

const BASE: RouteMap = {
  'GET /api/auth/me': dataResponse(admin),
  'GET /api/dashboard/summary': dataResponse(summaryFixture),
  'GET /api/dashboard/charts': dataResponse(chartsFixture(30)),
  'GET /api/dashboard/money': dataResponse(money),
};

function renderMoney(routes: RouteMap = {}) {
  stub = stubFetch({ ...BASE, ...routes });
  return renderWithProviders(
    <Routes>
      <Route path="/" element={<DashboardPage />} />
    </Routes>,
    { user: admin, route: '/?tab=money' },
  );
}

/** A panel card, by its title, once its figures have arrived. */
async function panel(title: string) {
  const heading = await screen.findByRole('heading', { name: title });
  const card = heading.closest('[data-slot="card"]') as HTMLElement;
  await waitFor(() => expect(card).toHaveAttribute('aria-busy', 'false'));
  return card;
}

/** One figure of the money position, by its label. */
const cell = (position: HTMLElement, label: string) =>
  within(position).getByText(label, { selector: 'dt' }).closest('div') as HTMLElement;

describe('Money tab', () => {
  it('position arithmetic shows net owed', async () => {
    renderMoney();
    const position = await panel('Money position');

    expect(cell(position, 'Cash in hand')).toHaveTextContent(/15,250\.00/);
    expect(cell(position, 'Cash in hand')).toHaveTextContent(`Counted from ${formatDate(money.position.openingDate)}`);
    expect(cell(position, 'Customers owe you')).toHaveTextContent(/80,576\.00/);
    expect(cell(position, 'Customers owe you')).toHaveTextContent('3 customers');
    expect(cell(position, 'You owe suppliers')).toHaveTextContent(/123,500\.00/);

    // 80,576 owed to the shop, less 123,500 it owes: a net debt, said and shown in red.
    const net = cell(position, 'Net owed to you');
    expect(net).toHaveTextContent(/-\D*42,924\.00/);
    expect(net).toHaveTextContent('You owe more than customers owe you');
    expect(within(net).getByText(/-\D*42,924\.00/).closest('dd')).toHaveClass('text-danger');

    // The signs that make it a sum are drawn on the seams.
    expect(within(position).getByText('−')).toBeInTheDocument();
    expect(within(position).getByText('=')).toBeInTheDocument();
  });

  it('says when customers owe more than the shop owes', async () => {
    renderMoney({
      'GET /api/dashboard/money': dataResponse({
        ...money,
        position: { ...money.position, receivables: '380576', payables: '123500', netOwed: '257076' },
      }),
    });
    const net = cell(await panel('Money position'), 'Net owed to you');

    expect(net).toHaveTextContent(/257,076\.00/);
    expect(net).toHaveTextContent('Customers owe you more than you owe');
    expect(within(net).getByText(/257,076\.00/).closest('dd')).toHaveClass('text-success');
  });

  it('a bank row per account and no balance', async () => {
    renderMoney();
    const position = await panel('Money position');

    const banks = within(within(position).getByRole('list', { name: 'Bank accounts' })).getAllByRole('listitem');
    expect(banks).toHaveLength(2);
    expect(banks[0]).toHaveTextContent('HBL · 1234560202');
    expect(banks[0]).toHaveTextContent(/in Rs 182,100\.00/);
    expect(banks[0]).toHaveTextContent(/out Rs 95,000\.00/);
    // Money through each account, never what is in it.
    for (const bank of banks) expect(bank).not.toHaveTextContent(/balance/i);
    expect(
      within(position).getByText('The app sees only what passes through it, so it shows no bank balance.'),
    ).toBeInTheDocument();
  });

  it('shows money in against money out for each week, with the totals', async () => {
    renderMoney();
    const flow = await panel('Money in and out');

    expect(within(flow).getByText('Money in', { selector: 'dt' }).nextElementSibling).toHaveTextContent(/1,068,500\.00/);
    expect(within(flow).getByText('Money out', { selector: 'dt' }).nextElementSibling).toHaveTextContent(/744,000\.00/);
    expect(within(flow).getByText('Left over', { selector: 'dt' }).nextElementSibling).toHaveTextContent(/324,500\.00/);

    const table = within(flow).getByRole('table', { name: 'Money in and out by week, last 30 days' });
    // Weeks with nothing in them are rows too, so a quiet week shows as one.
    expect(within(table).getAllByRole('row').slice(1)).toHaveLength(5);
  });

  it('empty flow', async () => {
    renderMoney({
      'GET /api/dashboard/money': dataResponse({
        ...money,
        banks: [],
        flow: money.flow.map((week) => ({ ...week, moneyIn: '0', moneyOut: '0' })),
        totals: { moneyIn: '0', moneyOut: '0', leftOver: '0' },
      }),
    });

    expect(await screen.findByText('No money in or out in this period')).toBeInTheDocument();
    expect(screen.getByText('No money went in or out of a bank account.')).toBeInTheDocument();
  });

  it('reports the ageing bands as a decomposition of what customers owe', async () => {
    // The bands are "Customers owe you" taken apart. If they stopped adding up
    // to it, one of the two would be deriving the number its own way.
    renderMoney();

    const ageing = await screen.findByRole('table', { name: /outstanding by time since last payment/i });
    expect(within(ageing).getByRole('rowheader', { name: '0–30 days' })).toBeInTheDocument();
    expect(within(ageing).getByRole('rowheader', { name: '31–60 days' })).toBeInTheDocument();
    expect(within(ageing).getByRole('rowheader', { name: '61–90 days' })).toBeInTheDocument();
    expect(within(ageing).getByRole('rowheader', { name: /90\+ days/ })).toBeInTheDocument();
    expect(within(ageing).getByText(/44,226\.00/)).toBeInTheDocument();
    expect(within(ageing).getByText(/36,350\.00/)).toBeInTheDocument();

    expect(44226 + 0 + 0 + 36350).toBe(80576);
    expect(cell(await panel('Money position'), 'Customers owe you')).toHaveTextContent(/80,576\.00/);
  });

  it('explains an empty ageing chart rather than drawing four bars of nothing', async () => {
    renderMoney({
      'GET /api/dashboard/charts': dataResponse({
        ...chartsFixture(30),
        receivablesAgeing: [
          { bucket: 'DAYS_0_30', total: '0', customers: 0 },
          { bucket: 'DAYS_31_60', total: '0', customers: 0 },
          { bucket: 'DAYS_61_90', total: '0', customers: 0 },
          { bucket: 'DAYS_90_PLUS', total: '0', customers: 0 },
        ],
      }),
    });

    expect(await screen.findByText('Nothing outstanding')).toBeInTheDocument();
  });
});
