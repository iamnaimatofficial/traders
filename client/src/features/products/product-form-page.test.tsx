import { afterEach, describe, expect, it } from 'vitest';
import { Route, Routes } from 'react-router-dom';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { staffUser } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, StubResponse } from '@/test/api-mock';
import { ProductFormPage } from './product-form-page';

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

const CATEGORY_ID = '44444444-4444-4444-8444-444444444444';
const RICE_ID = '55555555-5555-4555-8555-555555555555';
const BAG_ID = '77777777-7777-4777-8777-777777777777';
const CTN_ID = '88888888-8888-4888-8888-888888888888';

const grains = { id: CATEGORY_ID, name: 'Grains', description: null, active: true, productCount: 1 };
const bag = { id: BAG_ID, name: 'bag', active: true, productCount: 1, createdAt: '', updatedAt: '' };
const ctn = { id: CTN_ID, name: 'ctn', active: true, productCount: 0, createdAt: '', updatedAt: '' };

const rice = {
  id: RICE_ID,
  name: 'Basmati Rice 5kg',
  sku: 'RICE-5KG',
  barcode: null,
  categoryId: CATEGORY_ID,
  category: { id: CATEGORY_ID, name: 'Grains', active: true },
  baseUnitId: BAG_ID,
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
  showOnline: false,
  featured: false,
  createdAt: '2026-08-01T09:00:00.000Z',
  updatedAt: '2026-08-01T09:00:00.000Z',
};

const BASE = {
  'GET /api/auth/me': dataResponse(currentUser),
  'GET /api/categories': page([grains]),
  'GET /api/units': page([bag, ctn]),
  'GET /api/business': dataResponse({ id: 'b1', currency: 'PKR', name: 'Naimat Traders', uploadsEnabled: true }),
};

/** `/products/new`. */
function renderAdd() {
  return renderWithProviders(
    <Routes>
      <Route path="/products/new" element={<ProductFormPage />} />
      <Route path="/products/:id" element={<div>product detail</div>} />
      <Route path="/products" element={<div>product list</div>} />
    </Routes>,
    { route: '/products/new', user: currentUser },
  );
}

/** `/products/:id/edit`. */
function renderEdit() {
  return renderWithProviders(
    <Routes>
      <Route path="/products/:id/edit" element={<ProductFormPage />} />
      <Route path="/products/:id" element={<div>product detail</div>} />
    </Routes>,
    { route: `/products/${RICE_ID}/edit`, user: currentUser },
  );
}

const posted = () => stub?.calls.find((call) => call.key === 'POST /api/products')?.body as Record<string, unknown>;
const patched = () =>
  stub?.calls.find((call) => call.key === `PATCH /api/products/${RICE_ID}`)?.body as Record<string, unknown>;

