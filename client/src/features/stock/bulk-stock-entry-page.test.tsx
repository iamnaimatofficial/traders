import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { administrator } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, StubResponse } from '@/test/api-mock';
import { Toaster } from '@/components/ui/toaster';
import { clearToasts } from '@/lib/toast';
import { BulkStockEntryPage } from './bulk-stock-entry-page';
import type { BulkEntryResult } from './stock.api';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
  clearToasts();
});

const admin = administrator({ id: 'u1', name: 'Owner' });

const RICE = '55555555-5555-4555-8555-555555555555';
const FLOUR = '66666666-6666-4666-8666-666666666666';
const BAG = '77777777-7777-4777-8777-777777777777';
const CTN = '88888888-8888-4888-8888-888888888888';
const SUPPLIER = '99999999-9999-4999-8999-999999999999';

const page = (rows: unknown[]): StubResponse => ({
  status: 200,
  body: { data: rows, meta: { total: rows.length, page: 1, pageSize: 100, pageCount: 1 } },
});

const rice = {
  id: RICE,
  name: 'Rice 5kg',
  sku: 'RICE-5KG',
  barcode: '111',
  baseUnitId: BAG,
  unit: 'bag',
  units: [{ id: 'pu1', unitId: CTN, unitName: 'ctn', conversion: '10', sellingPrice: '1200', wholesalePrice: null, barcode: 'CTN-111' }],
  currentStock: '100',
  sellingPrice: '125',
  purchasePrice: '2000.00',
  imagePath: null,
};
const flour = {
  id: FLOUR,
  name: 'Flour 10kg',
  sku: 'FLOUR-10',
  barcode: null,
  baseUnitId: BAG,
  unit: 'bag',
  units: [],
  currentStock: '5',
  sellingPrice: '60',
  purchasePrice: '50.00',
  imagePath: null,
};

const BASE = {
  'GET /api/auth/me': dataResponse(admin),
  'GET /api/products': page([rice, flour]),
  'GET /api/suppliers': page([{ id: SUPPLIER, companyName: 'Punjab Mills', contactPerson: null }]),
  'GET /api/business': dataResponse({ id: 'b1', currency: 'PKR', name: 'Naimat Traders' }),
};

const recorded: BulkEntryResult = {
  batchId: 'b',
  replayed: false,
  lines: [
    { index: 0, productId: RICE, productName: 'Rice 5kg', quantity: '3', unitName: 'ctn', baseQuantity: '30', baseUnitName: 'bag', resultingStock: '130', totalCost: '60000' },
    { index: 1, productId: FLOUR, productName: 'Flour 10kg', quantity: '20', unitName: 'bag', baseQuantity: '20', baseUnitName: 'bag', resultingStock: '25', totalCost: null },
  ],
  totalCost: '60000',
  supplierName: 'Punjab Mills',
  costChanges: [{ productId: RICE, productName: 'Rice 5kg', previous: '2000', current: '2136.36' }],
};

const render = (routes: Record<string, StubResponse | (() => StubResponse)> = {}) => {
  stub = stubFetch({ ...BASE, ...routes });
  return renderWithProviders(
    <>
      <BulkStockEntryPage />
      <Toaster />
    </>,
    { user: admin },
  );
};

const posts = () => stub?.calls.filter((call) => call.key === 'POST /api/stock/movements/bulk') ?? [];
const body = (index = 0) => posts()[index]?.body as {
  batchId: string;
  supplierId?: string;
  notes: string | null;
  lines: Record<string, unknown>[];
};

/** Adds a product the way a person does: type part of it, take the row. */
async function add(term: string, name: RegExp) {
  const box = await screen.findByRole('combobox', { name: /add a product/i });
  await userEvent.click(box);
  await userEvent.type(box, term);
  await userEvent.click(await screen.findByRole('option', { name }));
}

const submit = () => userEvent.click(screen.getByRole('button', { name: /record stock for/i }));

