import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { staffUser } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, RouteMap, StubResponse } from '@/test/api-mock';
import { BookedOrdersPage } from './booked-orders-page';
import type { BookingDaySummary, BookingSummary } from './bookings.api';

/** The office's day at a glance: the figures, the day filter and what it must not hide. */

const order: BookingSummary = {
  id: 'BK-1',
  number: 'BK-1',
  state: 'PENDING',
  source: 'BOOKER',
  online: null,
  step: null,
  bookerId: 'b1',
  bookerName: 'Bilal',
  creditedBookerId: 'b1',
  creditedBookerName: 'Bilal',
  customerId: 'c1',
  customerName: 'Ali Traders',
  customerActive: true,
  newCustomer: null,
  subtotal: '1000',
  itemDiscount: '0',
  discount: '0',
  total: '1000',
  cashReceived: '250',
  notes: null,
  bookedAt: '2026-12-15T04:00:00.000Z',
  receivedAt: '2026-12-15T04:00:00.000Z',
  updatedAt: '2026-12-15T04:00:00.000Z',
  expiresAt: '2099-01-01T00:00:00.000Z',
  closedAt: null,
  closedByName: null,
  rejectReason: null,
  invoiceId: null,
  invoiceNumber: null,
  invoiceStatus: null,
  bookerEditedAt: null,
  itemCount: 2,
};

const daySummary = (extra: Partial<BookingDaySummary> = {}): BookingDaySummary => ({
  date: '2026-12-15',
  orders: 3,
  waiting: 2,
  confirmed: 1,
  notCounted: 0,
  total: '73760',
  cashReceived: '1500',
  leftToPay: '72260',
  units: [
    { unitName: 'pkt', quantity: '12' },
    { unitName: 'bag', quantity: '4.5' },
    { unitName: 'ctn', quantity: '3' },
  ],
  customers: [],
  products: [
    { productName: 'Sugar', unitName: 'pkt', quantity: '12', amount: '1000' },
    { productName: 'Rice', unitName: 'bag', quantity: '4.5', amount: '70000' },
  ],
  ...extra,
});

const page = (rows: unknown[]): StubResponse => ({
  status: 200,
  body: { data: rows, meta: { total: rows.length, page: 1, pageSize: 25, pageCount: 1 } },
});

let stub: FetchStub | undefined;

beforeEach(() => {
  // Only the clock is faked: 10 in the morning in Karachi on the 15th.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T05:00:00.000Z'));
});

afterEach(() => {
  stub?.restore();
  stub = undefined;
  vi.useRealTimers();
});

const open = (extra: RouteMap = {}) => {
  stub = stubFetch({
    'GET /api/business': dataResponse({ id: 'b', currency: 'PKR', timezone: 'Asia/Karachi' }),
    'GET /api/bookings': page([order]),
    'GET /api/bookings/summary': dataResponse(daySummary()),
    'GET /api/bookings/pending-count': dataResponse({ count: 2 }),
    ...extra,
  });
  renderWithProviders(<BookedOrdersPage />, { user: staffUser() });
  return userEvent.setup();
};

/** The query string of the last request to one route. */
const lastAsked = (key: string) => {
  const call = stub!.calls.filter((entry) => entry.key === key).at(-1);
  return call ? new URL(call.url, 'http://x').searchParams : null;
};

const band = () => screen.getByRole('region', { name: 'Booked order totals' });
/** A card is found by its label and read from the nearest `div` around it. */
const card = (label: string) => within(band()).getByText(label).closest('div') as HTMLElement;

