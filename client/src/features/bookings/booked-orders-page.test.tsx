import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { renderWithProviders } from '@/test/render';
import { STAFF_PERMISSIONS, staffUser } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, RouteMap, StubResponse } from '@/test/api-mock';
import { PERMISSIONS } from '@/features/auth/permissions';
import type { AuthenticatedUser } from '@/features/auth/auth.api';
import { BookedOrdersPage } from './booked-orders-page';
import type { BookingSummary } from './bookings.api';

const UPDATED_AT = '2026-12-14T05:00:00.000Z';

const order = (number: string, extra: Partial<BookingSummary> = {}): BookingSummary => ({
  id: number,
  number,
  state: 'PENDING',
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
  notes: null,
  bookedAt: UPDATED_AT,
  receivedAt: UPDATED_AT,
  updatedAt: UPDATED_AT,
  expiresAt: '2099-01-01T00:00:00.000Z',
  closedAt: null,
  closedByName: null,
  rejectReason: null,
  invoiceId: null,
  invoiceNumber: null,
  invoiceStatus: null,
  itemCount: 2,
  ...extra,
});

const sale = order('BK-9', { state: 'APPROVED', invoiceId: 'i9', invoiceNumber: 'INV-9', invoiceStatus: 'POSTED' });

const newShop = order('BK-2', {
  customerId: null,
  customerName: 'Noor Store',
  newCustomer: { name: 'Noor Store', phone: null, address: null, areaId: null, areaName: null },
});

const page = (rows: unknown[]): StubResponse => ({
  status: 200,
  body: { data: rows, meta: { total: rows.length, page: 1, pageSize: 25, pageCount: 1 } },
});

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const open = (rows: BookingSummary[], extra: RouteMap = {}, user: AuthenticatedUser = staffUser()) => {
  stub = stubFetch({
    'GET /api/business': dataResponse({ id: 'b', currency: 'PKR' }),
    'GET /api/bookings': page(rows),
    'GET /api/invoices/customer-credit/c1': dataResponse({ creditLimit: null, currentBalance: '0' }),
    ...extra,
  });
  renderWithProviders(
    <Routes>
      <Route path="/bookings" element={<BookedOrdersPage />} />
      <Route path="/bookings/:id" element={<p>The order</p>} />
      <Route path="/sales-invoices/:id" element={<p>The invoice</p>} />
    </Routes>,
    { route: '/bookings', user },
  );
  return userEvent.setup();
};

/** A desktop monitor, where the orders are a table rather than cards. */
const wideScreen = () =>
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) =>
      ({ matches: true, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as MediaQueryList,
  );

const called = (key: string) => stub!.calls.filter((call) => call.key === key);

const expectWaitingActions = () => {
  expect(screen.getByRole('link', { name: 'View BK-1' })).toHaveAttribute('href', '/bookings/BK-1');
  expect(screen.getByRole('button', { name: 'Confirm BK-1' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Delete BK-1' })).toBeInTheDocument();
};

describe('the office’s list of booked orders', () => {
  it('offers View, Confirm and Delete on a waiting order, on a phone', async () => {
    open([order('BK-1')]);
    await screen.findByText('Ali Traders');

    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expectWaitingActions();
  });

  it('offers the same three in the table on a wide screen', async () => {
    wideScreen();
    open([order('BK-1')]);
    await screen.findByText('Ali Traders');

    expect(screen.getByRole('table')).toBeInTheDocument();
    expectWaitingActions();
  });

  it('offers only View on an order that is already a sale', async () => {
    open([sale]);
    await screen.findByText('Ali Traders');

    expect(screen.getByRole('link', { name: 'View BK-9' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm BK-9' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete BK-9' })).not.toBeInTheDocument();
  });

  it('asks, then confirms the sale on credit from the list', async () => {
    const user = open([order('BK-1')], {
      'POST /api/bookings/BK-1/approve': dataResponse({ booking: order('BK-1'), invoiceId: 'i1', invoiceNumber: 'INV-1' }),
    });
    await user.click(await screen.findByRole('button', { name: 'Confirm BK-1' }));

    const dialog = screen.getByRole('dialog', { name: 'Confirm BK-1' });
    expect(dialog).toHaveTextContent('Ali Traders');
    expect(dialog).toHaveTextContent('1,000.00');
    expect(called('POST /api/bookings/BK-1/approve')).toHaveLength(0);

    await user.click(within(dialog).getByRole('button', { name: 'Confirm sale' }));

    await waitFor(() => expect(called('POST /api/bookings/BK-1/approve')).toHaveLength(1));
    expect(called('POST /api/bookings/BK-1/approve')[0]?.body).toEqual({
      mode: 'confirm',
      paidAmount: '0',
      expectedUpdatedAt: UPDATED_AT,
    });
  });

  it('says why a sale was refused and leaves the question open', async () => {
    const user = open([order('BK-1')], {
      'POST /api/bookings/BK-1/approve': errorResponse(422, 'UNPROCESSABLE', 'Not enough stock of Basmati Rice 5kg.'),
    });
    await user.click(await screen.findByRole('button', { name: 'Confirm BK-1' }));
    const dialog = screen.getByRole('dialog', { name: 'Confirm BK-1' });
    await user.click(within(dialog).getByRole('button', { name: 'Confirm sale' }));

    expect(await within(dialog).findByText('Not enough stock of Basmati Rice 5kg.')).toBeInTheDocument();
  });

  it('sends a new customer’s order to be opened rather than confirmed', async () => {
    const user = open([newShop]);
    await user.click(await screen.findByRole('button', { name: 'Confirm BK-2' }));

    const dialog = screen.getByRole('dialog', { name: 'Confirm BK-2' });
    expect(dialog).toHaveTextContent('Noor Store is a new customer');
    expect(within(dialog).queryByRole('button', { name: 'Confirm sale' })).not.toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Open order' })).toHaveAttribute('href', '/bookings/BK-2');
  });

  it('deletes an order only after a second yes', async () => {
    const user = open([order('BK-1')], { 'DELETE /api/bookings/BK-1': { status: 204 } });
    await user.click(await screen.findByRole('button', { name: 'Delete BK-1' }));
    expect(called('DELETE /api/bookings/BK-1')).toHaveLength(0);

    await user.click(within(screen.getByRole('dialog', { name: 'Delete BK-1' })).getByRole('button', { name: 'Delete order' }));

    await waitFor(() => expect(called('DELETE /api/bookings/BK-1')).toHaveLength(1));
  });

  it('offers no Confirm to someone who cannot make a sale', async () => {
    open(
      [order('BK-1')],
      {},
      staffUser({ permissions: STAFF_PERMISSIONS.filter((permission) => permission !== PERMISSIONS.INVOICES_CREATE) }),
    );
    await screen.findByText('Ali Traders');

    expect(screen.queryByRole('button', { name: 'Confirm BK-1' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete BK-1' })).toBeInTheDocument();
  });
});
