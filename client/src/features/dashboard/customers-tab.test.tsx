import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { renderWithProviders } from '@/test/render';
import { administrator } from '@/test/session';
import { dataResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, RouteMap } from '@/test/api-mock';
import { formatDate } from '@/lib/format';
import { DashboardPage } from './dashboard-page';
import { customersInsightFixture, summaryFixture } from './dashboard.fixtures';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner Khan', email: 'owner@naimat.test' });
const customers = customersInsightFixture(30);

function renderCustomers(routes: RouteMap = {}) {
  stub = stubFetch({
    'GET /api/auth/me': dataResponse(admin),
    'GET /api/dashboard/summary': dataResponse(summaryFixture),
    'GET /api/dashboard/customers': dataResponse(customers),
    ...routes,
  });
  return renderWithProviders(
    <Routes>
      <Route path="/" element={<DashboardPage />} />
    </Routes>,
    { user: admin, route: '/?tab=customers' },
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

describe('Customers tab', () => {
  it('shows who bought, who is new, who stopped and what is owed', async () => {
    renderCustomers();

    const figures = await screen.findByRole('region', { name: 'Customers' });
    expect(figure(figures, 'Bought in the last 30 days')).toHaveTextContent('64');
    expect(figure(figures, 'Bought in the last 30 days')).toHaveTextContent('of 172 customers');
    expect(figure(figures, 'New customers')).toHaveTextContent('2');
    expect(figure(figures, 'Stopped buying')).toHaveTextContent('3');
    expect(within(figures).getByRole('link', { name: /Customers owe you/ })).toHaveTextContent(/80,576\.00/);
    await waitFor(() => expect(figures).toHaveTextContent('1 customer over 90 days'));
  });

  it('stopped buying shows call and WhatsApp only where allowed', async () => {
    renderCustomers();
    const card = await panel('Stopped buying');
    const row = (name: string) => within(card).getByRole('link', { name }).closest('li') as HTMLElement;

    const rehman = row('Rehman Super Store');
    expect(rehman).toHaveTextContent(/Iqbal Town, usually .*46,000\.00 a month/);
    expect(rehman).toHaveTextContent('38 days since they last bought');
    expect(within(rehman).getByRole('link', { name: 'Call Rehman Super Store' })).toHaveAttribute('href', 'tel:03001234567');
    expect(within(rehman).getByRole('link', { name: 'WhatsApp Rehman Super Store' })).toHaveAttribute(
      'href',
      'https://wa.me/923001234567',
    );

    // Opted out of WhatsApp: a call, and no chat.
    const ghani = row('Ghani Kiryana');
    expect(within(ghani).getByRole('link', { name: 'Call Ghani Kiryana' })).toHaveAttribute('href', 'tel:+923217654321');
    expect(within(ghani).queryByRole('link', { name: /WhatsApp/ })).toBeNull();
    // No area on record: the usual spend stands alone.
    expect(ghani).toHaveTextContent(/usually .*31,500\.00 a month/);

    // No phone at all: neither.
    const noor = row('Noor Mart');
    expect(within(noor).queryByRole('link', { name: /Call|WhatsApp/ })).toBeNull();
  });

  it('new this month', async () => {
    renderCustomers();
    const card = await panel('New this month');

    expect(within(card).getByText('Customers added since 1 Sep.')).toBeInTheDocument();
    const faisal = within(card).getByRole('link', { name: 'Faisal Store' }).closest('[data-slot="row"]') as HTMLElement;
    expect(faisal).toHaveTextContent(`Added ${formatDate('2026-09-01T07:00:00.000Z')}`);
    expect(faisal).toHaveTextContent(/8,400\.00/);
    const sadiq = within(card).getByRole('link', { name: 'Sadiq Kiryana' }).closest('[data-slot="row"]') as HTMLElement;
    expect(sadiq).toHaveTextContent('No sale yet');
  });

  it('says so when no regular has stopped and nobody is new', async () => {
    renderCustomers({
      'GET /api/dashboard/customers': dataResponse({
        ...customers,
        newThisMonth: { count: 0, items: [] },
        stoppedBuying: { count: 0, items: [] },
      }),
    });

    expect(await screen.findByText('No regular has stopped buying')).toBeInTheDocument();
    expect(screen.getByText('No new customers this month')).toBeInTheDocument();
  });
});
