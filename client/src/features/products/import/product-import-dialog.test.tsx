import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { staffUser } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, StubResponse } from '@/test/api-mock';
import { Toaster } from '@/components/ui/toaster';
import { clearToasts } from '@/lib/toast';
import { ProductImportDialog } from './product-import-dialog';
import type { ImportReport } from './product-import.api';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
  clearToasts();
});

const user = staffUser({ id: 'u1', name: 'Sara' });

const spec = {
  fileTypes: ['.xlsx', '.csv'],
  maxRows: 2000,
  maxFileMegabytes: 5,
  columns: [
    { key: 'name', heading: 'Name', required: true, summary: 'The product name, 2 to 150 characters.', example: 'Basmati Rice 5kg', aliases: ['product name'], group: 'product' },
    { key: 'sku', heading: 'SKU', required: true, summary: 'A short code that is different for every product.', example: 'RICE-5KG', aliases: ['code'], group: 'product' },
    { key: 'category', heading: 'Category', required: true, summary: 'The name of a category.', example: 'Grains', aliases: [], group: 'product' },
    { key: 'unit', heading: 'Unit', required: false, summary: 'What stock is counted in.', example: 'bag', aliases: [], group: 'product' },
    { key: 'openingStock', heading: 'Opening Stock', required: false, summary: 'How many are on the shelf today.', example: '120', aliases: ['stock'], group: 'stock' },
    { key: 'packUnit', heading: 'Pack Unit', required: false, summary: 'A second way of selling the product.', example: 'ctn', aliases: [], group: 'pack' },
  ],
  categories: ['Grains', 'Spices'],
  units: ['bag', 'pcs'],
};

const clean: ImportReport = {
  dryRun: true,
  imported: false,
  summary: { rows: 4, create: 2, update: 1, skip: 1, withErrors: 0, openingStockProducts: 1, newCategories: [], newUnits: [] },
  issues: [],
  issueCount: 0,
  warnings: [],
  ignoredColumns: [],
  preview: [
    { row: 2, action: 'create', sku: 'RICE-5KG', name: 'Basmati Rice 5kg', category: 'Grains', unit: 'bag', purchasePrice: '900', sellingPrice: '1100', openingStock: '120' },
    { row: 3, action: 'skip', sku: 'OIL-1L', name: 'Cooking Oil', category: 'Grains', unit: '', purchasePrice: '5', sellingPrice: '6', openingStock: '' },
  ],
};

const mistakes: ImportReport = {
  ...clean,
  summary: { ...clean.summary, create: 1, update: 0, skip: 0, withErrors: 2 },
  issues: [
    { row: 3, column: 'Selling Price', message: 'Selling price must be an amount of 0 or more, with at most 2 decimal places.' },
    { row: 5, column: 'Category', message: 'There is no category called "Spicez".' },
  ],
  issueCount: 2,
};

const file = (name = 'products.csv') => new File(['Name,SKU\nRice,R-1'], name, { type: 'text/csv' });

const render = (routes: Record<string, StubResponse | (() => StubResponse)> = {}) => {
  stub = stubFetch({ 'GET /api/auth/me': dataResponse(user), 'GET /api/products/import/spec': dataResponse(spec), ...routes });
  return renderWithProviders(
    <>
      <ProductImportDialog open onClose={() => undefined} />
      <Toaster />
    </>,
    { user },
  );
};

const posts = () => stub?.calls.filter((call) => call.key === 'POST /api/products/import') ?? [];
const field = (call: { body: unknown } | undefined, name: string) => (call?.body as FormData | undefined)?.get(name);
const upload = (target = file()) => userEvent.upload(screen.getByLabelText(/product file/i), target);