describe('BulkStockEntryPage — adding products', () => {
  it('starts empty, and cannot be recorded until a product is added', async () => {
    render();

    expect(await screen.findByText(/nothing added yet/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^record stock$/i })).toBeDisabled();
  });

  it('adds a product from a search, with one for the quantity and the product’s own cost', async () => {
    render();

    await add('rice', /rice 5kg\s*bag ·/i);

    const row = (await screen.findByLabelText('Line 1 quantity')).closest('tr') as HTMLElement;
    expect(screen.getByLabelText('Line 1 quantity')).toHaveValue('1');
    expect(screen.getByLabelText('Line 1 cost per unit')).toHaveValue('2000.00');
    expect(within(row).getByText('Rice 5kg')).toBeInTheDocument();
    // What it holds now, and what it will hold once this is recorded.
    expect(within(row).getByText(/100 bag on hand → 101/)).toBeInTheDocument();
  });

  it('adds one to the quantity when the same product and unit is added again, as a scanner would', async () => {
    render();

    await add('rice', /rice 5kg\s*bag ·/i);
    await add('rice', /rice 5kg\s*bag ·/i);
    await add('111', /rice 5kg\s*bag ·/i);

    expect(screen.queryByLabelText('Line 2 quantity')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Line 1 quantity')).toHaveValue('3');
  });

  it('finds the carton by the carton’s own barcode and adds the carton, priced as a carton', async () => {
    render();

    const box = await screen.findByRole('combobox', { name: /add a product/i });
    await userEvent.click(box);
    await userEvent.type(box, 'CTN-111');
    const options = within(await screen.findByRole('listbox')).getAllByRole('option');
    expect(options).toHaveLength(1);
    await userEvent.click(options[0] as HTMLElement);

    expect(screen.getByLabelText('Line 1 unit')).toHaveValue(CTN);
    // A carton holds ten bags, so it costs ten bags’ worth.
    expect(screen.getByLabelText('Line 1 cost per unit')).toHaveValue('20000.00');
  });

  it('keeps one line for a product in each unit', async () => {
    render();

    await add('rice', /rice 5kg\s*bag ·/i);
    await add('rice', /rice 5kg\s*ctn/i);

    expect(screen.getByLabelText('Line 2 quantity')).toBeInTheDocument();
  });

  it('follows the unit with the cost until a cost has been typed, then leaves it alone', async () => {
    render();
    await add('rice', /rice 5kg\s*bag ·/i);
    await add('flour', /flour 10kg/i);

    await userEvent.selectOptions(screen.getByLabelText('Line 1 unit'), CTN);
    expect(screen.getByLabelText('Line 1 cost per unit')).toHaveValue('20000.00');

    await userEvent.clear(screen.getByLabelText('Line 1 cost per unit'));
    await userEvent.type(screen.getByLabelText('Line 1 cost per unit'), '19500');
    await userEvent.selectOptions(screen.getByLabelText('Line 1 unit'), '');
    expect(screen.getByLabelText('Line 1 cost per unit')).toHaveValue('19500');
    // The other line was never touched.
    expect(screen.getByLabelText('Line 2 cost per unit')).toHaveValue('50.00');
  });

  it('removes a line', async () => {
    render();
    await add('rice', /rice 5kg\s*bag ·/i);
    await add('flour', /flour 10kg/i);

    await userEvent.click(screen.getByRole('button', { name: /remove line 1, rice 5kg/i }));

    expect(screen.queryByLabelText('Line 2 quantity')).not.toBeInTheDocument();
    expect(screen.getByText('Flour 10kg')).toBeInTheDocument();
  });

  it('shows what the delivery costs, and who will be owed it', async () => {
    render();
    await add('rice', /rice 5kg\s*bag ·/i);
    await userEvent.clear(screen.getByLabelText('Line 1 quantity'));
    await userEvent.type(screen.getByLabelText('Line 1 quantity'), '3');
    await userEvent.selectOptions(await screen.findByLabelText(/^supplier$/i), SUPPLIER);

    // 3 × 2,000
    expect(screen.getByText(/6,000\.00 will be added to what you owe Punjab Mills/i)).toBeInTheDocument();
  });
});

