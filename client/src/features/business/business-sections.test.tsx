import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub } from '@/test/api-mock';
import { BusinessDetailsSection } from './business-details-section';
import { DayAndCashSection } from './day-and-cash-section';
import { InvoicingSection } from './invoicing-section';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const customerTypes = {
  status: 200,
  body: {
    data: [{ id: 'ct1', name: 'Regular', active: true, customerCount: 0 }],
    meta: { total: 1, page: 1, pageSize: 100, pageCount: 1 },
  },
};

const settings = {
  id: 'b1',
  name: 'Naimat Traders',
  logoPath: null,
  uploadsEnabled: true,
  address: '12 Market Road',
  phones: [{ id: 'p1', label: 'Shop', number: '+92 300 1234567' }],
  invoicePrefix: 'NT-',
  currency: 'PKR',
  timezone: 'Asia/Karachi',
  defaultCustomerTypeId: null,
  defaultPaymentMethod: 'Cash',
  lowStockThreshold: '5',
  openingCashBalance: '12500.00',
  openingCashDate: '2026-09-01T00:00:00.000Z',
  invoiceNote: 'Please check the stock and amount on the spot.',
  invoiceShowSku: true,
  slipPaper: 'OFF',
  slipAfterSale: false,
  barcodeScanner: false,
  onlineMinimumOrder: '1000',
  updatedAt: '2026-09-01T10:00:00.000Z',
};

const sentBody = () => stub?.calls.find((call) => call.key === 'PUT /api/business')?.body;
const saveButton = () => screen.getByRole('button', { name: 'Save changes' });

describe('Business details', () => {
  it('shows a loading state, then fills the form from the server', async () => {
    stub = stubFetch({ 'GET /api/business': dataResponse(settings) });
    renderWithProviders(<BusinessDetailsSection />, { withSession: false });

    expect(screen.getByRole('status')).toHaveTextContent(/loading business settings/i);
    expect(await screen.findByLabelText(/business name/i)).toHaveValue('Naimat Traders');
    expect(screen.getByLabelText('Phone 1 number')).toHaveValue('+92 300 1234567');
  });

  it('renders an error state with a retry when loading fails', async () => {
    stub = stubFetch({
      'GET /api/business': errorResponse(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.'),
    });
    renderWithProviders(<BusinessDetailsSection />, { withSession: false });

    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong. Please try again.');
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  it('keeps Save and Discard disabled until something actually changes', async () => {
    stub = stubFetch({ 'GET /api/business': dataResponse(settings) });
    renderWithProviders(<BusinessDetailsSection />, { withSession: false });

    const name = await screen.findByLabelText(/business name/i);
    expect(saveButton()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Discard' })).toBeDisabled();
    expect(screen.getByText('All changes saved')).toBeInTheDocument();

    await userEvent.type(name, ' & Sons');

    await waitFor(() => expect(saveButton()).toBeEnabled());
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
  });

  it('Discard puts back the saved values and the bar reads All changes saved again', async () => {
    stub = stubFetch({ 'GET /api/business': dataResponse(settings) });
    renderWithProviders(<BusinessDetailsSection />, { withSession: false });

    const name = await screen.findByLabelText(/business name/i);
    await userEvent.clear(name);
    await userEvent.type(name, 'Someone Else');
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));

    expect(name).toHaveValue('Naimat Traders');
    expect(screen.getByText('All changes saved')).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
  });

  it('sends blank optional fields as null rather than empty strings', async () => {
    stub = stubFetch({
      'GET /api/business': dataResponse(settings),
      'PUT /api/business': dataResponse({ ...settings, address: null, phones: [] }),
    });
    renderWithProviders(<BusinessDetailsSection />, { withSession: false });

    await userEvent.clear(await screen.findByLabelText(/^address$/i));
    // Removing the only number must send an empty list, not a blank row.
    await userEvent.click(screen.getByRole('button', { name: /remove phone 1/i }));
    await userEvent.click(saveButton());

    await waitFor(() => expect(sentBody()).toMatchObject({ address: null, phones: [] }));
  });

  it('maps a server field error back onto the input that caused it', async () => {
    stub = stubFetch({
      'GET /api/business': dataResponse(settings),
      'PUT /api/business': errorResponse(422, 'VALIDATION_ERROR', 'Please correct the highlighted fields.', {
        name: ['That business name is not allowed.'],
      }),
    });
    renderWithProviders(<BusinessDetailsSection />, { withSession: false });

    const name = await screen.findByLabelText(/business name/i);
    await userEvent.clear(name);
    await userEvent.type(name, 'Naimat Traders Limited');
    await userEvent.click(saveButton());

    expect(await screen.findByText('That business name is not allowed.')).toBeInTheDocument();
    expect(name).toHaveAttribute('aria-invalid', 'true');
  });

  it('confirms the save and disables Save once the form is clean again', async () => {
    stub = stubFetch({
      'GET /api/business': dataResponse(settings),
      'PUT /api/business': dataResponse({ ...settings, name: 'Naimat Traders Limited' }),
    });
    renderWithProviders(<BusinessDetailsSection />, { withSession: false });

    const name = await screen.findByLabelText(/business name/i);
    await userEvent.clear(name);
    await userEvent.type(name, 'Naimat Traders Limited');
    await userEvent.click(saveButton());

    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
  });

  it('the business card follows the name as it is typed', async () => {
    stub = stubFetch({ 'GET /api/business': dataResponse(settings) });
    renderWithProviders(<BusinessDetailsSection />, { withSession: false });

    const name = await screen.findByLabelText(/business name/i);
    await userEvent.type(name, ' & Sons');

    const card = screen.getByRole('region', { name: 'Your business' });
    expect(within(card).getByText('Naimat Traders & Sons')).toBeInTheDocument();
  });

  it('rejects an oversized logo in the browser before uploading', async () => {
    stub = stubFetch({ 'GET /api/business': dataResponse(settings) });
    renderWithProviders(<BusinessDetailsSection />, { withSession: false });

    await screen.findByLabelText(/business name/i);
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const large = new File([new Uint8Array(3 * 1024 * 1024)], 'logo.png', { type: 'image/png' });

    await userEvent.upload(input, large);

    expect(await screen.findByText(/smaller than 2 MB/i)).toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === 'POST /api/business/logo')).toBe(false);
  });

  it('offers no way to upload when the deployment cannot keep a file', async () => {
    // A serverless host discards its filesystem between requests, so an upload
    // there would appear to succeed and then be gone. The control is withdrawn
    // rather than disabled: an explanation with no button answers the question a
    // disabled button raises.
    stub = stubFetch({ 'GET /api/business': dataResponse({ ...settings, uploadsEnabled: false }) });
    renderWithProviders(<BusinessDetailsSection />, { withSession: false });

    expect(await screen.findByText(/does not store uploaded files/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /upload logo/i })).not.toBeInTheDocument();
    expect(document.querySelector('input[type="file"]')).toBeNull();
  });

  it('previews the logo that documents will actually print', async () => {
    stub = stubFetch({ 'GET /api/business': dataResponse({ ...settings, uploadsEnabled: false }) });
    renderWithProviders(<BusinessDetailsSection />, { withSession: false });

    // Not an empty box: a shopkeeper who cannot upload still needs to see what
    // goes out on their invoices.
    const logo = await screen.findByRole('img', { name: /naimat traders logo/i });
    expect(logo.getAttribute('src')).toBeTruthy();
  });
});

