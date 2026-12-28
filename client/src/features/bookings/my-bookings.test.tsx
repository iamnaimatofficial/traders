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
  source: 'BOOKER',
  online: null,
  step: null,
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

/** Local calendar days, as the day bar and the server both name them. */
const dayKey = (offsetDays = 0) => {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  return `${date.getFullYear()}-${`${date.getMonth() + 1}`.padStart(2, '0')}-${`${date.getDate()}`.padStart(2, '0')}`;
};

/** What the server says of one day: two orders counted, one more that fell through. */
const dayFigures = (overrides: Record<string, unknown> = {}) => ({
  // Today, by the same clock the screen reads. A date written out here is today
  // only on the day it was written, and every test about "today" fails after it.
  date: dayKey(),
  orders: 2,
  waiting: 1,
  confirmed: 1,
  notCounted: 1,
  total: '3500',
  cashReceived: '1200',
  leftToPay: '2300',
  // Bags and cartons are different things to count, so they are never added into one number.
  units: [
    { unitName: 'bag', quantity: '5' },
    { unitName: 'ctn', quantity: '3' },
  ],
  customers: [
    { name: 'Ali Traders', orders: 1, total: '2400', cashReceived: '500' },
    { name: 'Noor Kiryana', orders: 1, total: '1100', cashReceived: '700' },
  ],
  products: [
    { productName: 'Basmati Rice 5kg', unitName: 'bag', quantity: '5', amount: '1100' },
    { productName: 'Basmati Rice 5kg', unitName: 'ctn', quantity: '3', amount: '2400' },
  ],
  ...overrides,
});

