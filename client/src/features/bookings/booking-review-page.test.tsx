import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { renderWithProviders } from '@/test/render';
import { staffUser } from '@/test/session';
import { dataResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, RouteMap, StubResponse } from '@/test/api-mock';
import { BookingReviewPage } from './booking-review-page';
import { bookingQueryKey } from './bookings.api';
import type { BookingDetail } from './bookings.api';

const CUSTOMER_ID = '11111111-1111-4111-8111-111111111111';
const RICE_ID = '55555555-5555-4555-8555-555555555555';
const BAG = '77777777-7777-4777-8777-777777777777';

const page = (rows: unknown[]): StubResponse => ({
  status: 200,
  body: { data: rows, meta: { total: rows.length, page: 1, pageSize: 100, pageCount: 1 } },
});

const line = {
  productId: RICE_ID,
  productName: 'Basmati Rice 5kg',
  unitId: BAG,
  unitName: 'bag',
  conversion: '1',
  quantity: '2',
  unitPrice: '500',
  discountType: 'AMOUNT' as const,
  discountValue: '0',
  discount: '0',
  lineTotal: '1000',
  listPrice: '500',
  inStock: '100',
  productActive: true,
  unitActive: true,
  imagePath: null,
};

const booking = (overrides: Partial<BookingDetail> = {}): BookingDetail => ({
  id: 'bk1',
  number: 'BK-000001',
  state: 'PENDING',
  bookerId: 'b1',
  bookerName: 'Bilal',
  creditedBookerId: 'b1',
  creditedBookerName: 'Bilal',
  creditedBookerCanBook: true,
  customerId: CUSTOMER_ID,
  customerName: 'Ali Traders',
  customerActive: true,
  newCustomer: null,
  subtotal: '1000',
  itemDiscount: '0',
  discount: '0',
  total: '1000',
  cashReceived: '0',
  notes: null,
  bookedAt: '2026-12-14T05:00:00.000Z',
  receivedAt: '2026-12-14T05:00:00.000Z',
  updatedAt: '2026-12-14T05:00:00.000Z',
  expiresAt: '2099-01-01T00:00:00.000Z',
  closedAt: null,
  closedByName: null,
  rejectReason: null,
  invoiceId: null,
  invoiceNumber: null,
  invoiceStatus: null,
  bookerEditedAt: null,
  itemCount: 1,
  items: [line],
  ...overrides,
});

const newShop = () =>
  booking({
    customerId: null,
    customerName: 'Noor Store',
    newCustomer: { name: 'Noor Store', phone: '0300 765 4321', address: null, areaId: null, areaName: null },
  });

const routes = (record: BookingDetail, extra: RouteMap = {}): RouteMap => ({
  'GET /api/bookings/bk1': dataResponse(record),
  'GET /api/business': dataResponse({ id: 'b', currency: 'PKR', defaultPaymentMethod: 'Cash' }),
  'GET /api/products': page([
    {
      id: RICE_ID,
      name: 'Basmati Rice 5kg',
      sku: 'RICE-5KG',
      barcode: null,
      baseUnitId: BAG,
      unit: 'bag',
      units: [],
      currentStock: '100',
      sellingPrice: '500',
      imagePath: null,
    },
  ]),
  'GET /api/customers': page([{ id: CUSTOMER_ID, name: 'Ali Traders', phone: '03001234567', address: null, creditLimit: null }]),
  [`GET /api/invoices/customer-credit/${CUSTOMER_ID}`]: dataResponse({ creditLimit: null, currentBalance: '0' }),
  'GET /api/payment-methods': page([{ id: 'm1', name: 'Cash', active: true, countsAsCash: true }]),
  'GET /api/bank-accounts': dataResponse([]),
  'GET /api/bookings': page([]),
  'POST /api/bookings/bk1/approve': dataResponse({ booking: record, invoiceId: 'inv1', invoiceNumber: 'SI-000001' }),
  ...extra,
});

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const open = (record: BookingDetail, extra: RouteMap = {}) => {
  stub = stubFetch(routes(record, extra));
  const view = renderWithProviders(
    <Routes>
      <Route path="/bookings/:id" element={<BookingReviewPage />} />
      <Route path="/bookings" element={<p>The list</p>} />
      <Route path="/sales-invoices/:id" element={<p>The invoice</p>} />
    </Routes>,
    { route: '/bookings/bk1', user: staffUser() },
  );
  return Object.assign(userEvent.setup(), { queryClient: view.queryClient });
};

const writes = () => stub!.calls.filter((call) => !call.key.startsWith('GET '));

