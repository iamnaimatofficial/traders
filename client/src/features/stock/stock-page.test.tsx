import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { administrator, staffUser } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, StubResponse } from '@/test/api-mock';
import { StockPage } from './stock-page';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });
const staff = staffUser({ id: 'u2', name: 'Sara', email: 'sara@naimat.test' });

const PRODUCT_ID = '55555555-5555-4555-8555-555555555555';
const CATEGORY_ID = '44444444-4444-4444-8444-444444444444';

const page = (rows: unknown[], total = rows.length): StubResponse => ({
  status: 200,
  body: { data: rows, meta: { total, page: 1, pageSize: 15, pageCount: Math.max(1, Math.ceil(total / 15)) } },
});

const rice = {
  productId: PRODUCT_ID,
  name: 'Basmati Rice 5kg',
  sku: 'RICE-5KG',
  unit: 'bag',
  categoryName: 'Grains',
  currentStock: '42.5',
  minimumStock: '10',
  effectiveThreshold: '10',
  status: 'IN_STOCK',
  active: true,
  // The server converts and sends the result; the browser never divides.
  units: [
    { unitId: 'u-bag', name: 'bag', conversion: '1', quantity: '42.5', isBase: true },
    { unitId: 'u-ctn', name: 'ctn', conversion: '24', quantity: '1.771', isBase: false },
    { unitId: 'u-pallet', name: 'pallet', conversion: '240', quantity: '0.177', isBase: false },
  ],
};

const lowFlour = {
  ...rice,
  productId: '66666666-6666-4666-8666-666666666666',
  name: 'Wheat Flour 10kg',
  sku: 'FLOUR-10KG',
  currentStock: '3',
  minimumStock: '0',
  // No product minimum, so the business-wide fallback of 5 applies.
  effectiveThreshold: '5',
  status: 'LOW_STOCK',
};

const outSugar = {
  ...rice,
  productId: '77777777-7777-4777-8777-777777777777',
  name: 'Sugar 1kg',
  sku: 'SUGAR-1KG',
  currentStock: '0',
  status: 'OUT_OF_STOCK',
  // Sold only by the bag: nothing to convert into.
  units: [{ unitId: 'u-bag', name: 'bag', conversion: '1', quantity: '0', isBase: true }],
};

const summary = { totalProducts: 3, inStock: 1, lowStock: 1, outOfStock: 1 };

const productOptions = page([
  {
    id: PRODUCT_ID,
    name: 'Basmati Rice 5kg',
    sku: 'RICE-5KG',
    unit: 'bag',
    baseUnitId: 'base-unit',
    currentStock: '42.5',
    units: [{ unitId: 'ctn-unit', unitName: 'ctn', conversion: '24', sellingPrice: '450', barcode: null }],
  },
]);

const BASE = {
  'GET /api/auth/me': dataResponse(admin),
  'GET /api/stock/summary': dataResponse(summary),
  'GET /api/categories': page([{ id: CATEGORY_ID, name: 'Grains', description: null, active: true, productCount: 3 }]),
  'GET /api/products': productOptions,
};