describe('ProductImportDialog — the instructions', () => {
  it('tells you how the file must be set out before you choose anything', async () => {
    render();

    const dialog = await screen.findByRole('dialog', { name: /import products/i });
    expect(await within(dialog).findByText(/how the file must be set out/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/file \(\.xlsx\) or a/)).toBeInTheDocument();
    expect(within(dialog).getByText(/file \(\.csv\)\. an older \.xls/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/first row holds the column headings/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/one product on each row/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/2,000 products and 5 MB/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/nothing is imported/i)).toBeInTheDocument();
  });

  it('lists every column the importer accepts, which are required, what goes in them, and other names they answer to', async () => {
    render();

    const table = await screen.findByRole('table', { name: /columns accepted in a product import file/i });
    const rows = within(table).getAllByRole('row');
    const rowFor = (heading: string) => rows.find((row) => within(row).queryByRole('rowheader', { name: new RegExp(`^${heading}`) })) as HTMLElement;

    for (const heading of ['Name', 'SKU', 'Category']) expect(within(rowFor(heading)).getByText('Required')).toBeInTheDocument();
    for (const heading of ['Unit', 'Opening Stock', 'Pack Unit']) expect(within(rowFor(heading)).queryByText('Required')).not.toBeInTheDocument();

    expect(within(rowFor('SKU')).getByText('A short code that is different for every product.')).toBeInTheDocument();
    expect(within(rowFor('SKU')).getByText('RICE-5KG')).toBeInTheDocument();
    expect(within(rowFor('Name')).getByText(/also accepted as: product name/i)).toBeInTheDocument();
    // Grouped the way the template is.
    expect(within(table).getByText('The product')).toBeInTheDocument();
    expect(within(table).getByText('Stock')).toBeInTheDocument();
    expect(within(table).getByText(/a second way of selling it/i)).toBeInTheDocument();
  });

  it('shows the shop’s own categories and units, and offers the template in both formats', async () => {
    render();

    expect(await screen.findByText('Spices')).toBeInTheDocument();
    expect(screen.getByText('pcs')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /download excel template/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /download csv template/i })).toBeInTheDocument();
  });

  it('cannot import until a file has been chosen and checked', async () => {
    render();
    await screen.findByText(/how the file must be set out/i);

    expect(screen.getByRole('button', { name: /^import$/i })).toBeDisabled();
    expect(posts()).toHaveLength(0);
  });

  it('says so when the instructions cannot be loaded', async () => {
    render({ 'GET /api/products/import/spec': errorResponse(500, 'INTERNAL_ERROR', 'Something went wrong.') });

    expect(await screen.findByText('Something went wrong.')).toBeInTheDocument();
  });
});

