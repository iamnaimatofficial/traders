import { beforeEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@/lib/api';
import { createMemorySnapshots } from './outbox-store';
import type { SnapshotStore } from './outbox-store';
import { configureSnapshots, forgetSnapshots, loadSnapshots, setSnapshotOwner, snapshotSavedAt, withOfflineCopy } from './snapshots';
import { subtractQueuedSales } from './queued-stock';
import type { OutboxSale } from './outbox-store';
import type { ProductOption } from '@/features/stock/product-options';
import { activePaymentMethodsQueryKey, usePaymentMethodOptions } from '@/features/payment-methods/use-payment-methods';

let store: SnapshotStore;

beforeEach(() => {
  store = createMemorySnapshots();
  configureSnapshots(store);
});

const unreachable = () => Promise.reject(new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the server.'));

describe('device copies', () => {
  it('keeps a copy of each successful fetch, and serves it when the server cannot be reached', async () => {
    setSnapshotOwner('u1');
    await withOfflineCopy('customers', async () => [{ id: 'c1', name: 'Ali Traders' }]);

    await expect(withOfflineCopy('customers', unreachable)).resolves.toEqual([{ id: 'c1', name: 'Ali Traders' }]);
    expect((await store.load('u1:')).get('u1:customers')?.data).toEqual([{ id: 'c1', name: 'Ali Traders' }]);
  });

  it('still reports a real failure instead of hiding it behind the copy', async () => {
    setSnapshotOwner('u1');
    await withOfflineCopy('products', async () => ['p1']);

    await expect(withOfflineCopy('products', () => Promise.reject(new ApiError(500, 'INTERNAL', 'Boom')))).rejects.toMatchObject({ status: 500 });
    await expect(withOfflineCopy('products', () => Promise.reject(new ApiError(403, 'FORBIDDEN', 'No')))).rejects.toMatchObject({ status: 403 });
  });

  it('with no copy yet, a failure to connect is still a failure', async () => {
    setSnapshotOwner('u1');
    await expect(withOfflineCopy('products', unreachable)).rejects.toMatchObject({ status: 0 });
  });

  it("never hands one person's copy to another on the same device", async () => {
    setSnapshotOwner('booker');
    await withOfflineCopy('customers', async () => ['only my round']);

    setSnapshotOwner('cashier');
    await expect(withOfflineCopy('customers', unreachable)).rejects.toMatchObject({ status: 0 });
  });

  it('puts the copies into the query cache when the app opens, dated when they were taken', async () => {
    await store.save('u1:customers', { savedAt: 1_000, data: ['saved customers'] });
    await store.save('u1:products', { savedAt: 2_000, data: ['saved products'] });
    const client = new QueryClient();

    await loadSnapshots('u1', client, { customers: ['customers', 'options'], products: ['products', 'options'] });

    expect(client.getQueryData(['customers', 'options'])).toEqual(['saved customers']);
    expect(client.getQueryState(['products', 'options'])?.dataUpdatedAt).toBe(2_000);
    expect(snapshotSavedAt('customers')).toBe(1_000);
  });

  it('does not overwrite fresher data already fetched', async () => {
    await store.save('u1:products', { savedAt: 1_000, data: ['old'] });
    const client = new QueryClient();
    client.setQueryData(['products', 'options'], ['fresh'], { updatedAt: 5_000 });

    await loadSnapshots('u1', client, { products: ['products', 'options'] });

    expect(client.getQueryData(['products', 'options'])).toEqual(['fresh']);
  });

  it('removes a person’s copies when they sign out', async () => {
    setSnapshotOwner('u1');
    await withOfflineCopy('customers', async () => ['x']);
    await forgetSnapshots('u1');

    expect((await store.load('u1:')).size).toBe(0);
    setSnapshotOwner('u1');
    await expect(withOfflineCopy('customers', unreachable)).rejects.toMatchObject({ status: 0 });
  });
});

describe('payment method copies', () => {
  const optionsFrom = async (saved: unknown) => {
    await store.save('u1:paymentMethods', { savedAt: Date.now(), data: saved });
    const client = new QueryClient();
    await loadSnapshots('u1', client, { paymentMethods: activePaymentMethodsQueryKey });
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client }, children);
    const { result } = renderHook(() => usePaymentMethodOptions(), { wrapper });
    await waitFor(() => expect(result.current.isReady).toBe(true));
    return result.current.options;
  };

  it('reads a payment-method snapshot saved as a list of names', async () => {
    // The shape this device saved before methods carried their cash flag.
    expect(await optionsFrom(['Cash', 'Bank'])).toEqual([
      { name: 'Cash', isCash: true },
      { name: 'Bank', isCash: false },
    ]);
  });

  it('reads a snapshot saved with each method’s cash flag as it is', async () => {
    const saved = [
      { name: 'Cash', isCash: true },
      { name: 'Cheque', isCash: false },
      { name: 'Till float', isCash: true },
    ];
    expect(await optionsFrom(saved)).toEqual(saved);
  });

  it('keeps a copy of the active bank accounts like the other device copies', async () => {
    setSnapshotOwner('u1');
    await withOfflineCopy('bankAccounts', async () => [{ id: 'a1', bankName: 'Meezan Bank' }]);

    await expect(withOfflineCopy('bankAccounts', unreachable)).resolves.toEqual([{ id: 'a1', bankName: 'Meezan Bank' }]);
    expect((await store.load('u1:')).get('u1:bankAccounts')?.data).toEqual([{ id: 'a1', bankName: 'Meezan Bank' }]);
  });
});

describe('stock while sales wait to sync', () => {
  const rice = {
    id: 'rice',
    name: 'Rice 5kg',
    sku: 'R',
    baseUnitId: 'bag',
    unit: 'bag',
    units: [{ id: 'pu', unitId: 'ctn', unitName: 'ctn', conversion: '10', sellingPrice: '1200', barcode: null }],
    currentStock: '100',
    sellingPrice: '125',
    barcode: null,
    imagePath: null,
  } as unknown as ProductOption;

  const sale = (status: OutboxSale['status'], items: OutboxSale['payload']['items']) =>
    ({ status, payload: { items } }) as OutboxSale;

  it('takes off what has been sold here and not sent, in base units', () => {
    const [after] = subtractQueuedSales(
      [rice],
      [
        sale('waiting', [{ productId: 'rice', quantity: '3', unitPrice: '125' }]),
        sale('sending', [{ productId: 'rice', unitId: 'ctn', quantity: '2', unitPrice: '1200' }]),
      ],
    );
    // 100 − 3 bags − 2 cartons of 10
    expect(after?.currentStock).toBe('77');
  });

  it('ignores sales already synced (the server count includes them) and those set aside', () => {
    const [after] = subtractQueuedSales(
      [rice],
      [sale('synced', [{ productId: 'rice', quantity: '5', unitPrice: '1' }]), sale('attention', [{ productId: 'rice', quantity: '5', unitPrice: '1' }])],
    );
    expect(after?.currentStock).toBe('100');
  });
});