describe('StockPage', () => {
  it('lists stock levels with the threshold that was actually applied', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/stock': page([rice, lowFlour, outSugar]) });
    renderWithProviders(<StockPage />, { user: admin });

    const riceRow = (await screen.findByText('Basmati Rice 5kg')).closest('tr') as HTMLElement;
    expect(within(riceRow).getByText('In stock')).toBeInTheDocument();
    expect(within(riceRow).getByText('42.5')).toBeInTheDocument();
    expect(within(riceRow).getByText('bag')).toBeInTheDocument();

    const flourRow = screen.getByText('Wheat Flour 10kg').closest('tr') as HTMLElement;
    expect(within(flourRow).getByText('Low stock')).toBeInTheDocument();
    // The business fallback, not the product's own zero minimum.
    expect(within(flourRow).getByText('5')).toBeInTheDocument();

    const sugarRow = screen.getByText('Sugar 1kg').closest('tr') as HTMLElement;
    expect(within(sugarRow).getByText('Out of stock')).toBeInTheDocument();
  });

  it('says what the holding comes to in the other units the product is handled in', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/stock': page([rice, outSugar]) });
    renderWithProviders(<StockPage />, { user: admin });

    // The complaint this answers: "42.5" alone does not tell a shopkeeper how
    // many cartons are on the shelf.
    const riceRow = (await screen.findByText('Basmati Rice 5kg')).closest('tr') as HTMLElement;
    const riceOnHand = within(riceRow).getAllByRole('cell')[1]!;
    expect(riceOnHand.textContent).toContain('42.5 bag');
    expect(riceOnHand.textContent).toContain('1.771 ctn');
    expect(riceOnHand.textContent).toContain('0.177 pallet');

    // A product sold only in its base unit gets no second line — there is
    // nothing to convert into, and a repeat of the same figure is noise.
    const sugarRow = screen.getByText('Sugar 1kg').closest('tr') as HTMLElement;
    expect(within(sugarRow).getAllByRole('cell')[1]!.textContent).toBe('0 bag');
  });

  it('caps the units shown beside the figure and counts the rest', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/stock': page([
        {
          ...rice,
          units: [
            ...rice.units,
            { unitId: 'u-truck', name: 'truck', conversion: '2400', quantity: '0.018', isBase: false },
            { unitId: 'u-kg', name: 'kg', conversion: '0.2', quantity: '212.5', isBase: false },
          ],
        },
      ]),
    });
    renderWithProviders(<StockPage />, { user: admin });

    // Six pack sizes would push every row to three lines and make the table
    // harder to read than it was before.
    const row = (await screen.findByText('Basmati Rice 5kg')).closest('tr') as HTMLElement;
    expect(row.textContent).toContain('+2 more');
    expect(row.textContent).not.toContain('truck');
  });

  it('shows summary counts aggregated by the server, not derived from the page', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/stock': page([rice]) });
    renderWithProviders(<StockPage />, { user: admin });

    const lowTile = (await screen.findByText('Low stock', { selector: 'p' })).closest('div') as HTMLElement;
    await waitFor(() => expect(within(lowTile).getByText('1')).toBeInTheDocument());

    const activeTile = screen.getByText('Active products', { selector: 'p' }).closest('div') as HTMLElement;
    expect(within(activeTile).getByText('3')).toBeInTheDocument();
  });

  it('surfaces a load failure with a retry', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/stock': errorResponse(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.'),
    });
    renderWithProviders(<StockPage />, { user: admin });

    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  it('hides every recording control from Staff', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/auth/me': dataResponse(staff), 'GET /api/stock': page([rice]) });
    renderWithProviders(<StockPage />, { user: staff });

    await screen.findByText('Basmati Rice 5kg');
    expect(screen.queryByRole('button', { name: /record movement/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^record$/i })).not.toBeInTheDocument();
    // Viewing history is still available — "view stock" is a Staff capability.
    expect(screen.getByRole('button', { name: /history/i })).toBeInTheDocument();
  });

  it('records a stock entry, sending the quantity as a string and no direction', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/stock': page([rice]),
      'POST /api/stock/movements': dataResponse({ movementId: 'm1', productId: PRODUCT_ID, resultingStock: '52.5' }),
    });
    renderWithProviders(<StockPage />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: /record movement/i }));

    await userEvent.selectOptions(await screen.findByLabelText(/^product$/i), PRODUCT_ID);
    await userEvent.type(screen.getByLabelText(/^quantity$/i), '10');
    // Two buttons share this label: the page action and the dialog submit.
    await userEvent.click(screen.getAllByRole('button', { name: /record movement/i }).at(-1) as HTMLElement);

    await waitFor(() => {
      const post = stub?.calls.find((call) => call.key === 'POST /api/stock/movements');
      expect(post?.body).toEqual({
        productId: PRODUCT_ID,
        movementType: 'ENTRY',
        quantity: '10',
        notes: null,
      });
    });
  });

  it('confirms the new balance the server reported, rather than discarding it', async () => {
    // Regression: the response carries the quantity the movement actually left
    // on the shelf, computed under the row lock. The dialog threw it away, so
    // the one figure the user wanted was never shown.
    stub = stubFetch({
      ...BASE,
      'GET /api/stock': page([rice]),
      'POST /api/stock/movements': dataResponse({ movementId: 'm1', productId: PRODUCT_ID, resultingStock: '52.5' }),
    });
    renderWithProviders(<StockPage />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: /record movement/i }));
    await userEvent.selectOptions(await screen.findByLabelText(/^product$/i), PRODUCT_ID);
    await userEvent.type(screen.getByLabelText(/^quantity$/i), '10');
    await userEvent.click(screen.getAllByRole('button', { name: /record movement/i }).at(-1) as HTMLElement);

    // The server's figure, not a number the browser worked out for itself.
    const confirmation = await screen.findByRole('status');
    expect(confirmation).toHaveTextContent(/Basmati Rice 5kg now has 52.5 bag on hand/i);
  });

  it('clears the confirmation when the next movement is started', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/stock': page([rice]),
      'POST /api/stock/movements': dataResponse({ movementId: 'm1', productId: PRODUCT_ID, resultingStock: '52.5' }),
    });
    renderWithProviders(<StockPage />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: /record movement/i }));
    await userEvent.selectOptions(await screen.findByLabelText(/^product$/i), PRODUCT_ID);
    await userEvent.type(screen.getByLabelText(/^quantity$/i), '10');
    await userEvent.click(screen.getAllByRole('button', { name: /record movement/i }).at(-1) as HTMLElement);
    await screen.findByRole('status');

    // A stale figure next to a form for a different movement is a misread
    // waiting to happen.
    await userEvent.click(screen.getByRole('button', { name: /record movement/i }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
  it('receives stock in a pack unit, sending the unit id and never a conversion', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/stock': page([rice]),
      'POST /api/stock/movements': dataResponse({ movementId: 'm1', productId: PRODUCT_ID, resultingStock: '1242.5' }),
    });
    renderWithProviders(<StockPage />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: /record movement/i }));
    await userEvent.selectOptions(await screen.findByLabelText(/^product$/i), PRODUCT_ID);
    await userEvent.selectOptions(screen.getByLabelText(/^unit$/i), 'ctn-unit');
    await userEvent.type(screen.getByLabelText(/^quantity$/i), '50');

    // The multiplication is shown so nobody has to trust it unseen.
    expect(screen.getByLabelText(/^unit$/i).closest('div')).toHaveTextContent(/= 1,?200 bag/);

    await userEvent.click(screen.getAllByRole('button', { name: /record movement/i }).at(-1) as HTMLElement);

    await waitFor(() => {
      const post = stub?.calls.find((call) => call.key === 'POST /api/stock/movements');
      // The id, and only the id: the conversion is the server's to decide.
      expect(post?.body).toEqual({
        productId: PRODUCT_ID,
        movementType: 'ENTRY',
        unitId: 'ctn-unit',
        quantity: '50',
        notes: null,
      });
    });
  });

  it('omits the unit id when the base unit is used', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/stock': page([rice]),
      'POST /api/stock/movements': dataResponse({ movementId: 'm1', productId: PRODUCT_ID, resultingStock: '52.5' }),
    });
    renderWithProviders(<StockPage />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: /record movement/i }));
    await userEvent.selectOptions(await screen.findByLabelText(/^product$/i), PRODUCT_ID);
    await userEvent.type(screen.getByLabelText(/^quantity$/i), '10');
    await userEvent.click(screen.getAllByRole('button', { name: /record movement/i }).at(-1) as HTMLElement);

    await waitFor(() => {
      const post = stub?.calls.find((call) => call.key === 'POST /api/stock/movements');
      expect(post?.body).not.toHaveProperty('unitId');
    });
  });
  it('requires a direction for an adjustment and sends it', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/stock': page([rice]),
      'POST /api/stock/movements': dataResponse({ movementId: 'm1', productId: PRODUCT_ID, resultingStock: '39.5' }),
    });
    renderWithProviders(<StockPage />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: /record movement/i }));
    await userEvent.selectOptions(await screen.findByLabelText(/^product$/i), PRODUCT_ID);
    await userEvent.selectOptions(screen.getByLabelText(/movement type/i), 'ADJUSTMENT');
    await userEvent.type(screen.getByLabelText(/^quantity$/i), '3');

    const submit = screen.getAllByRole('button', { name: /record movement/i }).at(-1) as HTMLElement;
    await userEvent.click(submit);

    expect(await screen.findByText(/whether this adjustment increases or decreases/i)).toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === 'POST /api/stock/movements')).toBe(false);

    await userEvent.selectOptions(screen.getByLabelText(/^direction$/i), 'OUT');
    await userEvent.click(submit);

    await waitFor(() => {
      const post = stub?.calls.find((call) => call.key === 'POST /api/stock/movements');
      expect(post?.body).toMatchObject({ movementType: 'ADJUSTMENT', direction: 'OUT', quantity: '3' });
    });
  });

  it('offers only the movement types a person may post', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/stock': page([rice]) });
    renderWithProviders(<StockPage />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: /record movement/i }));
    const types = await screen.findByLabelText(/movement type/i);
    const labels = within(types)
      .getAllByRole('option')
      .map((option) => option.textContent);

    expect(labels).toEqual(['Stock entry', 'Opening stock', 'Customer return', 'Adjustment']);
    expect(labels).not.toContain('Sale');
    expect(labels).not.toContain('Reversal');
  });

  it('rejects a zero or malformed quantity before calling the API', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/stock': page([rice]) });
    renderWithProviders(<StockPage />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: /record movement/i }));
    await userEvent.selectOptions(await screen.findByLabelText(/^product$/i), PRODUCT_ID);
    await userEvent.type(screen.getByLabelText(/^quantity$/i), '0');

    const submit = screen.getAllByRole('button', { name: /record movement/i }).at(-1) as HTMLElement;
    await userEvent.click(submit);

    expect(await screen.findByText('Quantity must be greater than zero.')).toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === 'POST /api/stock/movements')).toBe(false);
  });

  it('shows the server’s rejection when a movement would take stock negative', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/stock': page([rice]),
      'POST /api/stock/movements': errorResponse(409, 'CONFLICT', 'Only 42.5 bag of Basmati Rice 5kg is available.', {
        quantity: ['There is not enough stock for this movement.'],
      }),
    });
    renderWithProviders(<StockPage />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: /record movement/i }));
    await userEvent.selectOptions(await screen.findByLabelText(/^product$/i), PRODUCT_ID);
    await userEvent.selectOptions(screen.getByLabelText(/movement type/i), 'ADJUSTMENT');
    await userEvent.selectOptions(screen.getByLabelText(/^direction$/i), 'OUT');
    await userEvent.type(screen.getByLabelText(/^quantity$/i), '100');

    const submit = screen.getAllByRole('button', { name: /record movement/i }).at(-1) as HTMLElement;
    await userEvent.click(submit);

    expect(await screen.findByText('There is not enough stock for this movement.')).toBeInTheDocument();
    expect(screen.getByLabelText(/^quantity$/i)).toHaveAttribute('aria-invalid', 'true');
  });
});

