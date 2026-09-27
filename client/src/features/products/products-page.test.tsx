import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { renderWithProviders } from '@/test/render';
import { staffUser } from '@/test/session';
import { PERMISSIONS } from '@/features/auth/permissions';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, StubResponse } from '@/test/api-mock';
import { ProductsPage } from './products-page';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const currentUser = staffUser({ id: 'u1', name: 'Sara', email: 'sara@naimat.test' });

const page = (rows: unknown[], total = rows.length): StubResponse => ({
  status: 200,
  body: { data: rows, meta: { total, page: 1, pageSize: 15, pageCount: Math.max(1, Math.ceil(total / 15)) } },
});

const grains = { id: '44444444-4444-4444-8444-444444444444', name: 'Grains', description: null, active: true, productCount: 1 };

const rice = {
  id: '55555555-5555-4555-8555-555555555555',
  name: 'Basmati Rice 5kg',
  sku: 'RICE-5KG',
  barcode: null,
  categoryId: '44444444-4444-4444-8444-444444444444',
  category: { id: '44444444-4444-4444-8444-444444444444', name: 'Grains', active: true },
  baseUnitId: '77777777-7777-4777-8777-777777777777',
  unit: 'bag',
  units: [],
  purchasePrice: '900',
  sellingPrice: '1100',
  wholesalePrice: null,
  currentStock: '42.5',
  minimumStock: '10',
  imagePath: null,
  description: null,
  active: true,
  createdAt: '2026-08-01T09:00:00.000Z',
  updatedAt: '2026-08-01T09:00:00.000Z',
};

const bag = {
  id: '77777777-7777-4777-8777-777777777777',
  name: 'bag',
  active: true,
  productCount: 1,
  createdAt: '2026-08-01T09:00:00.000Z',
  updatedAt: '2026-08-01T09:00:00.000Z',
};

const BASE = {
  'GET /api/auth/me': dataResponse(currentUser),
  'GET /api/categories': page([grains]),
  'GET /api/units': page([bag]),
  'GET /api/business': dataResponse({ id: 'b1', currency: 'PKR', name: 'Naimat Traders' }),
};