describe('BulkStockEntryPage — recording', () => {
  it('sends every line in one request, with a batch id, leaving out what was not given', async () => {
    render({ 'POST /api/stock/movements/bulk': dataResponse(recorded, 201) });
    await add('rice', /rice 5kg\s*ctn/i);
    await add('flour', /flour 10kg/i);
    await userEvent.clear(screen.getByLabelText('Line 1 quantity'));
    await userEvent.type(screen.getByLabelText('Line 1 quantity'), '3');
    await userEvent.clear(screen.getByLabelText('Line 2 quantity'));
    await userEvent.type(screen.getByLabelText('Line 2 quantity'), '20');
    // Stock that simply turned up: no cost.
    await userEvent.clear(screen.getByLabelText('Line 2 cost per unit'));
    await userEvent.type(screen.getByLabelText(/^notes$/i), 'Invoice 4471');

    await submit();

    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(body()).toEqual({
      batchId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      notes: 'Invoice 4471',
      lines: [
        { productId: RICE, unitId: CTN, quantity: '3', unitCost: '20000.00' },
        { productId: FLOUR, quantity: '20' },
      ],
    });
  });

  it('names the supplier when there is one', async () => {
    render({ 'POST /api/stock/movements/bulk': dataResponse(recorded, 201) });
    await add('flour', /flour 10kg/i);
    await userEvent.selectOptions(await screen.findByLabelText(/^supplier$/i), SUPPLIER);

    await submit();

    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(body()).toMatchObject({ supplierId: SUPPLIER, notes: null, lines: [{ productId: FLOUR, quantity: '1', unitCost: '50.00' }] });
  });

  it('will not send a supplier’s delivery with a line that has no cost, and says which line', async () => {
    render();
    await add('rice', /rice 5kg\s*bag ·/i);
    await add('flour', /flour 10kg/i);
    await userEvent.selectOptions(await screen.findByLabelText(/^supplier$/i), SUPPLIER);
    await userEvent.clear(screen.getByLabelText('Line 2 cost per unit'));

    await submit();

    expect(await screen.findByText(/enter what it cost, so it can be added to what you owe this supplier/i)).toBeInTheDocument();
    expect(posts()).toHaveLength(0);
  });

  it('refuses a missing or zero quantity before sending anything', async () => {
    render();
    await add('rice', /rice 5kg\s*bag ·/i);
    await userEvent.clear(screen.getByLabelText('Line 1 quantity'));
    await submit();
    expect(await screen.findByText('Quantity is required.')).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Line 1 quantity'), '0');
    await submit();
    expect(await screen.findByText('Quantity must be greater than zero.')).toBeInTheDocument();
    expect(posts()).toHaveLength(0);
  });

  it('shows what was recorded, including what each product now holds and its new cost', async () => {
    render({ 'POST /api/stock/movements/bulk': dataResponse(recorded, 201) });
    await add('rice', /rice 5kg\s*ctn/i);

    await submit();

    expect(await screen.findByRole('heading', { name: 'Stock recorded for 2 lines' })).toBeInTheDocument();
    expect(screen.getByText(/total cost rs 60,000\.00, added to what you owe punjab mills/i)).toBeInTheDocument();
    const table = screen.getByRole('table', { name: /stock recorded, by product/i });
    const riceRow = within(table).getByText('Rice 5kg').closest('tr') as HTMLElement;
    expect(within(riceRow).getByText(/3 ctn/)).toBeInTheDocument();
    expect(within(riceRow).getByText(/= 30 bag/)).toBeInTheDocument();
    expect(within(riceRow).getByText(/130 bag/)).toBeInTheDocument();
    expect(screen.getByText(/rs 2,000\.00 →/i)).toBeInTheDocument();
    // And the toast, for someone who looked away.
    expect(await screen.findAllByText('Stock recorded for 2 lines')).toHaveLength(2);
  });

  it('says so when the delivery had already been recorded, rather than claiming it was added', async () => {
    render({ 'POST /api/stock/movements/bulk': dataResponse({ ...recorded, replayed: true, costChanges: [] }, 200) });
    await add('rice', /rice 5kg\s*bag ·/i);

    await submit();

    expect(await screen.findByRole('heading', { name: /this delivery was already recorded/i })).toBeInTheDocument();
    // On the page, and again in the toast.
    expect(screen.getAllByText(/nothing was added again/i).length).toBeGreaterThanOrEqual(1);
  });

  it('starts a new delivery with a new batch id, so it is not mistaken for the last one', async () => {
    render({ 'POST /api/stock/movements/bulk': dataResponse(recorded, 201) });
    await add('flour', /flour 10kg/i);
    await submit();
    await userEvent.click(await screen.findByRole('button', { name: /enter another delivery/i }));

    await add('flour', /flour 10kg/i);
    await submit();

    await waitFor(() => expect(posts()).toHaveLength(2));
    expect(body(0).batchId).not.toBe(body(1).batchId);
  });
});