const routes = (extra: RouteMap = {}): RouteMap => ({
  'GET /api/business': dataResponse({ id: 'b', currency: 'PKR' }),
  'GET /api/products': page([rice]),
  'GET /api/customers': page([{ id: CUSTOMER_ID, name: 'Ali Traders', phone: '03001234567', address: null, creditLimit: null }]),
  'GET /api/recovery-areas': page([]),
  'GET /api/bookings': page([summary()]),
  'GET /api/bookings/summary': dataResponse(dayFigures()),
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

const asked = (key: string) => calls(key).map((call) => new URL(call.url, 'http://x').searchParams.get('date'));

describe('a day at a time', () => {
  it('opens on today, asking for today’s orders and today’s figures', async () => {
    open();
    await screen.findByText('BK-000001', { exact: false });

    expect(asked('GET /api/bookings')).toContain(dayKey());
    expect(asked('GET /api/bookings/summary')).toContain(dayKey());
    expect(screen.getByRole('button', { name: 'Today' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('puts the day’s orders, cash, units and total at the top', async () => {
    open();

    const figures = await screen.findByRole('group', { name: 'Figures for the day' });
    expect(within(figures).getByText('Orders')).toBeInTheDocument();
    expect(within(figures).getByText('2')).toBeInTheDocument();
    expect(within(figures).getByText('Cash received')).toBeInTheDocument();
    expect(within(figures).getByText(/1,200\.00/)).toBeInTheDocument();
    expect(within(figures).getByText('Units')).toBeInTheDocument();
    expect(within(figures).getByText('5 bag')).toBeInTheDocument();
    expect(within(figures).getByText('3 ctn')).toBeInTheDocument();
    // Not 8 of something: a bag and a carton are not the same unit.
    expect(within(figures).queryByText('8')).not.toBeInTheDocument();
    expect(within(figures).getByText('Total')).toBeInTheDocument();
    expect(within(figures).getByText(/3,500\.00/)).toBeInTheDocument();
  });

  // A booker's phone can be set to any zone; the shop's day is the one the office and the reports count by.
  it('shows each kind of unit on its own line, with decimals for weights', async () => {
    open({
      'GET /api/bookings/summary': dataResponse(
        dayFigures({
          units: [
            { unitName: 'pcs', quantity: '40' },
            { unitName: 'kg', quantity: '12.5' },
            { unitName: 'dozen', quantity: '2' },
          ],
        }),
      ),
    });

    const figures = await screen.findByRole('group', { name: 'Figures for the day' });
    expect(within(figures).getByText('40 pcs')).toBeInTheDocument();
    expect(within(figures).getByText('12.5 kg')).toBeInTheDocument();
    expect(within(figures).getByText('2 dozen')).toBeInTheDocument();
  });

  it('shows 0 units for a day that has nothing sold', async () => {
    open({
      'GET /api/bookings/summary': dataResponse(dayFigures({ orders: 0, waiting: 0, confirmed: 0, notCounted: 0, total: '0', cashReceived: '0', leftToPay: '0', units: [], customers: [], products: [] })),
    });

    const figures = await screen.findByRole('group', { name: 'Figures for the day' });
    const units = within(figures).getByText('Units').parentElement as HTMLElement;
    expect(units).toHaveTextContent(/units\s*0/i);
  });

  it('takes today from the shop’s clock, not the phone’s', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-15T20:00:00.000Z'));
    const business = (timezone: string) => dataResponse({ id: 'b', currency: 'PKR', timezone });

    // 20:00 UTC is already the 16th at the far east of the dateline and still the 15th at the far west.
    open({ 'GET /api/business': business('Pacific/Kiritimati') });
    await waitFor(() => expect(asked('GET /api/bookings/summary')).toContain('2026-12-16'));
    expect(screen.getByRole('button', { name: 'Today' })).toHaveAttribute('aria-pressed', 'true');
    vi.useRealTimers();
  });

  it('takes yesterday from the shop’s clock as well', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // 02:00 UTC on the 15th is still the 14th in American Samoa.
    vi.setSystemTime(new Date('2026-12-15T02:00:00.000Z'));
    const user = open({ 'GET /api/business': dataResponse({ id: 'b', currency: 'PKR', timezone: 'Pacific/Pago_Pago' }) });
    await waitFor(() => expect(asked('GET /api/bookings/summary')).toContain('2026-12-14'));

    await user.click(screen.getByRole('button', { name: 'Yesterday' }));

    await waitFor(() => expect(asked('GET /api/bookings/summary')).toContain('2026-12-13'));
    vi.useRealTimers();
  });

  it('shows yesterday on request, both the orders and the figures', async () => {
    const user = open();
    await screen.findByText('BK-000001', { exact: false });

    await user.click(screen.getByRole('button', { name: 'Yesterday' }));

    await waitFor(() => expect(asked('GET /api/bookings')).toContain(dayKey(-1)));
    expect(asked('GET /api/bookings/summary')).toContain(dayKey(-1));
    expect(screen.getByRole('button', { name: 'Yesterday' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Today' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('shows any day typed into the date box', async () => {
    const user = open();
    await screen.findByText('BK-000001', { exact: false });

    // Taken once it is finished, not on every key: the list is not asked for `0`, `01`, `01-`.
    const box = screen.getByLabelText('Pick a day');
    await user.clear(box);
    await user.type(box, '01-12-2026{Enter}');

    await waitFor(() => expect(asked('GET /api/bookings')).toContain('2026-12-01'));
    expect(asked('GET /api/bookings/summary')).toContain('2026-12-01');
  });

  it('shows every day together without figures, since a total across days says nothing', async () => {
    const user = open();
    await screen.findByText('BK-000001', { exact: false });

    await user.click(screen.getByRole('button', { name: 'All days' }));

    await waitFor(() => expect(asked('GET /api/bookings').at(-1)).toBeNull());
    expect(screen.queryByRole('group', { name: 'Figures for the day' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Generate summary' })).not.toBeInTheDocument();
  });

  it('says what the day was when there is nothing in it', async () => {
    open({
      'GET /api/bookings': page([]),
      'GET /api/bookings/summary': dataResponse(
        dayFigures({ orders: 0, waiting: 0, confirmed: 0, notCounted: 0, total: '0', cashReceived: '0', leftToPay: '0', units: [], customers: [], products: [] }),
      ),
    });

    expect(await screen.findByText(/no orders on this day/i)).toBeInTheDocument();
  });

  it('keeps the orders in view when the figures cannot be had', async () => {
    open({ 'GET /api/bookings/summary': errorResponse(500, 'INTERNAL', 'Something went wrong.') });

    expect(await screen.findByText('BK-000001', { exact: false })).toBeInTheDocument();
    expect(await screen.findByText(/cannot show the figures/i)).toBeInTheDocument();
  });
});

describe('generating the summary', () => {
  it('lays out the whole day: the orders, the money, the customers and the products', async () => {
    const user = open();
    await user.click(await screen.findByRole('button', { name: 'Generate summary' }));

    const dialog = await screen.findByRole('dialog', { name: /today’s summary/i });
    expect(dialog).toHaveTextContent('2 orders');
    expect(dialog).toHaveTextContent('1 waiting');
    expect(dialog).toHaveTextContent('1 confirmed');
    expect(dialog).toHaveTextContent(/total\s*Rs\s*3,500\.00/i);
    expect(dialog).toHaveTextContent(/cash received\s*Rs\s*1,200\.00/i);
    expect(dialog).toHaveTextContent(/left to pay\s*Rs\s*2,300\.00/i);

    const units = within(dialog).getByRole('list', { name: 'Units sold' });
    expect(within(units).getAllByRole('listitem').map((row) => row.textContent)).toEqual(['bag5', 'ctn3']);

    const customers = within(dialog).getByRole('list', { name: 'By customer' });
    expect(within(customers).getAllByRole('listitem').map((row) => row.textContent)).toEqual([
      expect.stringContaining('Ali Traders'),
      expect.stringContaining('Noor Kiryana'),
    ]);

    const products = within(dialog).getByRole('list', { name: 'By product' });
    expect(products).toHaveTextContent('5 bag');
    expect(products).toHaveTextContent('3 ctn');
  });

  it('says how many orders were left out because they fell through', async () => {
    const user = open();
    await user.click(await screen.findByRole('button', { name: 'Generate summary' }));

    expect(await screen.findByText(/1 order was turned down or ran out and is not counted/i)).toBeInTheDocument();
  });

  it('asks the server again, so it is the day as it stands now', async () => {
    const user = open();
    await screen.findByRole('button', { name: 'Generate summary' });
    const before = calls('GET /api/bookings/summary').length;

    await user.click(screen.getByRole('button', { name: 'Generate summary' }));

    await waitFor(() => expect(calls('GET /api/bookings/summary').length).toBeGreaterThan(before));
  });

  it('names a day that is not today by its date', async () => {
    // The server answers for the day that was asked for.
    const user = open({ 'GET /api/bookings/summary': dataResponse(dayFigures({ date: dayKey(-1) })) });
    await user.click(await screen.findByRole('button', { name: 'Yesterday' }));
    await user.click(await screen.findByRole('button', { name: 'Generate summary' }));

    expect(await screen.findByRole('dialog', { name: /^summary for/i })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: /today/i })).not.toBeInTheDocument();
  });
});
