import { afterEach, describe, expect, it } from 'vitest';
import { Route, Routes } from 'react-router-dom';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { staffUser } from '@/test/session';
import { dataResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub } from '@/test/api-mock';
import { InvoiceDetailPage } from './invoice-detail-page';
import { InvoiceFormPage } from './invoice-form-page';
import { InvoiceProductPicker } from './invoice-product-picker';
import type { ProductOption } from '@/features/stock/product-options';

/**
 * Product pictures where goods are chosen and read back: the sale screen's lines and
 * picker, and the invoice's own items. The rule everywhere is the same — the whole
 * picture, never a cropped slice of it.
 */

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const staff = staffUser({ id: 'u1', name: 'Sara', email: 'sara@naimat.test' });
const BAG = '77777777-7777-4777-8777-777777777777';
const RICE_ID = '55555555-5555-4555-8555-555555555555';
const FLOUR_ID = '66666666-6666-4666-8666-666666666666';
const RICE_IMAGE = '/uploads/products/rice.png';

const rice: ProductOption = {
  id: RICE_ID,
  name: 'Basmati Rice 5kg',
  sku: 'RICE-5KG',
  barcode: null,
  baseUnitId: BAG,
  unit: 'bag',
  units: [],
  currentStock: '100',
  sellingPrice: '125.50',
  imagePath: RICE_IMAGE,
};
const flour: ProductOption = { ...rice, id: FLOUR_ID, name: 'Wheat Flour 10kg', sku: 'FLOUR-10KG', sellingPrice: '49.25', imagePath: null };

const page = (rows: unknown[]) => ({
  status: 200,
  body: { data: rows, meta: { total: rows.length, page: 1, pageSize: 100, pageCount: 1 } },
});
const business = dataResponse({ id: 'b1', name: 'Naimat Traders', currency: 'PKR', defaultPaymentMethod: 'Cash', invoicePrefix: 'NT-' });

/** The picture inside an element. Decorative (empty alt), so it has no role to query by. */
function pictureIn(element: HTMLElement): HTMLImageElement {
  const picture = element.querySelector('img');
  if (!picture) throw new Error('Expected a picture inside this element, found none.');
  return picture;
}

describe('the sale screen', () => {
  const render = () => {
    stub = stubFetch({
      'GET /api/auth/me': dataResponse(staff),
      'GET /api/customers': page([]),
      'GET /api/products': page([rice, flour]),
      'GET /api/business': business,
    });
    return renderWithProviders(<InvoiceFormPage />, { user: staff });
  };

  it('shows the chosen product’s picture beside its line, whole', async () => {
    render();
    const line = (await screen.findByLabelText(/line 1 product/i)).closest('tr') as HTMLElement;
    expect(line.querySelector('img')).toBeNull();

    await userEvent.selectOptions(screen.getByLabelText(/line 1 product/i), RICE_ID);

    const picture = pictureIn(line);
    expect(picture).toHaveAttribute('src', RICE_IMAGE);
    expect(picture).toHaveClass('object-contain');
    expect(picture).not.toHaveClass('object-cover');
  });

  it('shows no broken picture for a product that has none', async () => {
    render();
    const line = (await screen.findByLabelText(/line 1 product/i)).closest('tr') as HTMLElement;

    await userEvent.selectOptions(screen.getByLabelText(/line 1 product/i), FLOUR_ID);

    expect(line.querySelector('img')).toBeNull();
  });

  it('follows the line when the product is changed', async () => {
    render();
    const line = (await screen.findByLabelText(/line 1 product/i)).closest('tr') as HTMLElement;
    await userEvent.selectOptions(screen.getByLabelText(/line 1 product/i), RICE_ID);
    expect(pictureIn(line)).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText(/line 1 product/i), FLOUR_ID);

    expect(line.querySelector('img')).toBeNull();
  });
});

describe('the product picker', () => {
  it('shows the whole picture, not a cropped slice of the middle', () => {
    renderWithProviders(<InvoiceProductPicker open onClose={() => undefined} products={[rice]} currency="PKR" onPick={() => undefined} />, {
      withSession: false,
    });

    const picture = pictureIn(screen.getByRole('option', { name: /basmati rice/i }));
    expect(picture).toHaveAttribute('src', RICE_IMAGE);
    expect(picture).toHaveClass('object-contain');
    expect(picture).not.toHaveClass('object-cover');
  });
});

describe('the invoice details page', () => {
  const INVOICE_ID = '99999999-9999-4999-8999-999999999999';
  const item = (overrides: Record<string, unknown>) => ({
    id: 'i1',
    productId: RICE_ID,
    productName: 'Basmati Rice 5kg',
    sku: 'RICE-5KG',
    unit: 'bag',
    conversion: '1',
    quantity: '3',
    baseQuantity: '3',
    unitPrice: '125.50',
    lineSubtotal: '376.50',
    discountType: 'AMOUNT',
    discountValue: '0',
    discount: '0',
    lineTotal: '376.50',
    ...overrides,
  });
  const invoice = (items: unknown[]) => ({
    id: INVOICE_ID,
    invoiceNumber: 'NT-000001',
    date: '2026-09-02T10:00:00.000Z',
    customerId: '11111111-1111-4111-8111-111111111111',
    customerCode: 'C-000001',
    customerName: 'Ali Traders',
    customerPhone: '03001234567',
    customerAddress: null,
    customerTypeName: 'Regular',
    subtotal: '475.00',
    itemDiscount: '0.00',
    discount: '0.00',
    total: '475.00',
    paidAmount: '0.00',
    creditAmount: '475.00',
    status: 'POSTED',
    itemCount: items.length,
    notes: null,
    items,
    createdByName: 'Sara',
    createdAt: '2026-09-02T10:00:00.000Z',
    updatedAt: '2026-09-02T10:00:00.000Z',
  });

  const render = (items: unknown[]) => {
    stub = stubFetch({
      'GET /api/auth/me': dataResponse(staff),
      'GET /api/business': business,
      [`GET /api/invoices/${INVOICE_ID}`]: dataResponse(invoice(items)),
    });
    return renderWithProviders(
      <Routes>
        <Route path="/sales-invoices/:id" element={<InvoiceDetailPage />} />
      </Routes>,
      { user: staff, route: `/sales-invoices/${INVOICE_ID}` },
    );
  };

  it('shows each line’s picture beside its name, whole', async () => {
    render([item({ imagePath: RICE_IMAGE })]);

    const row = (await screen.findByText('Basmati Rice 5kg')).closest('tr') as HTMLElement;
    const picture = pictureIn(row);
    expect(picture).toHaveAttribute('src', RICE_IMAGE);
    expect(picture).toHaveClass('object-contain');
  });

  it('leaves a line without a picture as it was, and keeps the name and SKU', async () => {
    render([item({ imagePath: null, id: 'i2', productName: 'Wheat Flour 10kg', sku: 'FLOUR-10KG' })]);

    const row = (await screen.findByText('Wheat Flour 10kg')).closest('tr') as HTMLElement;
    expect(row.querySelector('img')).toBeNull();
    expect(within(row).getByText('FLOUR-10KG')).toBeInTheDocument();
  });

  it('copes with a response from before pictures were sent', async () => {
    render([item({})]);

    const row = (await screen.findByText('Basmati Rice 5kg')).closest('tr') as HTMLElement;
    expect(row.querySelector('img')).toBeNull();
  });
});