describe('BulkStockEntryPage — when the server says no, or does not answer', () => {
  it('puts each problem on its own line, and says how many, recording nothing', async () => {
    render({
      'POST /api/stock/movements/bulk': errorResponse(422, 'VALIDATION_ERROR', '2 lines need attention. Nothing was recorded — fix them and send the delivery again.', {
        'lines.0.productId': ['That product is inactive, so its stock cannot be changed.'],
        'lines.1.quantity': ['That quantity comes to nothing in the product’s own unit.'],
      }),
    });
    await add('rice', /rice 5kg\s*bag ·/i);
    await add('flour', /flour 10kg/i);

    await submit();

    expect(await screen.findByText(/2 lines need attention\. nothing was recorded/i)).toBeInTheDocument();
    const first = screen.getByLabelText('Line 1 quantity').closest('tr') as HTMLElement;
    const second = screen.getByLabelText('Line 2 quantity').closest('tr') as HTMLElement;
    expect(within(first).getByText(/product is inactive/i)).toBeInTheDocument();
    expect(within(second).getByText(/comes to nothing/i)).toBeInTheDocument();
  });

  it('presses once: a second press while it is being recorded sends nothing more', async () => {
    render({ 'POST /api/stock/movements/bulk': { status: 201, body: { data: recorded }, delay: 200 } });
    await add('flour', /flour 10kg/i);
    const button = screen.getByRole('button', { name: /record stock for/i });

    await userEvent.click(button);
    await userEvent.click(button);
    await userEvent.dblClick(button);

    await screen.findByRole('heading', { name: /stock recorded for/i });
    expect(posts()).toHaveLength(1);
  });

  it('sends the same batch id again when a failed attempt is retried, so it cannot be received twice', async () => {
    let attempt = 0;
    render({
      'POST /api/stock/movements/bulk': () => (attempt++ === 0 ? errorResponse(500, 'INTERNAL_ERROR', 'Something went wrong.') : dataResponse(recorded, 201)),
    });
    await add('flour', /flour 10kg/i);

    await submit();
    expect(await screen.findByText('Something went wrong.')).toBeInTheDocument();
    await submit();

    await screen.findByRole('heading', { name: /stock recorded for/i });
    expect(posts()).toHaveLength(2);
    expect(body(0).batchId).toBe(body(1).batchId);
  });

  it('says so when there are no products to receive', async () => {
    render({ 'GET /api/products': page([]) });

    expect(await screen.findByText(/there are no active products/i)).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: /add a product/i })).toBeDisabled();
  });
});