describe('ProductImportDialog — checking and importing', () => {
  it('checks a chosen file straight away without saving, and shows what would happen', async () => {
    render({ 'POST /api/products/import': dataResponse(clean) });
    await screen.findByText(/how the file must be set out/i);

    await upload();

    expect(await screen.findByText(/the file is ready to import/i)).toBeInTheDocument();
    expect(posts()).toHaveLength(1);
    expect(field(posts()[0], 'dryRun')).toBe('true');
    expect(field(posts()[0], 'mode')).toBe('skip');
    expect(field(posts()[0], 'createMissing')).toBe('false');
    expect((field(posts()[0], 'file') as File).name).toBe('products.csv');

    const summary = screen.getByRole('list', { name: /summary of the file/i });
    expect(within(summary).getByText('4 rows read')).toBeInTheDocument();
    expect(within(summary).getByText('2 new')).toBeInTheDocument();
    expect(within(summary).getByText('1 to update')).toBeInTheDocument();
    expect(within(summary).getByText(/1 already exist, left as they are/)).toBeInTheDocument();
    expect(within(summary).getByText('1 product with opening stock')).toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: /preview of the file/i })).getByText('Basmati Rice 5kg')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /import 3 products/i })).toBeEnabled();
  });

  it('imports on the button, sends the file again for real, and says what was done', async () => {
    const done: ImportReport = { ...clean, dryRun: false, imported: true };
    let call = 0;
    render({ 'POST /api/products/import': () => dataResponse(call++ === 0 ? clean : done) });
    await screen.findByText(/how the file must be set out/i);
    await upload();
    await userEvent.click(await screen.findByRole('button', { name: /import 3 products/i }));

    expect(await screen.findByText('Import complete')).toBeInTheDocument();
    expect(posts()).toHaveLength(2);
    expect(field(posts()[1], 'dryRun')).toBe('false');
    expect((field(posts()[1], 'file') as File).name).toBe('products.csv');
    expect(screen.getByText(/2 new products added, 1 existing product updated, 1 product left as they were/i)).toBeInTheDocument();
    expect(screen.getByText(/opening stock was recorded for 1 product/i)).toBeInTheDocument();
    // And a toast, for someone who has looked away.
    expect(await screen.findByText('2 products imported')).toBeInTheDocument();
  });

  it('lists every mistake with its row and column, and will not import', async () => {
    render({ 'POST /api/products/import': dataResponse(mistakes) });
    await screen.findByText(/how the file must be set out/i);

    await upload();

    expect(await screen.findByText(/the file has mistakes — nothing will be imported until they are fixed/i)).toBeInTheDocument();
    const table = screen.getByRole('table', { name: /mistakes found in the file/i });
    const first = within(table).getByText(/selling price must be an amount/i).closest('tr') as HTMLElement;
    expect(within(first).getByText('3')).toBeInTheDocument();
    expect(within(first).getByText('Selling Price')).toBeInTheDocument();
    const second = within(table).getByText(/no category called "Spicez"/).closest('tr') as HTMLElement;
    expect(within(second).getByText('5')).toBeInTheDocument();
    expect(within(second).getByText('Category')).toBeInTheDocument();
    expect(screen.getByText('2 mistakes to fix')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^import$/i })).toBeDisabled();
  });

  it('shows the server’s reason when the whole file cannot be read', async () => {
    render({ 'POST /api/products/import': errorResponse(422, 'UNPROCESSABLE', 'The file is missing the columns: SKU, Category. The first row must hold the column headings.') });
    await screen.findByText(/how the file must be set out/i);

    await upload();

    expect(await screen.findByRole('alert')).toHaveTextContent(/missing the columns: SKU, Category/);
    expect(screen.getByRole('button', { name: /^import$/i })).toBeDisabled();
  });

  it('checks again when an option changes, with the new option', async () => {
    render({ 'POST /api/products/import': dataResponse(clean) });
    await screen.findByText(/how the file must be set out/i);
    await upload();
    await screen.findByText(/the file is ready to import/i);

    await userEvent.click(screen.getByRole('radio', { name: /update it from the file/i }));
    await waitFor(() => expect(posts()).toHaveLength(2));
    expect(field(posts()[1], 'mode')).toBe('update');

    await userEvent.click(screen.getByRole('checkbox', { name: /add categories and units that do not exist yet/i }));
    await waitFor(() => expect(posts()).toHaveLength(3));
    expect(field(posts()[2], 'createMissing')).toBe('true');
    expect(field(posts()[2], 'mode')).toBe('update');
    expect(posts().every((call) => field(call, 'dryRun') === 'true')).toBe(true);
  });

  it('shows the answer to the latest choice, not to an earlier one that arrives late', async () => {
    let call = 0;
    render({
      'POST /api/products/import': () =>
        call++ === 0
          ? { status: 200, body: { data: mistakes }, delay: 150 }
          : { status: 200, body: { data: clean } },
    });
    await screen.findByText(/how the file must be set out/i);

    await upload();
    await userEvent.click(screen.getByRole('radio', { name: /update it from the file/i }));

    expect(await screen.findByText(/the file is ready to import/i)).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(screen.getByText(/the file is ready to import/i)).toBeInTheDocument();
    expect(screen.queryByText(/the file has mistakes/i)).not.toBeInTheDocument();
  });

  it('reports a file that now fails when the catalogue changed between the check and the import', async () => {
    let call = 0;
    render({
      'POST /api/products/import': () =>
        dataResponse(call++ === 0 ? clean : { ...mistakes, dryRun: false }),
    });
    await screen.findByText(/how the file must be set out/i);
    await upload();
    await userEvent.click(await screen.findByRole('button', { name: /import 3 products/i }));

    expect(await screen.findByText(/the file has mistakes/i)).toBeInTheDocument();
    expect(screen.queryByText('Import complete')).not.toBeInTheDocument();
  });

  it('can start again with another file after an import', async () => {
    let call = 0;
    render({ 'POST /api/products/import': () => dataResponse(call++ === 0 ? clean : { ...clean, dryRun: false, imported: true }) });
    await screen.findByText(/how the file must be set out/i);
    await upload();
    await userEvent.click(await screen.findByRole('button', { name: /import 3 products/i }));
    await screen.findByText('Import complete');

    await userEvent.click(screen.getByRole('button', { name: /import another file/i }));

    expect(await screen.findByLabelText(/product file/i)).toBeInTheDocument();
    expect(screen.queryByText('Import complete')).not.toBeInTheDocument();
  });

  it('says there is nothing to do when every product already exists', async () => {
    render({
      'POST /api/products/import': dataResponse({ ...clean, summary: { ...clean.summary, create: 0, update: 0, skip: 4, openingStockProducts: 0 }, preview: [] }),
    });
    await screen.findByText(/how the file must be set out/i);

    await upload();

    expect(await screen.findByText(/every product in this file already exists/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^import$/i })).toBeDisabled();
  });

  it('lists what will be added to Settings, and any warnings', async () => {
    render({
      'POST /api/products/import': dataResponse({
        ...clean,
        summary: { ...clean.summary, newCategories: ['Beverages'], newUnits: ['packet'] },
        warnings: ['These columns are not used and were ignored: Colour.'],
      }),
    });
    await screen.findByText(/how the file must be set out/i);

    await upload();

    expect(await screen.findByText(/these will be added to settings/i)).toHaveTextContent(/categories Beverages · units packet/);
    expect(screen.getByText(/these columns are not used and were ignored: Colour/i)).toBeInTheDocument();
  });
});
