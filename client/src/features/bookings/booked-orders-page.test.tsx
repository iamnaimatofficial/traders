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
  cashReceived: '0',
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
  bookerEditedAt: null,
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

const online = (extra: Partial<BookingSummary> = {}) =>
  order('BK-7', {
    source: 'ONLINE',
    bookerId: null,
    bookerName: null,
    creditedBookerId: null,
    creditedBookerName: null,
    online: { name: 'Madina Store', phone: '03001234567', address: null, delivery: 'DELIVER', cancelledByCustomer: false },
    ...extra,
  });

describe('orders from the online shop, in the list', () => {
  it.each([false, true])('are marked Online and cannot be deleted (table: %s)', async (table) => {
    if (table) wideScreen();
    open([online()]);
    expect(await screen.findByText('Online', { selector: 'span' })).toBeInTheDocument();
    if (table) expect(screen.getByRole('columnheader', { name: 'Taken by' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm BK-7' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete BK-7' })).not.toBeInTheDocument();
  });

  it('can be listed on their own', async () => {
    const user = open([online()]);
    await screen.findByText('Ali Traders');
    const filter = within(screen.getByRole('group', { name: 'Who took them' }));
    expect(filter.getAllByRole('button').map((button) => button.textContent)).toEqual(['Everyone', 'Bookers', 'Online']);
    await user.click(filter.getByRole('button', { name: 'Online' }));
    await waitFor(() => expect(called('GET /api/bookings').at(-1)?.url).toContain('source=online'));
    await user.click(filter.getByRole('button', { name: 'Bookers' }));
    await waitFor(() => expect(called('GET /api/bookings').at(-1)?.url).toContain('source=booker'));
  });

  it('show how far they have got, and who cancelled', async () => {
    const sold = { state: 'APPROVED', invoiceId: 'i', invoiceNumber: 'INV-1', invoiceStatus: 'POSTED' } as const;
    open([
      online({ ...sold, step: 'READY' }),
      online({ ...sold, id: 'x', number: 'BK-8', step: 'DISPATCHED', invoiceStatus: 'CANCELLED' }),
      online({ id: 'y', number: 'BK-10', state: 'REJECTED', online: { ...online().online!, cancelledByCustomer: true } }),
    ]);
    expect(await screen.findByText('Ready for delivery')).toBeInTheDocument();
    expect(screen.queryByText('Dispatched')).not.toBeInTheDocument();
    expect(screen.getByText('Cancelled by customer')).toBeInTheDocument();
  });
});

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

  it('shows the cash the booker took, and marks an order the booker changed', async () => {
    open([order('BK-1', { cashReceived: '400', bookerEditedAt: UPDATED_AT }), order('BK-3')]);
    await screen.findAllByText('Ali Traders');

    const changed = screen.getByText('BK-1', { exact: false }).closest('li') as HTMLElement;
    expect(within(changed).getByText('Edited by booker')).toBeInTheDocument();
    expect(changed).toHaveTextContent('Cash received');
    expect(changed).toHaveTextContent('400.00');
    const untouched = screen.getByText('BK-3', { exact: false }).closest('li') as HTMLElement;
    expect(within(untouched).queryByText('Edited by booker')).not.toBeInTheDocument();
    expect(untouched).not.toHaveTextContent('Cash received');
  });

  it('shows the same in the table on a wide screen', async () => {
    wideScreen();
    open([order('BK-1', { cashReceived: '400', bookerEditedAt: UPDATED_AT })]);
    await screen.findByText('Ali Traders');

    const table = screen.getByRole('table');
    expect(within(table).getByRole('columnheader', { name: 'Cash received' })).toBeInTheDocument();
    expect(within(table).getByText('Edited by booker')).toBeInTheDocument();
    expect(table).toHaveTextContent('400.00');
  });

  it('confirms with the cash the booker took recorded as paid, and says so first', async () => {
    const user = open([order('BK-1', { cashReceived: '400' })], {
      'POST /api/bookings/BK-1/approve': dataResponse({ booking: order('BK-1'), invoiceId: 'i1', invoiceNumber: 'INV-1' }),
    });
    await user.click(await screen.findByRole('button', { name: 'Confirm BK-1' }));

    const dialog = screen.getByRole('dialog', { name: 'Confirm BK-1' });
    expect(dialog).toHaveTextContent(/order booker took/i);
    expect(dialog).toHaveTextContent('400.00');
    expect(dialog).toHaveTextContent('600.00');
    await user.click(within(dialog).getByRole('button', { name: 'Confirm sale' }));

    await waitFor(() => expect(called('POST /api/bookings/BK-1/approve')).toHaveLength(1));
    expect(called('POST /api/bookings/BK-1/approve')[0]?.body).toEqual({
      mode: 'confirm',
      paidAmount: '400',
      expectedUpdatedAt: UPDATED_AT,
    });
  });

  it('sends cash above the total to the order itself instead of confirming it', async () => {
    const user = open([order('BK-1', { cashReceived: '1200' })]);
    await user.click(await screen.findByRole('button', { name: 'Confirm BK-1' }));

    const dialog = screen.getByRole('dialog', { name: 'Confirm BK-1' });
    expect(dialog).toHaveTextContent(/more than the order total/i);
    expect(within(dialog).getByRole('button', { name: 'Confirm sale' })).toBeDisabled();
  });

  // The office wins a clash, and is told what changed instead of confirming blind.
  it('shows the order as the booker changed it after refusing to confirm the old one', async () => {
    let reads = 0;
    const user = open([order('BK-1')], {
      'GET /api/bookings': () =>
        reads++ === 0
          ? page([order('BK-1')])
          : page([order('BK-1', { total: '1500', updatedAt: '2026-12-14T06:00:00.000Z', bookerEditedAt: '2026-12-14T06:00:00.000Z' })]),
      'POST /api/bookings/BK-1/approve': errorResponse(
        409,
        'CONFLICT',
        'The order booker edited this order after you opened it. Reload the order to see the changes, then check it again.',
      ),
    });
    await user.click(await screen.findByRole('button', { name: 'Confirm BK-1' }));
    const dialog = screen.getByRole('dialog', { name: 'Confirm BK-1' });
    await user.click(within(dialog).getByRole('button', { name: 'Confirm sale' }));

    expect(await within(dialog).findByText(/the order booker edited this order/i)).toBeInTheDocument();
    // What the dialog shows is now the booker's version, not the one the office opened.
    await waitFor(() => expect(dialog).toHaveTextContent('1,500.00'));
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