describe('ProductFormPage — adding', () => {
  it('offers no stock input — stock is changed only through a recorded movement', async () => {
    stub = stubFetch(BASE);
    renderAdd();

    await screen.findByLabelText(/product name/i);

    expect(screen.queryByLabelText(/current stock/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/opening stock/i)).not.toBeInTheDocument();
    // Minimum stock is a product setting, not a quantity on hand.
    expect(screen.getByLabelText(/minimum stock/i)).toBeInTheDocument();
  });

  // "pcs" merged into "pkt" (`npm run units:migrate`) is switched off, so it is not listed.
  it('starts a new product on pkt when there is no pcs, not on the first unit listed', async () => {
    const pkt = { ...ctn, id: '99999999-9999-4999-8999-999999999999', name: 'pkt' };
    stub = stubFetch({ ...BASE, 'GET /api/units': page([bag, ctn, pkt]) });
    renderAdd();

    await waitFor(() => expect(screen.getByLabelText(/^base unit$/i)).toHaveValue(pkt.id));
  });

  it('creates a product with prices as strings and blank optional fields as null', async () => {
    stub = stubFetch({ ...BASE, 'POST /api/products': dataResponse(rice) });
    renderAdd();

    await userEvent.type(await screen.findByLabelText(/product name/i), 'Basmati Rice 5kg');
    await userEvent.type(screen.getByLabelText(/^sku$/i), 'rice-5kg');
    await userEvent.selectOptions(screen.getByLabelText(/^category$/i), CATEGORY_ID);
    // The base unit is a settings-managed reference, chosen from a list.
    await waitFor(() => expect(screen.getByLabelText(/^base unit$/i)).toHaveValue(BAG_ID));
    await userEvent.type(screen.getByLabelText(/purchase price/i), '900');
    await userEvent.type(screen.getByLabelText(/^selling price$/i), '1100');
    await userEvent.click(screen.getByRole('button', { name: /create product/i }));

    await waitFor(() => {
      expect(posted()).toEqual({
        name: 'Basmati Rice 5kg',
        sku: 'rice-5kg',
        barcode: null,
        categoryId: CATEGORY_ID,
        baseUnitId: BAG_ID,
        units: [],
        purchasePrice: '900',
        sellingPrice: '1100',
        wholesalePrice: null,
        minimumStock: '0',
        description: null,
        active: true,
        showOnline: false,
        featured: false,
      });
    });
    // The payload carries no stock field at all.
    expect(posted()).not.toHaveProperty('currentStock');
  });

  it('lands on the new product once it is created', async () => {
    // The page has to go somewhere afterwards — a dialog could simply close.
    stub = stubFetch({ ...BASE, 'POST /api/products': dataResponse(rice) });
    renderAdd();

    await userEvent.type(await screen.findByLabelText(/product name/i), 'Basmati Rice 5kg');
    await userEvent.type(screen.getByLabelText(/^sku$/i), 'RICE-5KG');
    await userEvent.selectOptions(screen.getByLabelText(/^category$/i), CATEGORY_ID);
    await userEvent.type(screen.getByLabelText(/purchase price/i), '900');
    await userEvent.type(screen.getByLabelText(/^selling price$/i), '1100');
    await userEvent.click(screen.getByRole('button', { name: /create product/i }));

    expect(await screen.findByText('product detail')).toBeInTheDocument();
  });

  it('rejects a SKU with unsafe characters before calling the API', async () => {
    stub = stubFetch(BASE);
    renderAdd();

    await userEvent.type(await screen.findByLabelText(/product name/i), 'Basmati Rice 5kg');
    await userEvent.type(screen.getByLabelText(/^sku$/i), '../etc');
    await userEvent.selectOptions(screen.getByLabelText(/^category$/i), CATEGORY_ID);
    await userEvent.type(screen.getByLabelText(/purchase price/i), '900');
    await userEvent.type(screen.getByLabelText(/^selling price$/i), '1100');
    await userEvent.click(screen.getByRole('button', { name: /create product/i }));

    expect(await screen.findByText(/SKU may contain letters, numbers/i)).toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === 'POST /api/products')).toBe(false);
  });

  it('requires both prices', async () => {
    stub = stubFetch(BASE);
    renderAdd();

    await userEvent.type(await screen.findByLabelText(/product name/i), 'Basmati Rice 5kg');
    await userEvent.type(screen.getByLabelText(/^sku$/i), 'RICE-5KG');
    await userEvent.selectOptions(screen.getByLabelText(/^category$/i), CATEGORY_ID);
    await userEvent.click(screen.getByRole('button', { name: /create product/i }));

    expect(await screen.findByText('Purchase price is required.')).toBeInTheDocument();
    expect(screen.getByText('Selling price is required.')).toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === 'POST /api/products')).toBe(false);
  });

  it('maps a duplicate-SKU rejection onto the SKU input', async () => {
    stub = stubFetch({
      ...BASE,
      'POST /api/products': errorResponse(409, 'DUPLICATE_RECORD', 'A product with this SKU already exists.', {
        sku: ['A product with this SKU already exists.'],
      }),
    });
    renderAdd();

    await userEvent.type(await screen.findByLabelText(/product name/i), 'Basmati Rice 5kg');
    await userEvent.type(screen.getByLabelText(/^sku$/i), 'RICE-5KG');
    await userEvent.selectOptions(screen.getByLabelText(/^category$/i), CATEGORY_ID);
    await userEvent.type(screen.getByLabelText(/purchase price/i), '900');
    await userEvent.type(screen.getByLabelText(/^selling price$/i), '1100');
    await userEvent.click(screen.getByRole('button', { name: /create product/i }));

    expect(await screen.findByText('A product with this SKU already exists.')).toBeInTheDocument();
    expect(screen.getByLabelText(/^sku$/i)).toHaveAttribute('aria-invalid', 'true');
  });

  it('blocks creation and explains why when no categories exist', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/categories': page([]) });
    renderAdd();

    expect(await screen.findByText(/no active categories exist/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /create product/i })).toBeDisabled();
  });

  it('offers no image panel — there is no record to attach a file to yet', async () => {
    stub = stubFetch(BASE);
    renderAdd();

    await screen.findByLabelText(/product name/i);
    expect(screen.queryByText('Product image')).not.toBeInTheDocument();
  });
});

