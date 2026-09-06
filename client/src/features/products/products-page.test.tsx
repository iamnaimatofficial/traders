import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { staffUser } from '@/test/session';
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

  it('offers no stock input — stock is changed only through a recorded movement', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/products': page([rice]) });
    renderWithProviders(<ProductsPage />, { user: currentUser });

    await userEvent.click(await screen.findByRole('button', { name: /add product/i }));
    await screen.findByLabelText(/product name/i);

    expect(screen.queryByLabelText(/current stock/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/opening stock/i)).not.toBeInTheDocument();
    // Minimum stock is a product setting, not a quantity on hand.
    expect(screen.getByLabelText(/minimum stock/i)).toBeInTheDocument();
  });

  it('creates a product with prices as strings and blank optional fields as null', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/products': page([]), 'POST /api/products': dataResponse(rice) });
    renderWithProviders(<ProductsPage />, { user: currentUser });

    await userEvent.click(await screen.findByRole('button', { name: /add product/i }));

    await userEvent.type(await screen.findByLabelText(/product name/i), 'Basmati Rice 5kg');
    await userEvent.type(screen.getByLabelText(/^sku$/i), 'rice-5kg');
    await userEvent.selectOptions(screen.getByLabelText(/^category$/i), '44444444-4444-4444-8444-444444444444');
    // The base unit is a settings-managed reference, chosen from a list.
    await waitFor(() => expect(screen.getByLabelText(/^base unit$/i)).toHaveValue(bag.id));
    await userEvent.type(screen.getByLabelText(/purchase price/i), '900');
    await userEvent.type(screen.getByLabelText(/^selling price$/i), '1100');
    await userEvent.click(screen.getByRole('button', { name: /create product/i }));

    await waitFor(() => {
      const post = stub?.calls.find((call) => call.key === 'POST /api/products');
      expect(post?.body).toEqual({
        name: 'Basmati Rice 5kg',
        sku: 'rice-5kg',
        barcode: null,
        categoryId: '44444444-4444-4444-8444-444444444444',
        baseUnitId: bag.id,
        units: [],
        purchasePrice: '900',
        sellingPrice: '1100',
        wholesalePrice: null,
        minimumStock: '0',
        description: null,
        active: true,
      });
    });
    // The payload carries no stock field at all.
    const post = stub?.calls.find((call) => call.key === 'POST /api/products');
    expect(post?.body).not.toHaveProperty('currentStock');
  });

  it('rejects a SKU with unsafe characters before calling the API', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/products': page([]) });
    renderWithProviders(<ProductsPage />, { user: currentUser });

    await userEvent.click(await screen.findByRole('button', { name: /add product/i }));
    await userEvent.type(await screen.findByLabelText(/product name/i), 'Basmati Rice 5kg');
    await userEvent.type(screen.getByLabelText(/^sku$/i), '../etc');
    await userEvent.selectOptions(screen.getByLabelText(/^category$/i), '44444444-4444-4444-8444-444444444444');
    await userEvent.type(screen.getByLabelText(/purchase price/i), '900');
    await userEvent.type(screen.getByLabelText(/selling price/i), '1100');
    await userEvent.click(screen.getByRole('button', { name: /create product/i }));

    expect(await screen.findByText(/SKU may contain letters, numbers/i)).toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === 'POST /api/products')).toBe(false);
  });

  it('requires both prices', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/products': page([]) });
    renderWithProviders(<ProductsPage />, { user: currentUser });

    await userEvent.click(await screen.findByRole('button', { name: /add product/i }));
    await userEvent.type(await screen.findByLabelText(/product name/i), 'Basmati Rice 5kg');
    await userEvent.type(screen.getByLabelText(/^sku$/i), 'RICE-5KG');
    await userEvent.selectOptions(screen.getByLabelText(/^category$/i), '44444444-4444-4444-8444-444444444444');
    await userEvent.click(screen.getByRole('button', { name: /create product/i }));

    expect(await screen.findByText('Purchase price is required.')).toBeInTheDocument();
    expect(screen.getByText('Selling price is required.')).toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === 'POST /api/products')).toBe(false);
  });

  it('maps a duplicate-SKU rejection onto the SKU input', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/products': page([]),
      'POST /api/products': errorResponse(409, 'DUPLICATE_RECORD', 'A product with this SKU already exists.', {
        sku: ['A product with this SKU already exists.'],
      }),
    });
    renderWithProviders(<ProductsPage />, { user: currentUser });

    await userEvent.click(await screen.findByRole('button', { name: /add product/i }));
    await userEvent.type(await screen.findByLabelText(/product name/i), 'Basmati Rice 5kg');
    await userEvent.type(screen.getByLabelText(/^sku$/i), 'RICE-5KG');
    await userEvent.selectOptions(screen.getByLabelText(/^category$/i), '44444444-4444-4444-8444-444444444444');
    await userEvent.type(screen.getByLabelText(/purchase price/i), '900');
    await userEvent.type(screen.getByLabelText(/selling price/i), '1100');
    await userEvent.click(screen.getByRole('button', { name: /create product/i }));

    expect(await screen.findByText('A product with this SKU already exists.')).toBeInTheDocument();
    expect(screen.getByLabelText(/^sku$/i)).toHaveAttribute('aria-invalid', 'true');
  });

  it('blocks creation and explains why when no categories exist', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/categories': page([]), 'GET /api/products': page([]) });
    renderWithProviders(<ProductsPage />, { user: currentUser });

    await userEvent.click(await screen.findByRole('button', { name: /add product/i }));

    expect(await screen.findByText(/no active categories exist/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /create product/i })).toBeDisabled();
  });

  it('offers image upload only once the product exists', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/products': page([rice]) });
    renderWithProviders(<ProductsPage />, { user: currentUser });

    await userEvent.click(await screen.findByRole('button', { name: /add product/i }));
    await screen.findByLabelText(/product name/i);
    expect(screen.queryByText('Product image')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /cancel/i }));

    const row = (await screen.findByText('Basmati Rice 5kg')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /edit/i }));

    expect(await screen.findByText('Product image')).toBeInTheDocument();
  });

  it('rejects an oversized image in the browser before uploading', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/products': page([rice]) });
    renderWithProviders(<ProductsPage />, { user: currentUser });

    const row = (await screen.findByText('Basmati Rice 5kg')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /edit/i }));

    const input = await screen.findByLabelText(/product image file/i);
    await userEvent.upload(input, new File([new Uint8Array(4 * 1024 * 1024)], 'rice.png', { type: 'image/png' }));

    expect(await screen.findByText(/smaller than 3 MB/i)).toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === 'POST /api/products/55555555-5555-4555-8555-555555555555/image')).toBe(false);
  });
});