describe('Invoices and printing', () => {
  it('reflects the SKU switch and sends the change', async () => {
    stub = stubFetch({
      'GET /api/business': dataResponse(settings),
      'PUT /api/business': dataResponse({ ...settings, invoiceShowSku: false }),
    });
    renderWithProviders(<InvoicingSection />, { withSession: false });

    const toggle = await screen.findByLabelText(/print skus on invoices/i);
    expect(toggle).toBeChecked();

    await userEvent.click(toggle);
    await userEvent.click(saveButton());

    // Sent explicitly rather than omitted: an absent boolean would be read as
    // "no opinion" and the server would reject the body.
    await waitFor(() => expect(sentBody()).toMatchObject({ invoiceShowSku: false }));
  });

  it('turns on the thermal printer with its roll, and the slip after each sale', async () => {
    stub = stubFetch({
      'GET /api/business': dataResponse(settings),
      'PUT /api/business': dataResponse({ ...settings, slipPaper: 'MM80', slipAfterSale: true }),
    });
    renderWithProviders(<InvoicingSection />, { withSession: false });

    const paper = await screen.findByLabelText('Thermal printer');
    expect(paper).toHaveValue('OFF');
    expect(within(paper).getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Off: print A4 invoices only',
      '80 mm roll',
      '58 mm roll',
    ]);
    // With no printer there is no slip to open.
    const afterSale = screen.getByLabelText(/open the slip after each sale/i);
    expect(afterSale).toBeDisabled();

    await userEvent.selectOptions(paper, 'MM80');
    expect(afterSale).toBeEnabled();
    await userEvent.click(afterSale);
    await userEvent.click(saveButton());

    await waitFor(() => expect(sentBody()).toMatchObject({ slipPaper: 'MM80', slipAfterSale: true }));
  });

  it('turns on the scan box for a barcode scanner on New sale', async () => {
    stub = stubFetch({
      'GET /api/business': dataResponse(settings),
      'PUT /api/business': dataResponse({ ...settings, barcodeScanner: true }),
    });
    renderWithProviders(<InvoicingSection />, { withSession: false });

    const scanner = await screen.findByLabelText(/show a scan box on new sale/i);
    expect(scanner).not.toBeChecked();

    await userEvent.click(scanner);
    await userEvent.click(saveButton());

    await waitFor(() => expect(sentBody()).toMatchObject({ barcodeScanner: true }));
  });

  it('rejects an invalid invoice prefix before it reaches the API', async () => {
    stub = stubFetch({ 'GET /api/business': dataResponse(settings) });
    renderWithProviders(<InvoicingSection />, { withSession: false });

    const prefix = await screen.findByLabelText(/invoice prefix/i);
    await userEvent.clear(prefix);
    await userEvent.type(prefix, '../etc');
    await userEvent.click(saveButton());

    expect(await screen.findByText(/letters, numbers, hyphens and slashes only/i)).toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === 'PUT /api/business')).toBe(false);
  });

  it('sends the saved letterhead untouched when only the prefix changes', async () => {
    stub = stubFetch({
      'GET /api/business': dataResponse(settings),
      'PUT /api/business': dataResponse({ ...settings, invoicePrefix: 'NTR-' }),
    });
    renderWithProviders(<InvoicingSection />, { withSession: false });

    const prefix = await screen.findByLabelText(/invoice prefix/i);
    await userEvent.clear(prefix);
    await userEvent.type(prefix, 'NTR-');
    await userEvent.click(saveButton());

    // The whole record is replaced, so a section that dropped the fields it does
    // not show would wipe the letterhead.
    await waitFor(() =>
      expect(sentBody()).toMatchObject({
        invoicePrefix: 'NTR-',
        name: 'Naimat Traders',
        address: '12 Market Road',
        phones: [{ label: 'Shop', number: '+92 300 1234567' }],
        openingCashBalance: '12500.00',
        openingCashDate: '2026-09-01',
      }),
    );
  });
});

