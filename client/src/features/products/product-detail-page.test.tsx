import { afterEach, describe, expect, it } from 'vitest';
import { Route, Routes } from 'react-router-dom';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { staffUser } from '@/test/session';
import { PERMISSIONS } from '@/features/auth/permissions';
import { dataResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub } from '@/test/api-mock';
import { ProductDetailPage } from './product-detail-page';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const CATEGORY_ID = '44444444-4444-4444-8444-444444444444';
const RICE_ID = '55555555-5555-4555-8555-555555555555';
const BAG_ID = '77777777-7777-4777-8777-777777777777';

const manager = staffUser({ id: 'u1', name: 'Sara' });
/** A role that may read the catalogue to raise a sale, but not change it. */
const seller = staffUser({
  id: 'u2',
  name: 'Bilal',
  permissions: [PERMISSIONS.INVOICES_CREATE, PERMISSIONS.INVOICES_VIEW, PERMISSIONS.STOCK_VIEW],
});

const rice = {
  id: RICE_ID,
  name: 'Basmati Rice 5kg',
  sku: 'RICE-5KG',
  barcode: '890123',
  categoryId: CATEGORY_ID,
  category: { id: CATEGORY_ID, name: 'Grains', active: true },
  baseUnitId: BAG_ID,
  unit: 'bag',
  units: [
    {
      id: 'pu1',
      unitId: '88888888-8888-4888-8888-888888888888',
      unitName: 'ctn',
      conversion: '24',
      sellingPrice: '26000',
      wholesalePrice: null,
      barcode: null,
    },
  ],
  purchasePrice: '900',
  sellingPrice: '1100',
  wholesalePrice: null,
  currentStock: '42.5',
  minimumStock: '10',
  imagePath: null,
  description: 'Long-grain aged basmati.',
  active: true,
  createdAt: '2026-08-01T09:00:00.000Z',
  updatedAt: '2026-08-02T09:00:00.000Z',
};

const BASE = {
  'GET /api/business': dataResponse({ id: 'b1', currency: 'PKR', name: 'Naimat Traders' }),
};

function renderDetail(product: Record<string, unknown> = rice, user = manager) {
  stub = stubFetch({
    ...BASE,
    'GET /api/auth/me': dataResponse(user),
    [`GET /api/products/${RICE_ID}`]: dataResponse(product),
  });
  return renderWithProviders(
    <Routes>
      <Route path="/products/:id" element={<ProductDetailPage />} />
      <Route path="/products/:id/edit" element={<div>edit form</div>} />
      <Route path="/products" element={<div>product list</div>} />
    </Routes>,
    { route: `/products/${RICE_ID}`, user },
  );
}

describe('ProductDetailPage', () => {
  it('shows identity, pricing and the stock figure', async () => {
    renderDetail();

    expect(await screen.findByRole('heading', { name: 'Basmati Rice 5kg' })).toBeInTheDocument();
    expect(screen.getByText('RICE-5KG')).toBeInTheDocument();
    expect(screen.getByText('890123')).toBeInTheDocument();
    expect(screen.getByText('Long-grain aged basmati.')).toBeInTheDocument();
    expect(screen.getByText('42.5')).toBeInTheDocument();
  });

  it('reports the margin on the base unit, in money and percentage', async () => {
    // 1100 − 900 = 200, which is 22.2% of cost.
    renderDetail();

    await screen.findByRole('heading', { name: 'Basmati Rice 5kg' });
    expect(screen.getByText('(22.2%)')).toBeInTheDocument();
  });

  it('lists the selling units with their conversions', async () => {
    renderDetail();

    const row = (await screen.findByText('ctn')).closest('tr') as HTMLElement;
    expect(within(row).getByText('24')).toBeInTheDocument();
  });

  it('says a product is sold only in its base unit when it has no others', async () => {
    renderDetail({ ...rice, units: [] });

    expect(await screen.findByText('Sold only in bag')).toBeInTheDocument();
  });

  it('flags low stock against the product’s own minimum', async () => {
    renderDetail({ ...rice, currentStock: '8', minimumStock: '10' });

    expect(await screen.findByText('Low stock')).toBeInTheDocument();
  });

  it('flags out of stock at zero', async () => {
    renderDetail({ ...rice, currentStock: '0' });

    expect(await screen.findByText('Out of stock')).toBeInTheDocument();
  });

  it('offers no way to change stock — that belongs to the Stock screen', async () => {
    renderDetail();

    await screen.findByRole('heading', { name: 'Basmati Rice 5kg' });
    expect(screen.queryByRole('textbox', { name: /stock/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
  });

  it('warns that an inactive product cannot be sold', async () => {
    renderDetail({ ...rice, active: false });

    expect(await screen.findByText(/cannot be added to a new sale/i)).toBeInTheDocument();
  });

  it('links through to the edit page for someone who may manage the catalogue', async () => {
    renderDetail();

    await userEvent.click(await screen.findByRole('button', { name: /edit product/i }));
    expect(await screen.findByText('edit form')).toBeInTheDocument();
  });

  it('hides Edit from someone who may read the catalogue but not change it', async () => {
    // The whole reason the view is a separate page from the form: a seller can
    // look a product up without holding products.manage.
    renderDetail(rice, seller);

    expect(await screen.findByRole('heading', { name: 'Basmati Rice 5kg' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /edit product/i })).not.toBeInTheDocument();
  });
});

describe('ProductDetailPage — the picture', () => {
  const picture = '/uploads/products/rice.png';

  it('comes first, above the product’s details', async () => {
    renderDetail({ ...rice, imagePath: picture });

    const image = await screen.findByRole('img', { name: 'Basmati Rice 5kg' });
    const sku = screen.getByText('RICE-5KG');

    // DOCUMENT_POSITION_FOLLOWING: the SKU comes after the picture in the page.
    expect(image.compareDocumentPosition(sku) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows the whole picture, not a cropped slice', async () => {
    renderDetail({ ...rice, imagePath: picture });

    const image = await screen.findByRole('img', { name: 'Basmati Rice 5kg' });
    expect(image).toHaveAttribute('src', picture);
    expect(image).toHaveClass('object-contain');
    expect(image).not.toHaveClass('object-cover');
  });

  it('opens at full size when pressed', async () => {
    renderDetail({ ...rice, imagePath: picture });

    const link = await screen.findByRole('link', { name: /full-size picture of basmati rice/i });
    expect(link).toHaveAttribute('href', picture);
    expect(link).toHaveAttribute('target', '_blank');
  });

  it('says there is no image rather than leaving a hole', async () => {
    renderDetail({ ...rice, imagePath: null });

    expect(await screen.findByText('No image')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'Basmati Rice 5kg' })).not.toBeInTheDocument();
  });
});
