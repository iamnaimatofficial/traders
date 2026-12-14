import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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

const area = (id: string, name: string) => ({ id, name, bookers: [{ id: 'b1', name: 'Bilal' }] });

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
    const user = open({
      'POST /api/bookings': { status: 201, body: { data: { id: 'bk1', number: 'BK-000001' } }, delay: 400 },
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
    await waitFor(() => expect(screen.getByRole('button', { name: /basmati rice/i })).toBeEnabled());
    expect(screen.getByRole('button', { name: /view order/i })).toHaveTextContent('0 items');
    expect(sent()).toHaveLength(1);
  });

  it('asks a booker with routes for a new customer’s area', async () => {
    const user = open({ 'POST /api/bookings': dataResponse({ id: 'bk1', number: 'BK-000001' }, 201) });
    await screen.findByRole('button', { name: /basmati rice/i });
    await user.click(screen.getByRole('button', { name: '+ New customer' }));
    await user.type(screen.getByLabelText(/shop or customer name/i), 'Noor Store');
    await addCartons(user, '1');
    await send(user);

    const dialog = screen.getByRole('dialog', { name: 'Order' });
    expect(within(dialog).getByText('Choose the new customer’s area.')).toBeInTheDocument();
    expect(sent()).toHaveLength(0);

    await user.click(within(dialog).getByRole('button', { name: /close/i }));
    await user.selectOptions(screen.getByLabelText(/^area/i), 'a2');
    await send(user);

    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]?.body).toMatchObject({ newCustomer: { name: 'Noor Store', areaId: 'a2', phone: null } });
    expect(sent()[0]?.body).not.toHaveProperty('customerId');
  });
});