describe('StockPage history', () => {
  const detail = {
    ...rice,
    movementsTotal: '42.5',
    reconciles: true,
  };

  const movements = page([
    {
      id: 'm2',
      productId: PRODUCT_ID,
      productName: 'Basmati Rice 5kg',
      sku: 'RICE-5KG',
      unit: 'bag',
      movementType: 'ADJUSTMENT',
      direction: 'OUT',
      quantity: '7.5',
      resultingStock: '42.5',
      referenceType: 'MANUAL',
      referenceId: null,
      notes: 'Damaged in storage',
      createdByName: 'Owner',
      createdAt: '2026-09-02T10:00:00.000Z',
    },
    {
      id: 'm1',
      productId: PRODUCT_ID,
      productName: 'Basmati Rice 5kg',
      sku: 'RICE-5KG',
      unit: 'bag',
      movementType: 'OPENING',
      direction: 'IN',
      quantity: '50',
      resultingStock: '50',
      referenceType: 'MANUAL',
      referenceId: null,
      notes: null,
      createdByName: 'Owner',
      createdAt: '2026-09-01T10:00:00.000Z',
    },
  ]);

  it('shows the recorded balance after each movement rather than recomputing it', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/stock': page([rice]),
      [`GET /api/stock/${PRODUCT_ID}`]: dataResponse(detail),
      'GET /api/stock/movements': movements,
    });
    renderWithProviders(<StockPage />, { user: admin });

    const row = (await screen.findByText('Basmati Rice 5kg')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /history/i }));

    expect(await screen.findByText('Damaged in storage')).toBeInTheDocument();
    expect(screen.getByText('Opening stock')).toBeInTheDocument();
    expect(screen.getByText('−7.5')).toBeInTheDocument();
    expect(screen.getByText('+50')).toBeInTheDocument();
  });

  it('lists the holding in every unit, with the conversion behind each figure', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/stock': page([rice]),
      [`GET /api/stock/${PRODUCT_ID}`]: dataResponse(detail),
      'GET /api/stock/movements': movements,
    });
    renderWithProviders(<StockPage />, { user: admin });

    const row = (await screen.findByText('Basmati Rice 5kg')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /history/i }));

    const breakdown = await screen.findByRole('region', { name: /on hand, in each unit/i });

    // Every unit, not just the two that fit in the table cell.
    expect(within(breakdown).getByText('1.771')).toBeInTheDocument();
    expect(within(breakdown).getByText('0.177')).toBeInTheDocument();
    // The conversion is printed so the figure can be checked rather than
    // taken on trust.
    expect(within(breakdown).getByText('1 ctn = 24 bag')).toBeInTheDocument();
    expect(within(breakdown).getByText('Counted in this unit')).toBeInTheDocument();
  });

  it('shows no unit breakdown for a product sold only in its base unit', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/stock': page([outSugar]),
      [`GET /api/stock/${outSugar.productId}`]: dataResponse({
        ...outSugar,
        movementsTotal: '0',
        reconciles: true,
      }),
      'GET /api/stock/movements': page([]),
    });
    renderWithProviders(<StockPage />, { user: admin });

    const row = (await screen.findByText('Sugar 1kg')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /history/i }));

    await screen.findByText('No movements yet');
    expect(screen.queryByRole('region', { name: /on hand, in each unit/i })).not.toBeInTheDocument();
  });

  it('confirms the cached quantity reconciles with its movement history', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/stock': page([rice]),
      [`GET /api/stock/${PRODUCT_ID}`]: dataResponse(detail),
      'GET /api/stock/movements': movements,
    });
    renderWithProviders(<StockPage />, { user: admin });

    const row = (await screen.findByText('Basmati Rice 5kg')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /history/i }));

    expect(await screen.findByText('Reconciled')).toBeInTheDocument();
  });

  it('warns loudly when the stored quantity disagrees with its history', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/stock': page([rice]),
      [`GET /api/stock/${PRODUCT_ID}`]: dataResponse({ ...detail, currentStock: '999', reconciles: false }),
      'GET /api/stock/movements': movements,
    });
    renderWithProviders(<StockPage />, { user: admin });

    const row = (await screen.findByText('Basmati Rice 5kg')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /history/i }));

    expect(await screen.findByText(/does not match this history/i)).toBeInTheDocument();
    expect(screen.queryByText('Reconciled')).not.toBeInTheDocument();
  });

  it('explains an empty history rather than showing a blank panel', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/stock': page([outSugar]),
      [`GET /api/stock/${outSugar.productId}`]: dataResponse({
        ...outSugar,
        movementsTotal: '0',
        reconciles: true,
      }),
      'GET /api/stock/movements': page([]),
    });
    renderWithProviders(<StockPage />, { user: admin });

    const row = (await screen.findByText('Sugar 1kg')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /history/i }));

    expect(await screen.findByText('No movements yet')).toBeInTheDocument();
  });
});
