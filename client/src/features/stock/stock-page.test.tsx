import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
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
const SUPPLIER_ID = '88888888-8888-4888-8888-888888888888';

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

/** The same product once the catalogue knows what it cost, which is what pre-fills a stock entry's cost. */
const pricedProductOptions = page(
  (productOptions.body as { data: Record<string, unknown>[] }).data.map((product) => ({ ...product, purchasePrice: '2150.50' })),
);

const BASE = {
  'GET /api/auth/me': dataResponse(admin),
  'GET /api/stock/summary': dataResponse(summary),
  'GET /api/categories': page([{ id: CATEGORY_ID, name: 'Grains', description: null, active: true, productCount: 3 }]),
  'GET /api/products': productOptions,
  // Read by the stock entry form (the supplier list) and by the page (the currency).
  'GET /api/suppliers': page([{ id: SUPPLIER_ID, companyName: 'Punjab Mills', contactPerson: null }]),
  'GET /api/business': dataResponse({ id: 'b1', currency: 'PKR', name: 'Naimat Traders' }),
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
    expect(screen.queryByRole('button', { name: /bulk entry/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^record$/i })).not.toBeInTheDocument();
    // Viewing history is still available — "view stock" is a Staff capability.
    expect(screen.getByRole('button', { name: /history/i })).toBeInTheDocument();
  });

  it('offers Bulk entry beside Record movement to someone who may record stock, and opens the bulk page', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/stock': page([rice]) });
    renderWithProviders(
      <Routes>
        <Route path="/stock" element={<StockPage />} />
        <Route path="/stock/bulk-entry" element={<p>Bulk entry page</p>} />
      </Routes>,
      { user: admin, route: '/stock' },
    );

    await screen.findByText('Basmati Rice 5kg');
    expect(screen.getByRole('button', { name: /record movement/i })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /bulk entry/i }));

    expect(await screen.findByText('Bulk entry page')).toBeInTheDocument();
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

  describe('recording a purchase', () => {
    const open = async () => {
      await userEvent.click(await screen.findByRole('button', { name: /record movement/i }));
      await userEvent.selectOptions(await screen.findByLabelText(/^product$/i), PRODUCT_ID);
    };
    const submit = () =>
      userEvent.click(screen.getAllByRole('button', { name: /record movement/i }).at(-1) as HTMLElement);
    const posted = () => stub?.calls.find((call) => call.key === 'POST /api/stock/movements')?.body;
    const ok = (extra: Record<string, unknown> = {}) =>
      dataResponse({ movementId: 'm1', productId: PRODUCT_ID, resultingStock: '92.5', ...extra });

    it('offers purchase details for a stock entry and for nothing else', async () => {
      stub = stubFetch({ ...BASE, 'GET /api/stock': page([rice]) });
      renderWithProviders(<StockPage />, { user: admin });
      await open();

      expect(await screen.findByText(/purchase details/i)).toBeInTheDocument();

      // A price on stock that was never bought would move the product's cost.
      await userEvent.selectOptions(screen.getByLabelText(/movement type/i), 'ADJUSTMENT');
      expect(screen.queryByText(/purchase details/i)).not.toBeInTheDocument();
    });

    it('fills the cost in from the product’s purchase price, and follows the unit chosen', async () => {
      stub = stubFetch({ ...BASE, 'GET /api/products': pricedProductOptions, 'GET /api/stock': page([rice]) });
      renderWithProviders(<StockPage />, { user: admin });
      await open();

      await waitFor(() => expect(screen.getByLabelText(/^cost per bag$/i)).toHaveValue('2150.50'));

      // A carton holds 24 bags, so it costs 24 bags’ worth.
      await userEvent.selectOptions(screen.getByLabelText(/^unit$/i), 'ctn-unit');
      await waitFor(() => expect(screen.getByLabelText(/^cost per ctn$/i)).toHaveValue('51612.00'));
    });

    it('sends the filled-in cost as it is, and leaves a typed cost alone when the unit changes', async () => {
      stub = stubFetch({ ...BASE, 'GET /api/products': pricedProductOptions, 'GET /api/stock': page([rice]), 'POST /api/stock/movements': ok() });
      renderWithProviders(<StockPage />, { user: admin });
      await open();
      await waitFor(() => expect(screen.getByLabelText(/^cost per bag$/i)).toHaveValue('2150.50'));

      await userEvent.type(screen.getByLabelText(/^quantity$/i), '10');
      await submit();
      await waitFor(() => expect(posted()).toMatchObject({ unitCost: '2150.50' }));
    });

    it('keeps a cost the person typed, even when the unit changes afterwards', async () => {
      stub = stubFetch({ ...BASE, 'GET /api/products': pricedProductOptions, 'GET /api/stock': page([rice]) });
      renderWithProviders(<StockPage />, { user: admin });
      await open();
      await waitFor(() => expect(screen.getByLabelText(/^cost per bag$/i)).toHaveValue('2150.50'));

      await userEvent.clear(screen.getByLabelText(/^cost per bag$/i));
      await userEvent.type(screen.getByLabelText(/^cost per bag$/i), '2300');
      await userEvent.selectOptions(screen.getByLabelText(/^unit$/i), 'ctn-unit');

      expect(screen.getByLabelText(/^cost per ctn$/i)).toHaveValue('2300');
    });

    it('lets the cost be cleared for stock that simply turned up, sending no cost', async () => {
      stub = stubFetch({ ...BASE, 'GET /api/products': pricedProductOptions, 'GET /api/stock': page([rice]), 'POST /api/stock/movements': ok() });
      renderWithProviders(<StockPage />, { user: admin });
      await open();
      await waitFor(() => expect(screen.getByLabelText(/^cost per bag$/i)).toHaveValue('2150.50'));

      await userEvent.clear(screen.getByLabelText(/^cost per bag$/i));
      await userEvent.type(screen.getByLabelText(/^quantity$/i), '10');
      await submit();

      await waitFor(() => expect(posted()).toBeDefined());
      expect(posted()).not.toHaveProperty('unitCost');
    });

    it('sends the cost and the supplier, and leaves every total to the server', async () => {
      stub = stubFetch({ ...BASE, 'GET /api/stock': page([rice]), 'POST /api/stock/movements': ok() });
      renderWithProviders(<StockPage />, { user: admin });
      await open();

      await userEvent.type(screen.getByLabelText(/^quantity$/i), '40');
      await userEvent.type(screen.getByLabelText(/^cost per bag$/i), '2300');
      await userEvent.selectOptions(await screen.findByLabelText(/^supplier$/i), SUPPLIER_ID);

      // Shown before it is committed, so nobody saves a figure they cannot see:
      // 40 × 2,300 = 92,000, and who it will be owed to.
      expect(screen.getByText(/92,000\.00 will be added to what you owe Punjab Mills/i)).toBeInTheDocument();

      await submit();

      await waitFor(() => {
        // Never a total: the server multiplies, rounds, posts and averages.
        expect(posted()).toEqual({
          productId: PRODUCT_ID,
          movementType: 'ENTRY',
          quantity: '40',
          unitCost: '2300',
          supplierId: SUPPLIER_ID,
          notes: null,
        });
      });
    });

    it('prices a delivery in the unit it arrives in', async () => {
      stub = stubFetch({ ...BASE, 'GET /api/stock': page([rice]), 'POST /api/stock/movements': ok() });
      renderWithProviders(<StockPage />, { user: admin });
      await open();

      await userEvent.selectOptions(screen.getByLabelText(/^unit$/i), 'ctn-unit');

      // A carton price is entered as a carton price, not divided by hand into bags.
      expect(screen.getByLabelText(/^cost per ctn$/i)).toBeInTheDocument();

      await userEvent.type(screen.getByLabelText(/^quantity$/i), '2');
      await userEvent.type(screen.getByLabelText(/^cost per ctn$/i), '4800');
      await submit();

      await waitFor(() => expect(posted()).toMatchObject({ unitId: 'ctn-unit', unitCost: '4800' }));
    });

    it('records a priced entry with no supplier, sending no supplier', async () => {
      stub = stubFetch({ ...BASE, 'GET /api/stock': page([rice]), 'POST /api/stock/movements': ok() });
      renderWithProviders(<StockPage />, { user: admin });
      await open();

      await userEvent.type(screen.getByLabelText(/^quantity$/i), '10');
      await userEvent.type(screen.getByLabelText(/^cost per bag$/i), '2300');
      await submit();

      await waitFor(() => expect(posted()).toMatchObject({ unitCost: '2300' }));
      expect(posted()).not.toHaveProperty('supplierId');
    });

    it('refuses a supplier with no cost before anything is sent', async () => {
      stub = stubFetch({ ...BASE, 'GET /api/stock': page([rice]), 'POST /api/stock/movements': ok() });
      renderWithProviders(<StockPage />, { user: admin });
      await open();

      await userEvent.type(screen.getByLabelText(/^quantity$/i), '10');
      await userEvent.selectOptions(await screen.findByLabelText(/^supplier$/i), SUPPLIER_ID);
      await submit();

      // There would be nothing to add to what is owed.
      expect(await screen.findByText(/enter what it cost/i)).toBeInTheDocument();
      expect(posted()).toBeUndefined();
    });

    it('does not send a cost typed and then abandoned by changing the movement type', async () => {
      stub = stubFetch({ ...BASE, 'GET /api/stock': page([rice]), 'POST /api/stock/movements': ok() });
      renderWithProviders(<StockPage />, { user: admin });
      await open();

      await userEvent.type(screen.getByLabelText(/^cost per bag$/i), '2300');
      await userEvent.selectOptions(screen.getByLabelText(/movement type/i), 'ADJUSTMENT');
      await userEvent.selectOptions(screen.getByLabelText(/^direction$/i), 'IN');
      await userEvent.type(screen.getByLabelText(/^quantity$/i), '3');
      await submit();

      // The field is hidden, so the value in it must not travel: the server would
      // refuse it, and it would be a price put on stock nobody bought.
      await waitFor(() => expect(posted()).toBeDefined());
      expect(posted()).not.toHaveProperty('unitCost');
    });

    it('says what the purchase did to the supplier and to the cost price', async () => {
      stub = stubFetch({
        ...BASE,
        'GET /api/stock': page([rice]),
        'POST /api/stock/movements': ok({
          purchase: { totalCost: '92000', supplierName: 'Punjab Mills', costPrice: '2150', previousCostPrice: '2000' },
        }),
      });
      renderWithProviders(<StockPage />, { user: admin });
      await open();

      await userEvent.type(screen.getByLabelText(/^quantity$/i), '40');
      await userEvent.type(screen.getByLabelText(/^cost per bag$/i), '2300');
      await userEvent.selectOptions(await screen.findByLabelText(/^supplier$/i), SUPPLIER_ID);
      await submit();

      // The cost price moves on its own, so it is stated outright rather than left
      // to be discovered on a profit report a month later.
      const confirmation = await screen.findByRole('status');
      expect(confirmation).toHaveTextContent(/92,000\.00 was added to what you owe Punjab Mills/i);
      expect(confirmation).toHaveTextContent(/Cost price is now .*2,150\.00 per bag \(was .*2,000\.00\)/i);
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

  it('shows what a purchase cost and who it came from, and says when the price is only an estimate', async () => {
    const entry = (id: string, extra: Record<string, unknown>) => ({
      id,
      productId: PRODUCT_ID,
      productName: 'Basmati Rice 5kg',
      sku: 'RICE-5KG',
      unit: 'bag',
      movementType: 'ENTRY',
      direction: 'IN',
      quantity: '50',
      enteredUnit: 'bag',
      conversion: '1',
      enteredQuantity: '50',
      resultingStock: '92.5',
      referenceType: 'MANUAL',
      referenceId: null,
      notes: null,
      unitCost: null,
      totalCost: null,
      supplierName: null,
      costEstimated: false,
      createdByName: 'Owner',
      createdAt: '2026-09-03T10:00:00.000Z',
      ...extra,
    });

    stub = stubFetch({
      ...BASE,
      'GET /api/stock': page([rice]),
      [`GET /api/stock/${PRODUCT_ID}`]: dataResponse(detail),
      'GET /api/stock/movements': page([
        entry('m3', { unitCost: '2300', totalCost: '115000', supplierName: 'Punjab Mills' }),
        entry('m4', { unitCost: '2000', totalCost: '100000', costEstimated: true }),
      ]),
    });
    renderWithProviders(<StockPage />, { user: admin });

    const row = (await screen.findByText('Basmati Rice 5kg')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /history/i }));

    expect(await screen.findByText(/2,300\.00 \/ bag · Punjab Mills/)).toBeInTheDocument();
    // A price the migration filled in is not a price anyone paid, so it says so.
    expect(screen.getByText(/2,000\.00 \/ bag · estimated/)).toBeInTheDocument();
  });

  it('prints no cost line for an entry from before purchases were tracked', async () => {
    // The fixtures above carry none of the new fields at all, which is also what a
    // server build from before this feature sends. `undefined` is not a price.
    stub = stubFetch({
      ...BASE,
      'GET /api/stock': page([rice]),
      [`GET /api/stock/${PRODUCT_ID}`]: dataResponse(detail),
      'GET /api/stock/movements': movements,
    });
    renderWithProviders(<StockPage />, { user: admin });

    const row = (await screen.findByText('Basmati Rice 5kg')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /history/i }));
    await screen.findByText('Damaged in storage');

    expect(screen.queryByText(/undefined/)).not.toBeInTheDocument();
    expect(screen.queryByText(/· estimated/)).not.toBeInTheDocument();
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