describe('the office’s day of booked orders', () => {
  it('opens on the shop’s today, with the figures for every booker', async () => {
    open();

    await waitFor(() => expect(within(band()).getByText('Orders')).toBeInTheDocument());
    await waitFor(() => expect(lastAsked('GET /api/bookings')?.get('date')).toBe('2026-12-15'));
    expect(lastAsked('GET /api/bookings/summary')?.get('date')).toBe('2026-12-15');
    expect(lastAsked('GET /api/bookings/summary')?.get('whose')).toBe('everyone');
    expect(within(band()).getByText('Today')).toBeInTheDocument();
  });

  it('shows orders, value, cash and units, each in its own card', async () => {
    open();
    await waitFor(() => expect(within(band()).getByText('Orders')).toBeInTheDocument());

    expect(card('Orders')).toHaveTextContent('3');
    expect(card('Orders')).toHaveTextContent('2 waiting, 1 confirmed');
    expect(card('Order value')).toHaveTextContent('73,760');
    expect(card('Order value')).toHaveTextContent(/72,260(\.00)? left to pay/);
    expect(card('Cash received')).toHaveTextContent('1,500');
    // Kinds of unit stay apart: never added into one number.
    for (const unit of ['12 pkt', '4.5 bag', '3 ctn']) expect(within(card('Units sold')).getByText(unit)).toBeInTheDocument();
    expect(card('Units sold')).toHaveTextContent('2 products');
  });

  it('counts turned-down and expired orders apart, when there are any', async () => {
    open({ 'GET /api/bookings/summary': dataResponse(daySummary({ notCounted: 2 })) });
    await waitFor(() => expect(within(band()).getByText('Orders')).toBeInTheDocument());

    expect(card('Orders')).toHaveTextContent('2 not counted');
  });

  it('moves the list and the figures together to another day', async () => {
    const user = open();
    await waitFor(() => expect(within(band()).getByText('Orders')).toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'Yesterday' }));

    await waitFor(() => expect(lastAsked('GET /api/bookings')?.get('date')).toBe('2026-12-14'));
    await waitFor(() => expect(lastAsked('GET /api/bookings/summary')?.get('date')).toBe('2026-12-14'));
  });

  it('lists every day together without figures', async () => {
    const user = open();
    await waitFor(() => expect(within(band()).getByText('Orders')).toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'All days' }));

    await waitFor(() => expect(lastAsked('GET /api/bookings')?.has('date')).toBe(false));
    expect(screen.queryByRole('region', { name: 'Booked order totals' })).not.toBeInTheDocument();
  });

  it('points out orders waiting from other days, so a day filter cannot hide them', async () => {
    const user = open({ 'GET /api/bookings/pending-count': dataResponse({ count: 5 }) });

    expect(await screen.findByText('3 more orders are waiting from other days.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show all waiting' }));

    await waitFor(() => expect(lastAsked('GET /api/bookings')?.has('date')).toBe(false));
    expect(lastAsked('GET /api/bookings')?.get('status')).toBe('waiting');
    expect(screen.queryByText(/waiting from other days/)).not.toBeInTheDocument();
  });

  it('says nothing about other days when today holds every waiting order', async () => {
    open();
    await waitFor(() => expect(within(band()).getByText('Orders')).toBeInTheDocument());

    expect(screen.queryByText(/waiting from other days/)).not.toBeInTheDocument();
  });

  it('does not count from the previous day’s list while a newly picked day is loading', async () => {
    let holding = false;
    const never = new Promise<void>(() => {});
    const unlessHolding = (response: StubResponse) => () => (holding ? { ...response, until: never } : response);
    const user = open({
      'GET /api/bookings': unlessHolding(page([order])),
      'GET /api/bookings/summary': unlessHolding(dataResponse(daySummary())),
    });
    await waitFor(() => expect(card('Orders')).toHaveTextContent('2 waiting'));

    holding = true;
    await user.click(screen.getByRole('button', { name: 'Yesterday' }));

    expect(screen.queryByText(/waiting from/)).not.toBeInTheDocument();
  });

  it('keeps the orders listed when the figures cannot be loaded', async () => {
    open({ 'GET /api/bookings/summary': errorResponse(500, 'INTERNAL', 'Something went wrong.') });

    expect(await screen.findByText('The figures could not be loaded.')).toBeInTheDocument();
    expect(await screen.findByText('Ali Traders')).toBeInTheDocument();
  });

  it('shows what is left to pay on a phone’s order card', async () => {
    open();

    const list = await screen.findByRole('list', { name: 'Booked orders' });
    const row = within(list).getByText('Ali Traders').closest('li') as HTMLElement;
    expect(row).toHaveTextContent('Cash received');
    expect(row).toHaveTextContent('Left to pay');
    expect(row).toHaveTextContent('750');
  });
});