describe('Day, stock and cash', () => {
  it('fills the time zone, low stock threshold and opening position from the server', async () => {
    stub = stubFetch({ 'GET /api/business': dataResponse(settings), 'GET /api/customer-types': customerTypes });
    renderWithProviders(<DayAndCashSection />, { withSession: false });

    expect(await screen.findByLabelText(/low stock threshold/i)).toHaveValue(5);
    expect(screen.getByLabelText(/time zone/i)).toHaveValue('Asia/Karachi');
    expect(screen.getByLabelText(/opening cash balance/i)).toHaveValue('12500.00');
    // The column is a date, so only the day reaches the input, written day first.
    expect(screen.getByLabelText(/counted on/i)).toHaveValue('01-09-2026');
  });

  it('sends a change to the opening cash as a decimal string', async () => {
    stub = stubFetch({
      'GET /api/business': dataResponse(settings),
      'GET /api/customer-types': customerTypes,
      'PUT /api/business': dataResponse({ ...settings, openingCashBalance: '9000.50' }),
    });
    renderWithProviders(<DayAndCashSection />, { withSession: false });

    const balance = await screen.findByLabelText(/opening cash balance/i);
    await userEvent.clear(balance);
    await userEvent.type(balance, '9000.50');
    await userEvent.click(saveButton());

    // A string, never a number: the two decimal places have to survive the
    // round trip exactly.
    await waitFor(() =>
      expect(sentBody()).toMatchObject({ openingCashBalance: '9000.50', openingCashDate: '2026-09-01' }),
    );
  });

  it('withdraws the opening position when the date is cleared, and reads a blank amount as zero', async () => {
    stub = stubFetch({
      'GET /api/business': dataResponse(settings),
      'GET /api/customer-types': customerTypes,
      'PUT /api/business': dataResponse({ ...settings, openingCashBalance: '0.00', openingCashDate: null }),
    });
    renderWithProviders(<DayAndCashSection />, { withSession: false });

    await userEvent.clear(await screen.findByLabelText(/opening cash balance/i));
    await userEvent.clear(screen.getByLabelText(/counted on/i));
    await userEvent.click(saveButton());

    // Null rather than omitted: absent would mean "leave it as it is", and the
    // stored date would go on hiding every movement before it.
    await waitFor(() => expect(sentBody()).toMatchObject({ openingCashBalance: '0', openingCashDate: null }));
  });

  it('refuses an opening cash date in the future before it reaches the API', async () => {
    stub = stubFetch({ 'GET /api/business': dataResponse(settings), 'GET /api/customer-types': customerTypes });
    renderWithProviders(<DayAndCashSection />, { withSession: false });

    const counted = await screen.findByLabelText(/counted on/i);
    await userEvent.clear(counted);
    await userEvent.type(counted, '2031-01-01');
    await userEvent.click(saveButton());

    expect(await screen.findByText(/cannot be in the future/i)).toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === 'PUT /api/business')).toBe(false);
  });
});
