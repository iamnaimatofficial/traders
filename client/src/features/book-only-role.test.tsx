import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppRoutes } from '@/app/routes';
import { renderWithProviders } from '@/test/render';
import { orderBooker } from '@/test/session';
import { dataResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, RouteMap, StubResponse } from '@/test/api-mock';
import { PERMISSIONS } from '@/features/auth/permissions';
import { resetConnection } from '@/features/offline/connectivity';
import { configureOutbox, outboxSnapshot, queueBooking } from '@/features/offline/outbox';
import { createMemorySnapshots, createMemoryStore } from '@/features/offline/outbox-store';
import { configureSnapshots } from '@/features/offline/snapshots';

/**
 * A role with one box ticked, "book orders": whoever holds it gets the Book
 * order screen and their own orders, and is never shown a refusal.
 */

const bookOnly = orderBooker({ id: 'b9', name: 'Kashif', permissions: [PERMISSIONS.ORDERS_BOOK] });

const page = (rows: unknown[]): StubResponse => ({
  status: 200,
  body: { data: rows, meta: { total: rows.length, page: 1, pageSize: 25, pageCount: 1 } },
});

const order = (number: string, extra: Record<string, unknown> = {}) => ({
  id: number,
  number,
  state: 'PENDING',
  customerName: `Shop ${number}`,
  bookedAt: '2026-08-01T09:00:00.000Z',
  expiresAt: '2030-01-01T00:00:00.000Z',
  total: '200',
  itemCount: 1,
  rejectReason: null,
  invoiceId: null,
  invoiceNumber: null,
  invoiceStatus: null,
  ...extra,
});

const routes = (extra: RouteMap = {}): RouteMap => ({
  'GET /api/auth/me': dataResponse(bookOnly),
  'GET /api/business': dataResponse({ id: 'b', name: 'Naimat Traders', currency: 'PKR' }),
  'GET /api/products': page([]),
  'GET /api/customers': page([]),
  'GET /api/recovery-areas': page([]),
  'GET /api/bookings': page([]),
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

const open = (route: string, extra: RouteMap = {}) => {
  stub = stubFetch(routes(extra));
  renderWithProviders(<AppRoutes />, { route, user: bookOnly });
  return userEvent.setup();
};

const card = async (name: string) => (await screen.findByText(name)).closest('div.grid') as HTMLElement;

describe('a role that may only book orders', () => {
  it('lands on Book order, not on a refusal', async () => {
    open('/');

    expect(await screen.findByRole('heading', { level: 1, name: 'Book order' })).toBeInTheDocument();
    expect(screen.queryByText('Access restricted')).not.toBeInTheDocument();
  });

  it('is offered Book order and no other screen', async () => {
    open('/order-booking');
    await screen.findByRole('heading', { level: 1, name: 'Book order' });

    expect(screen.queryAllByRole('link', { name: 'Book order' }).length).toBeGreaterThan(0);
    for (const name of ['Dashboard', 'Customers', 'Products', 'Stock', 'Sales invoices', 'Reports']) {
      expect(screen.queryByRole('link', { name })).not.toBeInTheDocument();
    }
  });

  it('sees which of their orders became a sale, without a link they cannot open', async () => {
    open('/order-booking?tab=mine', {
      'GET /api/bookings': page([
        order('BK-1', { state: 'APPROVED', invoiceId: 'i1', invoiceNumber: 'INV-000007', invoiceStatus: 'CONFIRMED' }),
      ]),
    });

    expect(await screen.findByText('INV-000007')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'INV-000007' })).not.toBeInTheDocument();
  });

  it('may delete an order that is not a sale, and only those', async () => {
    open('/order-booking?tab=mine', {
      'GET /api/bookings': page([
        order('BK-1'),
        order('BK-2', { state: 'REJECTED', rejectReason: 'Shop closed' }),
        order('BK-3', { state: 'EXPIRED' }),
        order('BK-4', { state: 'APPROVED', invoiceId: 'i4', invoiceNumber: 'INV-4', invoiceStatus: 'CONFIRMED' }),
        order('BK-5', { state: 'APPROVED', invoiceId: 'i5', invoiceNumber: 'DRAFT-5', invoiceStatus: 'DRAFT' }),
      ]),
    });
    await screen.findByText('Shop BK-1');

    for (const number of ['BK-1', 'BK-2', 'BK-3']) {
      expect(screen.getByRole('button', { name: `Delete ${number}` })).toBeInTheDocument();
    }
    for (const number of ['BK-4', 'BK-5']) {
      expect(screen.queryByRole('button', { name: `Delete ${number}` })).not.toBeInTheDocument();
    }
  });

  it('may delete an order that has not left the phone yet', async () => {
    await queueBooking({
      payload: {
        clientRequestId: 'offline-1',
        customerId: 'c1',
        items: [{ productId: 'p1', quantity: '2', unitPrice: '100' }],
        discount: '0',
        notes: null,
      },
      summary: { customerName: 'Waiting Traders', total: '200.00', lines: 1 },
      user: { id: bookOnly.id, name: bookOnly.name },
    });
    // No signal: the order cannot be sent while the booker is looking at it.
    const user = open('/order-booking?tab=mine', { 'POST /api/bookings': { status: 503, body: {} } });
    const saved = await card('Waiting Traders');

    await user.click(within(saved).getByRole('button', { name: 'Delete' }));
    await user.click(within(saved).getByRole('button', { name: 'Yes, delete it' }));

    await waitFor(() => expect(outboxSnapshot()).toHaveLength(0));
  });
});
