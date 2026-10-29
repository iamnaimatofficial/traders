import { afterEach, describe, expect, it } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { staffUser } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, RouteMap } from '@/test/api-mock';
import { Toaster } from '@/components/ui/toaster';
import { clearToasts } from '@/lib/toast';
import { resetConnection } from './connectivity';
import { configureOutbox, outboxSnapshot, queueSale } from './outbox';
import { createMemoryStore } from './outbox-store';
import { OfflineSync } from './offline-sync';
import { ConnectionBanner, OutboxButton } from './outbox-panel';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
  resetConnection(true);
  clearToasts();
});

const staff = staffUser({ id: 'u1', name: 'Sara' });

const business = dataResponse({ id: 'b1', name: 'Naimat Traders', currency: 'PKR', defaultPaymentMethod: 'Cash', invoicePrefix: 'NT-' });

const invoice = (id: string, number: string) => ({ invoice: { id, invoiceNumber: number }, credit: {}, replayed: false });

async function withSavedSale(id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') {
  configureOutbox({ store: createMemoryStore() });
  await queueSale({
    payload: {
      customerId: 'c1',
      items: [{ productId: 'p1', quantity: '2', unitPrice: '100' }],
      discount: '0',
      paidAmount: '0',
      notes: null,
      clientRequestId: id,
    },
    summary: { customerName: 'Ali Traders', total: '200', lines: 1 },
    user: { id: staff.id, name: staff.name },
  });
}

function show(routes: RouteMap) {
  stub = stubFetch({ 'GET /api/auth/me': dataResponse(staff), 'GET /api/business': business, ...routes });
  renderWithProviders(
    <>
      <ConnectionBanner />
      <OutboxButton />
      <OfflineSync />
      <Toaster />
    </>,
    { user: staff },
  );
}

const posts = () => stub?.calls.filter((call) => call.key === 'POST /api/invoices') ?? [];

describe('OfflineSync', () => {
  it('sends a saved sale when the app opens online, and says which invoice it became', async () => {
    await withSavedSale();
    show({ 'POST /api/invoices': dataResponse(invoice('inv-1', 'NT-000245'), 201) });

    expect(await screen.findByText('1 saved sale synced')).toBeInTheDocument();
    expect(screen.getByText('NT-000245')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /view invoice/i })).toBeInTheDocument();
    expect(posts()).toHaveLength(1);
    expect(outboxSnapshot()[0]).toMatchObject({ status: 'synced', invoiceNumber: 'NT-000245' });
  });

  it('waits while offline, then sends as soon as the browser is back online', async () => {
    await withSavedSale();
    resetConnection(false);
    show({ 'POST /api/invoices': dataResponse(invoice('inv-1', 'NT-000246'), 201) });

    expect(await screen.findByText(/you are offline/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /1 saved sale waiting to sync/i })).toBeInTheDocument();
    expect(posts()).toHaveLength(0);

    act(() => {
      window.dispatchEvent(new Event('online'));
    });

    expect(await screen.findByText('1 saved sale synced')).toBeInTheDocument();
    expect(posts()).toHaveLength(1);
    await waitFor(() => expect(screen.queryByText(/you are offline/i)).not.toBeInTheDocument());
  });

  it('flags a sale the server refused, and Review opens the list with the reason and a retry', async () => {
    await withSavedSale();
    show({ 'POST /api/invoices': errorResponse(409, 'INSUFFICIENT_STOCK', 'Not enough stock for Basmati Rice 5kg.') });

    expect(await screen.findByText('1 sale could not be saved on the server')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /review/i }));

    expect(await screen.findByRole('dialog', { name: /saved sales/i })).toBeInTheDocument();
    expect(screen.getByText(/not saved: not enough stock for basmati rice 5kg/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
    expect(outboxSnapshot()[0]?.status).toBe('attention');
  });

  it('marks the server unreachable when the sale gets no answer, and keeps it waiting', async () => {
    await withSavedSale();
    show({
      'POST /api/invoices': () => {
        throw new TypeError('Failed to fetch');
      },
    });

    expect(await screen.findByText(/cannot reach the server. new sales are saved on this device/i)).toBeInTheDocument();
    expect(outboxSnapshot()[0]?.status).toBe('waiting');
  });
});
