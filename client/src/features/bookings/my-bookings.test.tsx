import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { orderBooker } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, RouteMap, StubResponse } from '@/test/api-mock';
import { resetConnection } from '@/features/offline/connectivity';
import { configureOutbox } from '@/features/offline/outbox';
import { createMemorySnapshots, createMemoryStore } from '@/features/offline/outbox-store';
import { configureSnapshots } from '@/features/offline/snapshots';
import { BookOrderPage } from './book-order-page';

/**
 * What a booker sees of the orders they have sent: a card for each, a way to
 * look at one and, while the office has not dealt with it, to change or delete it.
 */

const booker = orderBooker({ id: 'b1', name: 'Bilal' });
const CUSTOMER_ID = '11111111-1111-4111-8111-111111111111';
const RICE_ID = '55555555-5555-4555-8555-555555555555';
const BAG = '77777777-7777-4777-8777-777777777777';
const CTN = '88888888-8888-4888-8888-888888888888';
const SEEN = '2026-12-15T05:00:00.000Z';
const LATER = '2026-12-15T06:30:00.000Z';

const page = (rows: unknown[]): StubResponse => ({
  status: 200,
  body: { data: rows, meta: { total: rows.length, page: 1, pageSize: 25, pageCount: 1 } },
});

const rice = {
  id: RICE_ID,
  name: 'Basmati Rice 5kg',
  sku: 'RICE-5KG',
  barcode: null,
  baseUnitId: BAG,
  unit: 'bag',
  units: [{ id: 'pu1', unitId: CTN, unitName: 'ctn', conversion: '10', sellingPrice: '1200', wholesalePrice: null, barcode: null }],
  currentStock: '100',
  sellingPrice: '125.50',
  imagePath: null,
};

const summary = (overrides: Record<string, unknown> = {}) => ({
  id: 'bk1',
  number: 'BK-000001',
  state: 'PENDING',
  bookerId: 'b1',
  bookerName: 'Bilal',
  creditedBookerId: 'b1',
  creditedBookerName: 'Bilal',
  customerId: CUSTOMER_ID,
  customerName: 'Ali Traders',
  customerActive: true,
  newCustomer: null,
  subtotal: '2400',
  itemDiscount: '0',
  discount: '0',
  total: '2400',
  cashReceived: '500',
  notes: 'Deliver Monday',
  bookedAt: SEEN,
  receivedAt: SEEN,
  updatedAt: SEEN,
  expiresAt: new Date(Date.now() + 2 * 86_400_000).toISOString(),
  closedAt: null,
  closedByName: null,
  rejectReason: null,
  invoiceId: null,
  invoiceNumber: null,
  invoiceStatus: null,
  bookerEditedAt: null,
  itemCount: 1,
  ...overrides,
});

const detail = (overrides: Record<string, unknown> = {}) => ({
  ...summary(overrides),
  creditedBookerCanBook: true,
  items: [
    {
      productId: RICE_ID,
      productName: 'Basmati Rice 5kg',
      unitId: CTN,
      unitName: 'ctn',
      conversion: '10',
      quantity: '2',
      unitPrice: '1200',
      discountType: 'AMOUNT',
      discountValue: '0',
      discount: '0',
      lineTotal: '2400',
      listPrice: '1200',
      inStock: '100',
      productActive: true,
      unitActive: true,
      imagePath: null,
    },
  ],
});

const routes = (extra: RouteMap = {}): RouteMap => ({
  'GET /api/business': dataResponse({ id: 'b', currency: 'PKR' }),
  'GET /api/products': page([rice]),
  'GET /api/customers': page([{ id: CUSTOMER_ID, name: 'Ali Traders', phone: '03001234567', address: null, creditLimit: null }]),
  'GET /api/recovery-areas': page([]),
  'GET /api/bookings': page([summary()]),
  'GET /api/bookings/bk1': dataResponse(detail()),
  ...extra,
});

let stub: FetchStub | undefined;

beforeEach(() => {
  localStorage.clear();
  resetConnection();
  configureOutbox({ store: createMemoryStore() });
  configureSnapshots(createMemorySnapshots());
});

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const open = (extra: RouteMap = {}) => {
  stub = stubFetch(routes(extra));
  renderWithProviders(<BookOrderPage />, { route: '/order-booking?tab=mine', user: booker });
  return userEvent.setup();
};