describe('checking a booked order', () => {
  it('saves what was changed, then confirms it with the money taken', async () => {
    const user = open(booking(), { 'PATCH /api/bookings/bk1': dataResponse(booking({ total: '1500' })) });
    const quantity = await screen.findByRole('textbox', { name: 'Quantity' });
    await user.clear(quantity);
    await user.type(quantity, '3');
    await user.type(screen.getByRole('textbox', { name: 'Amount paid' }), '500');
    await user.click(screen.getByRole('button', { name: 'Confirm sale' }));

    expect(await screen.findByText('The invoice')).toBeInTheDocument();
    expect(writes().map((call) => call.key)).toEqual(['PATCH /api/bookings/bk1', 'POST /api/bookings/bk1/approve']);
    expect(writes()[0]?.body).toMatchObject({ items: [{ productId: RICE_ID, quantity: '3', unitPrice: '500' }] });
    expect(writes()[1]?.body).toMatchObject({ mode: 'confirm', paidAmount: '500', paymentMethod: 'Cash' });
  });

  it('says which version of the order it is writing over', async () => {
    const user = open(booking(), {
      'PATCH /api/bookings/bk1': dataResponse(booking({ updatedAt: '2026-12-14T06:00:00.000Z' })),
    });
    const quantity = await screen.findByRole('textbox', { name: 'Quantity' });
    await user.clear(quantity);
    await user.type(quantity, '3');
    await user.click(screen.getByRole('button', { name: 'Confirm sale' }));

    expect(await screen.findByText('The invoice')).toBeInTheDocument();
    expect(writes()[0]?.body).toMatchObject({ expectedUpdatedAt: '2026-12-14T05:00:00.000Z' });
    expect(writes()[1]?.body).toMatchObject({ expectedUpdatedAt: '2026-12-14T06:00:00.000Z' });
  });

  // Somebody else saved while this one was open: their figures must be seen
  // before anything is approved, and never quietly written back over.
  it('shows somebody else’s change before writing anything', async () => {
    const user = open(booking());
    await screen.findByRole('textbox', { name: 'Quantity' });
    user.queryClient.setQueryData(
      bookingQueryKey('bk1'),
      booking({ updatedAt: '2026-12-14T06:00:00.000Z', items: [{ ...line, quantity: '9' }] }),
    );

    await user.click(await screen.findByRole('button', { name: 'Load their changes' }));
    expect(screen.getByRole('textbox', { name: 'Quantity' })).toHaveValue('9');
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    expect(writes()).toHaveLength(0);
  });

  it('starts the amount paid at the cash the order booker took, which the office can change', async () => {
    const user = open(booking({ cashReceived: '400' }));
    const paid = await screen.findByRole('textbox', { name: 'Amount paid' });

    expect(paid).toHaveValue('400');
    expect(screen.getByText(/the order booker took/i)).toHaveTextContent('400.00');
    await user.clear(paid);
    await user.type(paid, '300');
    await user.click(screen.getByRole('button', { name: 'Confirm sale' }));

    expect(await screen.findByText('The invoice')).toBeInTheDocument();
    expect(writes()[0]?.body).toMatchObject({ mode: 'confirm', paidAmount: '300' });
  });

  it('leaves the amount paid empty when the booker took no cash', async () => {
    open(booking());

    expect(await screen.findByRole('textbox', { name: 'Amount paid' })).toHaveValue('');
    expect(screen.queryByText(/the order booker took/i)).not.toBeInTheDocument();
  });

  it('says the order booker edited the order when it changed while the office had it open', async () => {
    const user = open(booking());
    await screen.findByRole('textbox', { name: 'Quantity' });
    user.queryClient.setQueryData(
      bookingQueryKey('bk1'),
      booking({ updatedAt: '2026-12-14T06:00:00.000Z', bookerEditedAt: '2026-12-14T06:00:00.000Z' }),
    );

    expect(await screen.findByText(/the order booker edited this order/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Load their changes' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm sale' })).toBeDisabled();
  });

  it('takes no payment with a draft', async () => {
    const user = open(booking());
    await user.type(await screen.findByRole('textbox', { name: 'Amount paid' }), '500');
    await user.click(screen.getByRole('button', { name: 'Save as draft' }));
    expect(screen.getByText(/a draft takes no payment/i)).toBeInTheDocument();
    expect(writes()).toHaveLength(0);

    await user.clear(screen.getByRole('textbox', { name: 'Amount paid' }));
    await user.click(screen.getByRole('button', { name: 'Save as draft' }));
    expect(await screen.findByText('The invoice')).toBeInTheDocument();
    expect(writes()[0]?.body).toEqual({ mode: 'draft', expectedUpdatedAt: '2026-12-14T05:00:00.000Z' });
  });

  it('will not confirm a new shop until a customer is chosen for it', async () => {
    const user = open(newShop(), {
      'PATCH /api/bookings/bk1': dataResponse(booking()),
    });
    expect(await screen.findByRole('button', { name: 'Confirm sale' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Register customer' })).toBeInTheDocument();

    await user.click(screen.getByRole('combobox', { name: /existing customer/i }));
    await user.click(await screen.findByRole('option', { name: /ali traders/i }));
    await user.click(screen.getByRole('button', { name: 'Confirm sale' }));

    expect(await screen.findByText('The invoice')).toBeInTheDocument();
    expect(writes()[0]?.body).toEqual({ customerId: CUSTOMER_ID, expectedUpdatedAt: '2026-12-14T05:00:00.000Z' });
  });

  it('rejects with the reason the booker will read', async () => {
    const user = open(booking(), { 'POST /api/bookings/bk1/reject': dataResponse(booking({ state: 'REJECTED' })) });
    await user.click(await screen.findByRole('button', { name: 'Reject order' }));
    const dialog = screen.getByRole('dialog', { name: /reject order/i });
    await user.type(within(dialog).getByRole('textbox', { name: /reason/i }), 'Shop closed');
    await user.click(within(dialog).getByRole('button', { name: 'Reject' }));

    expect(await screen.findByText('The list')).toBeInTheDocument();
    expect(writes()[0]?.body).toEqual({ reason: 'Shop closed' });
  });

  it('offers nothing to do with an expired order', async () => {
    open(booking({ state: 'EXPIRED' }));
    await screen.findByText(/nobody dealt with this order in time/i);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Confirm sale' })).not.toBeInTheDocument());
  });
});
