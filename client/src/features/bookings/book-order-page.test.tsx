import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, onlineManager } from '@tanstack/react-query';
import { renderWithProviders } from '@/test/render';
import { orderBooker } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, RouteMap, StubResponse } from '@/test/api-mock';
import { resetConnection } from '@/features/offline/connectivity';
import { configureOutbox, outboxSnapshot } from '@/features/offline/outbox';
import { createMemorySnapshots, createMemoryStore } from '@/features/offline/outbox-store';
import { configureSnapshots, loadSnapshots } from '@/features/offline/snapshots';
import { BookOrderPage } from './book-order-page';

const booker = orderBooker({ id: 'b1', name: 'Bilal' });
const CUSTOMER_ID = '11111111-1111-4111-8111-111111111111';
const RICE_ID = '55555555-5555-4555-8555-555555555555';
const BAG = '77777777-7777-4777-8777-777777777777';
const CTN = '88888888-8888-4888-8888-888888888888';

const page = (rows: unknown[]): StubResponse => ({
  status: 200,
  body: { data: rows, meta: { total: rows.length, page: 1, pageSize: 100, pageCount: 1 } },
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

const area = (id: string, name: string, routeDay?: string) => ({
  id,
  name,
  routeDay,
  bookers: [{ id: 'b1', name: 'Bilal' }],
});

const routes = (extra: RouteMap = {}): RouteMap => ({
  'GET /api/business': dataResponse({ id: 'b', currency: 'PKR' }),
  'GET /api/products': page([rice]),
  'GET /api/customers': page([{ id: CUSTOMER_ID, name: 'Ali Traders', phone: '03001234567', address: null, creditLimit: null }]),
  'GET /api/recovery-areas': page([area('a1', 'North'), area('a2', 'South')]),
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
  renderWithProviders(<BookOrderPage />, { route: '/order-booking', user: booker });
  return userEvent.setup();
};

type User = ReturnType<typeof userEvent.setup>;

const addCartons = async (user: User, quantity: string) => {
  await user.click(await screen.findByRole('button', { name: /basmati rice/i }));
  const sheet = screen.getByRole('dialog', { name: 'Basmati Rice 5kg' });
  await user.click(within(sheet).getByRole('button', { name: /^ctn/i }));
  const field = within(sheet).getByRole('textbox', { name: 'Quantity' });
  await user.clear(field);
  await user.type(field, quantity);
  await user.click(within(sheet).getByRole('button', { name: 'Add to order' }));
};

const chooseCustomer = async (user: User) => {
  await user.click(screen.getByRole('combobox', { name: /customer/i }));
  await user.click(await screen.findByRole('option', { name: /ali traders/i }));
};

const send = async (user: User) => {
  await user.click(screen.getByRole('button', { name: /view order/i }));
  await user.click(within(screen.getByRole('dialog', { name: 'Order' })).getByRole('button', { name: 'Send order' }));
};

const sent = () => stub!.calls.filter((call) => call.key === 'POST /api/bookings');

/** A till-sized screen, where the order sits beside the products. */
const wideScreen = () =>
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) =>
      ({ matches: true, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as MediaQueryList,
  );

describe('booking an order', () => {
  it('sends the chosen unit at its list price, with no payment', async () => {
    const user = open({ 'POST /api/bookings': dataResponse({ id: 'bk1', number: 'BK-000001' }, 201) });
    await screen.findByRole('button', { name: /basmati rice/i });
    await chooseCustomer(user);
    await addCartons(user, '2');
    await send(user);

    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]?.body).toMatchObject({
      customerId: CUSTOMER_ID,
      items: [{ productId: RICE_ID, unitId: CTN, quantity: '2', unitPrice: '1200', discountValue: '0' }],
      discount: '0',
    });
    expect(sent()[0]?.body).toHaveProperty('clientRequestId', expect.any(String));
    expect(sent()[0]?.body).not.toHaveProperty('paidAmount');
    // A sent order leaves an empty one behind.
    await waitFor(() => expect(screen.getByRole('button', { name: /view order/i })).toBeDisabled());
  });

  it('sends the cash received with the order and shows what is left to pay', async () => {
    const user = open({ 'POST /api/bookings': dataResponse({ id: 'bk1', number: 'BK-000001' }, 201) });
    await screen.findByRole('button', { name: /basmati rice/i });
    await chooseCustomer(user);
    await addCartons(user, '2');
    await user.click(screen.getByRole('button', { name: /view order/i }));
    const dialog = screen.getByRole('dialog', { name: 'Order' });

    await user.type(within(dialog).getByRole('textbox', { name: 'Cash received' }), '500');
    expect(within(dialog).getByText('Left to pay').parentElement).toHaveTextContent('1,900.00');
    await user.click(within(dialog).getByRole('button', { name: 'Send order' }));

    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]?.body).toMatchObject({ cashReceived: '500' });
  });

  it('sends 0 cash when none was taken', async () => {
    const user = open({ 'POST /api/bookings': dataResponse({ id: 'bk1', number: 'BK-000001' }, 201) });
    await screen.findByRole('button', { name: /basmati rice/i });
    await chooseCustomer(user);
    await addCartons(user, '1');
    await send(user);

    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]?.body).toMatchObject({ cashReceived: '0' });
  });

  it('will not send cash above what the order comes to', async () => {
    const user = open({ 'POST /api/bookings': dataResponse({ id: 'bk1', number: 'BK-000001' }, 201) });
    await screen.findByRole('button', { name: /basmati rice/i });
    await chooseCustomer(user);
    await addCartons(user, '1');
    await user.click(screen.getByRole('button', { name: /view order/i }));
    const dialog = screen.getByRole('dialog', { name: 'Order' });

    await user.type(within(dialog).getByRole('textbox', { name: 'Cash received' }), '5000');
    await user.click(within(dialog).getByRole('button', { name: 'Send order' }));

    expect(await within(dialog).findByText('Cash received is more than the order total.')).toBeInTheDocument();
    expect(sent()).toHaveLength(0);
  });

  it('offers no way to type a price', async () => {
    const user = open();
    await user.click(await screen.findByRole('button', { name: /basmati rice/i }));
    const sheet = screen.getByRole('dialog', { name: 'Basmati Rice 5kg' });
    expect(within(sheet).queryByRole('textbox', { name: /price/i })).not.toBeInTheDocument();
  });

  it('keeps the order on the phone when the server cannot be reached', async () => {
    const user = open({
      'POST /api/bookings': () => {
        throw new TypeError('Failed to fetch');
      },
    });
    await screen.findByRole('button', { name: /basmati rice/i });
    await chooseCustomer(user);
    await addCartons(user, '1');
    await send(user);

    await waitFor(() => expect(outboxSnapshot()).toHaveLength(1));
    expect(outboxSnapshot()[0]).toMatchObject({
      kind: 'booking',
      status: 'waiting',
      userId: 'b1',
      summary: { customerName: 'Ali Traders', total: '1200.00', lines: 1 },
    });
  });

  it('keeps the order and says why when the server refuses it', async () => {
    const user = open({
      'POST /api/bookings': errorResponse(422, 'UNPROCESSABLE', 'That customer is not on your routes.'),
    });
    await screen.findByRole('button', { name: /basmati rice/i });
    await chooseCustomer(user);
    await addCartons(user, '1');
    await send(user);

    const dialog = screen.getByRole('dialog', { name: 'Order' });
    expect(await within(dialog).findByText('That customer is not on your routes.')).toBeInTheDocument();
    expect(within(dialog).getByText('Basmati Rice 5kg')).toBeInTheDocument();
    expect(outboxSnapshot()).toHaveLength(0);
  });

  // Device copies are put in the query cache at app open and dropped from it a few
  // minutes later; the page has to reach for them again with no connection.
  it('opens from the copies on the phone with no connection, long after the app did', async () => {
    const snapshots = createMemorySnapshots();
    const savedAt = Date.now();
    await snapshots.save('b1:products', { savedAt, data: [rice] });
    await snapshots.save('b1:customers', { savedAt, data: [{ id: CUSTOMER_ID, name: 'Ali Traders' }] });
    await snapshots.save('b1:business', { savedAt, data: { id: 'b', currency: 'PKR' } });
    await snapshots.save('b1:areas', { savedAt, data: [] });
    configureSnapshots(snapshots);
    await loadSnapshots('b1', new QueryClient(), {});
    resetConnection(false);
    onlineManager.setOnline(false);
    try {
      const gone = (): StubResponse => {
        throw new TypeError('Failed to fetch');
      };
      open({ 'GET /api/business': gone, 'GET /api/products': gone, 'GET /api/customers': gone, 'GET /api/recovery-areas': gone });
      expect(await screen.findByRole('button', { name: /basmati rice/i })).toBeInTheDocument();
    } finally {
      onlineManager.setOnline(true);
    }
  });

  // A send can take many seconds on a weak signal. Anything added in that time
  // was in neither the order sent nor the one left behind.
  it('cannot be changed while it is being sent, even after looking at My bookings', async () => {
    // Answered when the test says so: two tab clicks can outlast any delay on a slow machine.
    let answer = () => {};
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const user = open({
      'POST /api/bookings': { status: 201, body: { data: { id: 'bk1', number: 'BK-000001' } }, until: held },
      'GET /api/bookings': page([]),
    });
    await screen.findByRole('button', { name: /basmati rice/i });
    await chooseCustomer(user);
    await addCartons(user, '1');
    await send(user);

    await user.click(screen.getByRole('tab', { name: 'My bookings' }));
    await user.click(screen.getByRole('tab', { name: 'New order' }));
    expect(screen.getByRole('button', { name: /basmati rice/i })).toBeDisabled();

    // Once it has gone, the form in front of the booker is the empty one.
    answer();
    await waitFor(() => expect(screen.getByRole('button', { name: /basmati rice/i })).toBeEnabled());
    expect(screen.getByRole('button', { name: /view order/i })).toHaveTextContent('0 items');
    expect(sent()).toHaveLength(1);
  });

  it('asks a booker with routes for a new customer’s area', async () => {
    const user = open({ 'POST /api/bookings': dataResponse({ id: 'bk1', number: 'BK-000001' }, 201) });
    await screen.findByRole('button', { name: /basmati rice/i });
    await user.click(screen.getByRole('button', { name: '+ New customer' }));
    const sheet = () => screen.getByRole('dialog', { name: 'New customer' });
    await user.type(within(sheet()).getByLabelText(/shop or customer name/i), 'Noor Store');
    await user.click(within(sheet()).getByRole('button', { name: 'Done' }));
    expect(screen.getByText('Noor Store')).toBeInTheDocument();
    await addCartons(user, '1');
    await send(user);

    const dialog = screen.getByRole('dialog', { name: 'Order' });
    expect(within(dialog).getByText('Choose the new customer’s area.')).toBeInTheDocument();
    expect(sent()).toHaveLength(0);

    await user.click(within(dialog).getByRole('button', { name: /close/i }));
    await user.click(screen.getByRole('button', { name: 'Edit new customer' }));
    await user.selectOptions(within(sheet()).getByLabelText(/^area/i), 'a2');
    await user.click(within(sheet()).getByRole('button', { name: 'Done' }));
    await send(user);

    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]?.body).toMatchObject({ newCustomer: { name: 'Noor Store', areaId: 'a2', phone: null } });
    expect(sent()[0]?.body).not.toHaveProperty('customerId');
  });

  it('goes back to the list of customers when a new one was opened by mistake', async () => {
    const user = open();
    await screen.findByRole('button', { name: /basmati rice/i });

    await user.click(screen.getByRole('button', { name: '+ New customer' }));
    await user.click(within(screen.getByRole('dialog', { name: 'New customer' })).getByRole('button', { name: 'Done' }));

    expect(screen.getByRole('combobox', { name: /customer/i })).toBeInTheDocument();
  });

  // The till layout: the products and the order's lines scroll, the button does not.
  it('keeps Send order in place while the products and the order scroll', async () => {
    wideScreen();
    const user = open();
    await addCartons(user, '1');

    const send = screen.getByRole('button', { name: 'Send order' });
    expect(send.closest('[data-scroll]')).toBeNull();
    expect(screen.getByRole('button', { name: /remove basmati rice/i }).closest('[data-scroll]')).not.toBeNull();
    expect(screen.getByRole('button', { name: /^basmati rice 5kg/i }).closest('[data-scroll]')).not.toBeNull();
  });

  it('shows the discount and total beside Send order', async () => {
    const user = open();
    await addCartons(user, '2');
    await user.click(screen.getByRole('button', { name: /view order/i }));
    const dialog = screen.getByRole('dialog', { name: 'Order' });
    await user.type(within(dialog).getByRole('textbox', { name: 'Order discount' }), '100');

    const footer = within(dialog).getByRole('button', { name: 'Send order' }).closest('[data-order-footer]') as HTMLElement;
    expect(footer).toHaveTextContent('2,300.00');
    expect(within(footer).getByRole('textbox', { name: 'Order discount' })).toHaveValue('100');
  });

  it('empties the order only on a second tap', async () => {
    const user = open();
    await addCartons(user, '1');
    await user.click(screen.getByRole('button', { name: /view order/i }));
    const dialog = screen.getByRole('dialog', { name: 'Order' });

    await user.click(within(dialog).getByRole('button', { name: 'Clear' }));
    expect(within(dialog).getByText('Basmati Rice 5kg')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Clear all?' }));
    expect(within(dialog).queryByText('Basmati Rice 5kg')).not.toBeInTheDocument();
  });
});