describe('ProductsPage', () => {
  it('lists products with SKU, prices and the current stock figure', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/products': page([rice]) });
    renderWithProviders(<ProductsPage />, { user: currentUser });

    const row = (await screen.findByText('Basmati Rice 5kg')).closest('tr') as HTMLElement;
    expect(within(row).getByText('RICE-5KG')).toBeInTheDocument();
    expect(within(row).getByText('Grains')).toBeInTheDocument();
    expect(within(row).getByText(/1,100\.00/)).toBeInTheDocument();
    // Stock comes from the server's cached figure, shown with its unit.
    expect(within(row).getByText('42.5')).toBeInTheDocument();
    expect(within(row).getByText('bag')).toBeInTheDocument();
  });

  it('shows an empty state inviting the first product', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/products': page([]) });
    renderWithProviders(<ProductsPage />, { user: currentUser });

    expect(await screen.findByText('No products yet')).toBeInTheDocument();
  });

  it('surfaces a load failure with a retry', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/products': errorResponse(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.'),
    });
    renderWithProviders(<ProductsPage />, { user: currentUser });

    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  /**
   * The catalogue form moved from a dialog to its own routes, so what the list
   * owes the rest of the feature is navigation: a way in to view, and a way in
   * to edit for whoever may edit.
   */
  const routed = (user = currentUser) =>
    renderWithProviders(
      <Routes>
        <Route path="/products" element={<ProductsPage />} />
        <Route path="/products/new" element={<div>add form</div>} />
        <Route path="/products/:id" element={<div>product detail</div>} />
        <Route path="/products/:id/edit" element={<div>edit form</div>} />
      </Routes>,
      { route: '/products', user },
    );

  it('links a product name through to its page', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/products': page([rice]) });
    routed();

    await userEvent.click(await screen.findByRole('link', { name: 'Basmati Rice 5kg' }));
    expect(await screen.findByText('product detail')).toBeInTheDocument();
  });

  it('takes a catalogue manager straight to the edit page', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/products': page([rice]) });
    routed();

    const row = (await screen.findByText('Basmati Rice 5kg')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /edit/i }));
    expect(await screen.findByText('edit form')).toBeInTheDocument();
  });

  it('opens the add form from the header', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/products': page([rice]) });
    routed();

    await userEvent.click(await screen.findByRole('button', { name: /add product/i }));
    expect(await screen.findByText('add form')).toBeInTheDocument();
  });

  it('retires a product from the table, and says what happened to it', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/products': page([rice]),
      [`PATCH /api/products/${rice.id}`]: dataResponse({ ...rice, active: false }),
    });
    renderWithProviders(<ProductsPage />, { user: currentUser });

    const row = (await screen.findByText('Basmati Rice 5kg')).closest('tr') as HTMLElement;
    const toggle = within(row).getByRole('switch');
    expect(toggle).toBeChecked();
    // The word as well as the knob: state carried by colour alone is unreadable
    // to a good number of the people who will use this.
    expect(within(row).getByText('Active')).toBeInTheDocument();

    await userEvent.click(toggle);

    await waitFor(() => {
      const patch = stub?.calls.find((call) => call.key === `PATCH /api/products/${rice.id}`);
      // Only the flag — a toggle must not resubmit prices it never showed.
      expect(patch?.body).toEqual({ active: false });
    });

    // Under the `Active products` filter the row has just left the table, so
    // the confirmation is stated outside it.
    expect(await screen.findByText(/Basmati Rice 5kg is now inactive/i)).toBeInTheDocument();
    expect(screen.getByText(/stays on past invoices/i)).toBeInTheDocument();
  });

  it('keeps the switch as it was when the save fails, and says why', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/products': page([rice]),
      [`PATCH /api/products/${rice.id}`]: errorResponse(409, 'CONFLICT', 'That product is on an open invoice.'),
    });
    renderWithProviders(<ProductsPage />, { user: currentUser });

    const row = (await screen.findByText('Basmati Rice 5kg')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('switch'));

    expect(await screen.findByText('That product is on an open invoice.')).toBeInTheDocument();
    // Nothing was changed optimistically, so the control still reports the
    // state the server actually holds.
    expect(within(row).getByRole('switch')).toBeChecked();
  });

  it('shows the state but no switch to someone who may not manage the catalogue', async () => {
    const seller = staffUser({
      id: 'u3',
      permissions: [PERMISSIONS.INVOICES_CREATE, PERMISSIONS.INVOICES_VIEW, PERMISSIONS.STOCK_VIEW],
    });
    stub = stubFetch({ ...BASE, 'GET /api/auth/me': dataResponse(seller), 'GET /api/products': page([rice]) });
    routed(seller);

    const row = (await screen.findByText('Basmati Rice 5kg')).closest('tr') as HTMLElement;
    // A disabled switch would only raise the question of why it is disabled.
    expect(within(row).queryByRole('switch')).not.toBeInTheDocument();
    expect(within(row).getByText('Active')).toBeInTheDocument();
  });

  it('offers View rather than Edit to someone who may not manage the catalogue', async () => {
    const seller = staffUser({
      id: 'u2',
      permissions: [PERMISSIONS.INVOICES_CREATE, PERMISSIONS.INVOICES_VIEW, PERMISSIONS.STOCK_VIEW],
    });
    stub = stubFetch({ ...BASE, 'GET /api/auth/me': dataResponse(seller), 'GET /api/products': page([rice]) });
    routed(seller);

    const row = (await screen.findByText('Basmati Rice 5kg')).closest('tr') as HTMLElement;
    expect(within(row).getByRole('button', { name: /view/i })).toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: /edit/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /add product/i })).not.toBeInTheDocument();
  });
});
