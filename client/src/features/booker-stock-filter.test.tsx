import { afterEach, describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { orderBooker, staffUser } from '@/test/session';
import { dataResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, StubResponse } from '@/test/api-mock';
import { ProductBrowser } from '@/features/bookings/product-browser';
import { ProductsPage } from '@/features/products/products-page';
import type { ProductOption } from '@/features/stock/product-options';

/**
 * An order booker is shown what can be sold today: active products with stock.
 * Whoever manages the catalogue still sees the lot, to restock it.
 */

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
  localStorage.clear();
});

const GRAINS = { id: '44444444-4444-4444-8444-444444444444', name: 'Grains', active: true };
const OILS = { id: '66666666-6666-4666-8666-666666666666', name: 'Oils', active: true };

function product(name: string, currentStock: string, category = GRAINS): ProductOption {
  return {
    id: name,
    name,
    sku: name.toUpperCase(),
    barcode: null,
    unit: 'bag',
    units: [],
    currentStock,
    sellingPrice: '100',
    imagePath: null,
    category,
  } as unknown as ProductOption;
}

describe('the booking product picker', () => {
  const products = [
    product('Basmati Rice', '12'),
    product('Sold Out Flour', '0', OILS),
    product('Oversold Sugar', '-3'),
  ];

  it.each(['Grid', 'Table'])('leaves out what has no stock, in the %s', async (view) => {
    renderWithProviders(<ProductBrowser products={products} currency="PKR" onPick={() => {}} inOrder={new Map()} />, {
      withSession: false,
    });
    await userEvent.click(screen.getByRole('button', { name: view }));

    expect(screen.getByText('Basmati Rice')).toBeInTheDocument();
    expect(screen.queryByText('Sold Out Flour')).not.toBeInTheDocument();
    expect(screen.queryByText('Oversold Sugar')).not.toBeInTheDocument();
    // A category with nothing to sell is not offered either.
    expect(screen.queryByRole('button', { name: 'Oils' })).not.toBeInTheDocument();
  });

  it('says so when nothing at all is in stock', () => {
    renderWithProviders(
      <ProductBrowser products={[product('Sold Out Flour', '0')]} currency="PKR" onPick={() => {}} inOrder={new Map()} />,
      { withSession: false },
    );

    expect(screen.getByText('Nothing is in stock at the moment.')).toBeInTheDocument();
  });
});

describe('the Products screen', () => {
  const row = {
    ...product('Basmati Rice', '12'),
    categoryId: GRAINS.id,
    baseUnitId: '77777777-7777-4777-8777-777777777777',
    wholesalePrice: null,
    minimumStock: '1',
    description: null,
    active: true,
    createdAt: '2026-08-01T09:00:00.000Z',
    updatedAt: '2026-08-01T09:00:00.000Z',
  };
  const page: StubResponse = {
    status: 200,
    body: { data: [row], meta: { total: 1, page: 1, pageSize: 15, pageCount: 1 } },
  };
  const none: StubResponse = {
    status: 200,
    body: { data: [], meta: { total: 0, page: 1, pageSize: 15, pageCount: 1 } },
  };

  function renderPage(user: ReturnType<typeof orderBooker>) {
    stub = stubFetch({
      'GET /api/auth/me': dataResponse(user),
      'GET /api/business': dataResponse({ id: 'b1', currency: 'PKR', name: 'Naimat Traders' }),
      'GET /api/categories': none,
      'GET /api/units': none,
      'GET /api/products': page,
      'GET /api/products/stats': dataResponse({
        products: 1,
        active: 1,
        inactive: 0,
        lowStock: 0,
        outOfStock: 0,
        retailValue: '1200',
      }),
    });
    return renderWithProviders(<ProductsPage />, { user });
  }

  const asked = (path: string) =>
    new URL((stub?.calls ?? []).find((call) => call.key === `GET ${path}`)!.url, 'http://test').searchParams;

  it('asks only for active products in stock when an order booker opens it', async () => {
    renderPage(orderBooker());
    await screen.findByText('Basmati Rice');
    await screen.findByText('Retail value');

    for (const path of ['/api/products', '/api/products/stats']) {
      expect(asked(path).get('status')).toBe('active');
      expect(asked(path).get('inStock')).toBe('true');
    }
    // Nothing to choose between, and nothing that can ever be anything but nought.
    expect(screen.queryByRole('combobox', { name: /status/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Status' })).not.toBeInTheDocument();
    expect(screen.queryByText('Out of stock')).not.toBeInTheDocument();
  });

  it('shows staff the whole catalogue, with its filter and out-of-stock count', async () => {
    renderPage(staffUser());
    await screen.findByText('Basmati Rice');

    expect(asked('/api/products').get('inStock')).toBeNull();
    expect(asked('/api/products').get('status')).toBe('all');
    expect(screen.getByRole('columnheader', { name: 'Status' })).toBeInTheDocument();
    expect(await screen.findByText('Out of stock')).toBeInTheDocument();
  });
});