// A booker walks a different round each day, so a shop opened on the round is
// most likely on the one they are walking. A starting point, never a decision.
describe('the round a new customer starts on', () => {
  const MONDAY = new Date(2026, 11, 14, 10, 0, 0);
  const TUESDAY = new Date(2026, 11, 15, 10, 0, 0);
  const WEDNESDAY = new Date(2026, 11, 16, 10, 0, 0);

  const week = {
    'GET /api/recovery-areas': page([area('a1', 'North', 'MONDAY'), area('a2', 'South', 'TUESDAY'), area('a3', 'East', 'FRIDAY')]),
  };

  afterEach(() => vi.useRealTimers());

  const startNewCustomer = async (today: Date, extra: RouteMap = week) => {
    // Only the clock: the page's own timers must keep running.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(today);
    const user = open(extra);
    await screen.findByRole('button', { name: /basmati rice/i });
    await user.click(screen.getByRole('button', { name: '+ New customer' }));
    const sheet = screen.getByRole('dialog', { name: 'New customer' });
    return { user, sheet, area: within(sheet).getByLabelText(/^area/i) };
  };

  it('is the round walked today', async () => {
    const { area: field } = await startNewCustomer(MONDAY);
    expect(field).toHaveValue('a1');
  });

  it('is another round on another day', async () => {
    const { area: field } = await startNewCustomer(TUESDAY);
    expect(field).toHaveValue('a2');
  });

  it('is left to be chosen on a day with no round', async () => {
    const { area: field } = await startNewCustomer(WEDNESDAY);
    expect(field).toHaveValue('');
  });

  it('is left to be chosen when two rounds are walked on the day', async () => {
    const { area: field } = await startNewCustomer(MONDAY, {
      'GET /api/recovery-areas': page([area('a1', 'North', 'MONDAY'), area('a4', 'West', 'MONDAY'), area('a2', 'South', 'TUESDAY')]),
    });
    expect(field).toHaveValue('');
  });

  it('can be changed, and the choice is what is sent', async () => {
    const { user, sheet, area: field } = await startNewCustomer(MONDAY, {
      ...week,
      'POST /api/bookings': dataResponse({ id: 'bk1', number: 'BK-000001' }, 201),
    });
    expect(field).toHaveValue('a1');

    await user.type(within(sheet).getByLabelText(/shop or customer name/i), 'Noor Store');
    await user.selectOptions(field, 'a3');
    await user.click(within(sheet).getByRole('button', { name: 'Done' }));
    await addCartons(user, '1');
    await send(user);

    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]?.body).toMatchObject({ newCustomer: { name: 'Noor Store', areaId: 'a3' } });
  });

  it('is not guessed for a booker whose rounds are not on the list', async () => {
    // Somebody with no rounds of their own can open a shop anywhere, so there is no "their" day.
    const { area: field } = await startNewCustomer(MONDAY, {
      'GET /api/recovery-areas': page([{ id: 'a1', name: 'North', routeDay: 'MONDAY', bookers: [] }]),
    });
    expect(field).toHaveValue('');
  });
});