describe('ProductFormPage — editing', () => {
  it('loads the product into the form', async () => {
    stub = stubFetch({ ...BASE, [`GET /api/products/${RICE_ID}`]: dataResponse(rice) });
    renderEdit();

    // Defaults are taken once at mount, so the form must not render until the
    // product has arrived — an empty field here would mean a silently wiped
    // product on save.
    await waitFor(() => expect(screen.getByLabelText(/product name/i)).toHaveValue('Basmati Rice 5kg'));
    expect(screen.getByLabelText(/^sku$/i)).toHaveValue('RICE-5KG');
    expect(screen.getByLabelText(/purchase price/i)).toHaveValue('900');
    expect(screen.getByLabelText(/minimum stock/i)).toHaveValue('10');
    expect(screen.getByLabelText(/^base unit$/i)).toHaveValue(BAG_ID);
  });

  it('saves changes as a PATCH carrying the whole product', async () => {
    stub = stubFetch({
      ...BASE,
      [`GET /api/products/${RICE_ID}`]: dataResponse(rice),
      [`PATCH /api/products/${RICE_ID}`]: dataResponse({ ...rice, sellingPrice: '1250' }),
    });
    renderEdit();

    const selling = await screen.findByLabelText(/^selling price$/i);
    await userEvent.clear(selling);
    await userEvent.type(selling, '1250');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(patched()).toMatchObject({ sellingPrice: '1250', sku: 'RICE-5KG' }));
    expect(patched()).not.toHaveProperty('currentStock');
  });

  it('keeps Save disabled until something actually changes', async () => {
    // Editing is reached deliberately, so the page opens on an untouched form;
    // a live Save there invites a no-op write that bumps `updatedAt`.
    stub = stubFetch({ ...BASE, [`GET /api/products/${RICE_ID}`]: dataResponse(rice) });
    renderEdit();

    await waitFor(() => expect(screen.getByLabelText(/product name/i)).toHaveValue('Basmati Rice 5kg'));
    expect(screen.getByRole('button', { name: /save changes/i })).toBeDisabled();

    await userEvent.type(screen.getByLabelText(/product name/i), ' Premium');
    expect(screen.getByRole('button', { name: /save changes/i })).toBeEnabled();
  });

  it('offers the image panel, because the product now exists', async () => {
    stub = stubFetch({ ...BASE, [`GET /api/products/${RICE_ID}`]: dataResponse(rice) });
    renderEdit();

    expect(await screen.findByText('Product image')).toBeInTheDocument();
  });

  it('rejects an oversized image in the browser before uploading', async () => {
    stub = stubFetch({ ...BASE, [`GET /api/products/${RICE_ID}`]: dataResponse(rice) });
    renderEdit();

    const input = await screen.findByLabelText(/product image file/i);
    await userEvent.upload(input, new File([new Uint8Array(4 * 1024 * 1024)], 'rice.png', { type: 'image/png' }));

    expect(await screen.findByText(/smaller than 3 MB/i)).toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === `POST /api/products/${RICE_ID}/image`)).toBe(false);
  });

  it('adds a selling unit and sends it with the product', async () => {
    // The row is the part that gained the most from moving off a dialog, so it
    // is worth proving it still round-trips.
    stub = stubFetch({
      ...BASE,
      [`GET /api/products/${RICE_ID}`]: dataResponse(rice),
      [`PATCH /api/products/${RICE_ID}`]: dataResponse(rice),
    });
    renderEdit();

    await userEvent.click(await screen.findByRole('button', { name: /add selling unit/i }));
    // Exact, not a regex: "Unit 1" is also a suffix of "Remove selling unit 1".
    await userEvent.selectOptions(screen.getByLabelText('Unit 1'), CTN_ID);
    await userEvent.type(screen.getByLabelText(/unit 1 conversion/i), '24');
    await userEvent.type(screen.getByLabelText(/unit 1 selling price/i), '26000');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() =>
      expect(patched()?.units).toEqual([
        { unitId: CTN_ID, conversion: '24', sellingPrice: '26000', wholesalePrice: null, barcode: null },
      ]),
    );
  });
  it('offers no image upload when the deployment cannot keep a file', async () => {
    // Same rule as the business logo: on a host whose filesystem is discarded
    // between requests the upload can only fail, so the control is withdrawn
    // rather than left to produce an error.
    stub = stubFetch({
      ...BASE,
      'GET /api/business': dataResponse({
        id: 'b1',
        currency: 'PKR',
        name: 'Naimat Traders',
        uploadsEnabled: false,
      }),
      [`GET /api/products/${RICE_ID}`]: dataResponse(rice),
    });
    renderEdit();

    expect(await screen.findByText(/does not store uploaded files/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^upload$/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/product image file/i)).not.toBeInTheDocument();
  });
  it('shows the stored category and unit choices even when those lists arrive after the product', async () => {
    // The order the real page sees. The product is usually already cached —
    // the operator came from its page — so it resolves at once, while the
    // categories and units lists are fetched fresh and land a beat later. A
    // native select set before its options exist is left blank by the browser,
    // and nothing re-applied the stored value once the options turned up: the
    // product plainly had a category and a carton unit, and the form showed
    // neither.
    const riceByTheCarton = {
      ...rice,
      units: [
        {
          id: 'pu1',
          unitId: CTN_ID,
          unitName: 'ctn',
          conversion: '24',
          sellingPrice: '26000',
          wholesalePrice: null,
          barcode: null,
        },
      ],
    };
    stub = stubFetch({
      ...BASE,
      [`GET /api/products/${RICE_ID}`]: dataResponse(riceByTheCarton),
      'GET /api/categories': { ...page([grains]), delay: 60 },
      'GET /api/units': { ...page([bag, ctn]), delay: 60 },
    });
    renderEdit();

    // Once the lists have landed, the real options exist. Asked of the
    // variant row: "ctn" is also an option in the base-unit select.
    await within(await screen.findByLabelText('Unit 1')).findByRole('option', { name: 'ctn' });
    await screen.findByRole('option', { name: 'Grains' });

    // ...and every select must show what the product already has.
    await waitFor(() => {
      expect((screen.getByLabelText(/^category$/i) as HTMLSelectElement).value).toBe(CATEGORY_ID);
      expect((screen.getByLabelText(/^base unit$/i) as HTMLSelectElement).value).toBe(BAG_ID);
      expect((screen.getByLabelText('Unit 1') as HTMLSelectElement).value).toBe(CTN_ID);
    });
    // Text inputs never had the problem — they have no options to wait for.
    expect(screen.getByLabelText(/unit 1 conversion/i)).toHaveValue('24');
  });
});