/** A till-sized screen, where the order sits beside the products. */
const wideScreen = () =>
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) =>
      ({ matches: true, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as MediaQueryList,
  );

const calls = (key: string) => stub!.calls.filter((call) => call.key === key);

/** Answers each request in turn with the next of the given responses, the last one for ever after. */
const inTurn = (...responses: StubResponse[]) => {
  let index = 0;
  return () => responses[Math.min(index++, responses.length - 1)]!;
};

describe('the orders a booker has sent', () => {
  it('shows each as a card with the customer, what it comes to and the cash taken', async () => {
    open({
      'GET /api/bookings': page([
        summary(),
        summary({ id: 'bk2', number: 'BK-000002', state: 'APPROVED', invoiceId: 'inv1', invoiceNumber: 'INV-0007', invoiceStatus: 'POSTED', cashReceived: '0' }),
      ]),
    });

    const waiting = (await screen.findByText('BK-000001', { exact: false })).closest('li') as HTMLElement;
    expect(within(waiting).getByText('Ali Traders')).toBeInTheDocument();
    expect(within(waiting).getByText('Waiting')).toBeInTheDocument();
    expect(within(waiting).getByText(/2,400\.00/)).toBeInTheDocument();
    expect(within(waiting).getByText(/500\.00/)).toBeInTheDocument();
    expect(within(waiting).getByText(/(hours?|days?) left/i)).toBeInTheDocument();

    const sold = screen.getByText('BK-000002', { exact: false }).closest('li') as HTMLElement;
    expect(within(sold).getByText('Confirmed')).toBeInTheDocument();
    expect(within(sold).getByText('INV-0007')).toBeInTheDocument();
  });

  it('offers View, Edit and Delete while the office has not dealt with it, and View alone once it is a sale', async () => {
    open({
      'GET /api/bookings': page([
        summary(),
        summary({ id: 'bk2', number: 'BK-000002', state: 'APPROVED', invoiceId: 'inv1', invoiceNumber: 'INV-0007', invoiceStatus: 'POSTED' }),
      ]),
    });

    await screen.findByRole('button', { name: 'View BK-000001' });
    expect(screen.getByRole('button', { name: 'Edit BK-000001' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete BK-000001' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'View BK-000002' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit BK-000002' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete BK-000002' })).not.toBeInTheDocument();
  });

  it('can be viewed or deleted but not changed once it was rejected or has expired, and gives no reason', async () => {
    open({
      'GET /api/bookings': page([
        summary({ state: 'REJECTED', rejectReason: 'Shop closed' }),
        summary({ id: 'bk3', number: 'BK-000003', state: 'EXPIRED' }),
      ]),
    });

    await screen.findByRole('button', { name: 'View BK-000001' });
    expect(screen.getByRole('button', { name: 'Delete BK-000001' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete BK-000003' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Edit/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/shop closed/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/reason/i)).not.toBeInTheDocument();
  });

  it('opens an order to look at: its lines, totals, cash and note', async () => {
    const user = open();
    await user.click(await screen.findByRole('button', { name: 'View BK-000001' }));

    const sheet = await screen.findByRole('dialog', { name: /BK-000001/ });
    expect(await within(sheet).findByText('Basmati Rice 5kg')).toBeInTheDocument();
    expect(within(sheet).getByText('Cash received')).toBeInTheDocument();
    expect(within(sheet).getByText(/500\.00/)).toBeInTheDocument();
    expect(within(sheet).getByText('Deliver Monday')).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: 'Edit' })).toBeInTheDocument();
  });
});

describe('changing an order that is still waiting', () => {
  const edit = async (extra: RouteMap = {}) => {
    wideScreen();
    const user = open(extra);
    await user.click(await screen.findByRole('button', { name: 'Edit BK-000001' }));
    await screen.findByRole('heading', { name: 'Edit BK-000001' });
    return user;
  };

  it('opens the order as it was taken and sends only what the booker changed', async () => {
    const user = await edit({ 'PATCH /api/bookings/bk1': dataResponse(detail({ cashReceived: '200', updatedAt: LATER })) });
    expect(await screen.findByRole('button', { name: /remove basmati rice/i })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Cash received' })).toHaveValue('500');
    // Nothing changed yet, so there is nothing to save.
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();

    const cash = screen.getByRole('textbox', { name: 'Cash received' });
    await user.clear(cash);
    await user.type(cash, '200');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(calls('PATCH /api/bookings/bk1')).toHaveLength(1));
    expect(calls('PATCH /api/bookings/bk1')[0]?.body).toEqual({ cashReceived: '200', expectedUpdatedAt: SEEN });
    // Back to the list of orders.
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Edit BK-000001' })).not.toBeInTheDocument());
    expect(await screen.findByRole('button', { name: 'View BK-000001' })).toBeInTheDocument();
  });

  it('will not take cash above the total, and sends nothing', async () => {
    const user = await edit();
    await screen.findByRole('button', { name: /remove basmati rice/i });

    const cash = screen.getByRole('textbox', { name: 'Cash received' });
    await user.clear(cash);
    await user.type(cash, '2500');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Cash received is more than the order total.')).toBeInTheDocument();
    expect(calls('PATCH /api/bookings/bk1')).toHaveLength(0);
  });

  it('goes back without saving when the booker leaves', async () => {
    const user = await edit();
    await user.click(screen.getByRole('button', { name: 'Back to My bookings' }));

    expect(await screen.findByRole('button', { name: 'View BK-000001' })).toBeInTheDocument();
    expect(calls('PATCH /api/bookings/bk1')).toHaveLength(0);
  });
});

// The office wins: an order it has made a sale of is closed to the booker, and the
// booker is told so in a message they have to read, not a toast that fades.
describe('when the office got there first', () => {
  const SOLD = {
    title: 'This order is now a sale',
    text: /added to a sale.*contact the admin/is,
  };

  it('says so as soon as the booker opens an order the office has made a sale of', async () => {
    wideScreen();
    const user = open({
      // The list was read before the office confirmed it; the order itself is read fresh.
      'GET /api/bookings/bk1': dataResponse(detail({ state: 'APPROVED', invoiceId: 'inv1', invoiceNumber: 'INV-0007', invoiceStatus: 'POSTED' })),
    });
    await user.click(await screen.findByRole('button', { name: 'Edit BK-000001' }));

    const popup = await screen.findByRole('dialog', { name: SOLD.title });
    expect(within(popup).getByText(SOLD.text)).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Cash received' })).not.toBeInTheDocument();

    await user.click(within(popup).getByRole('button', { name: 'OK' }));
    expect(await screen.findByRole('button', { name: 'View BK-000001' })).toBeInTheDocument();
  });

  it('says so when the order is made a sale while the booker is changing it', async () => {
    wideScreen();
    const user = open({
      'GET /api/bookings/bk1': inTurn(
        dataResponse(detail()),
        dataResponse(detail({ state: 'APPROVED', invoiceId: 'inv1', invoiceNumber: 'INV-0007', invoiceStatus: 'POSTED' })),
      ),
      'PATCH /api/bookings/bk1': errorResponse(
        409,
        'CONFLICT',
        'This order has already been added to a sale, so it can no longer be changed. If there is any issue, contact the admin.',
      ),
    });
    await user.click(await screen.findByRole('button', { name: 'Edit BK-000001' }));
    await screen.findByRole('heading', { name: 'Edit BK-000001' });
    const cash = await screen.findByRole('textbox', { name: 'Cash received' });
    await user.clear(cash);
    await user.type(cash, '100');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    const popup = await screen.findByRole('dialog', { name: SOLD.title });
    expect(within(popup).getByText(SOLD.text)).toBeInTheDocument();
  });

  it('says so when the booker deletes an order the office has just made a sale of', async () => {
    const user = open({
      'GET /api/bookings/bk1': dataResponse(detail({ state: 'APPROVED', invoiceId: 'inv1', invoiceNumber: 'INV-0007', invoiceStatus: 'POSTED' })),
      'DELETE /api/bookings/bk1': errorResponse(
        409,
        'CONFLICT',
        'This order has already been added to a sale, so it cannot be deleted. If there is any issue, contact the admin.',
      ),
    });
    await user.click(await screen.findByRole('button', { name: 'Delete BK-000001' }));
    await user.click(screen.getByRole('button', { name: 'Yes, delete it' }));

    const popup = await screen.findByRole('dialog', { name: SOLD.title });
    expect(within(popup).getByText(SOLD.text)).toBeInTheDocument();
  });

  it('offers the latest order when the office only changed it', async () => {
    wideScreen();
    const user = open({
      'GET /api/bookings/bk1': inTurn(dataResponse(detail()), dataResponse(detail({ cashReceived: '700', updatedAt: LATER }))),
      'PATCH /api/bookings/bk1': errorResponse(
        409,
        'CONFLICT',
        'The office changed this order after you opened it. Open it again to see the latest, then make your change.',
      ),
    });
    await user.click(await screen.findByRole('button', { name: 'Edit BK-000001' }));
    const cash = await screen.findByRole('textbox', { name: 'Cash received' });
    await user.clear(cash);
    await user.type(cash, '100');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText(/the office changed this order/i)).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: SOLD.title })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Load the latest' }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Cash received' })).toHaveValue('700'));
    expect(screen.queryByText(/the office changed this order/i)).not.toBeInTheDocument();
  });
});
