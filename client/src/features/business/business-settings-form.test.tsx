import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub } from '@/test/api-mock';
import { BusinessSettingsForm } from './business-settings-form';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const customerTypes = { status: 200, body: { data: [{ id: 'ct1', name: 'Regular', active: true, customerCount: 0 }], meta: { total: 1, page: 1, pageSize: 100, pageCount: 1 } } };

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
  updatedAt: '2026-09-01T10:00:00.000Z',
};

describe('BusinessSettingsForm', () => {
  it('shows a loading state, then populates the form from the server', async () => {
    stub = stubFetch({ 'GET /api/business': dataResponse(settings), 'GET /api/customer-types': customerTypes });
    renderWithProviders(<BusinessSettingsForm />, { withSession: false });

    expect(screen.getByRole('status')).toHaveTextContent(/loading business settings/i);

    expect(await screen.findByLabelText(/business name/i)).toHaveValue('Naimat Traders');
    expect(screen.getByLabelText(/invoice prefix/i)).toHaveValue('NT-');
    expect(screen.getByLabelText(/low stock threshold/i)).toHaveValue(5);
  });

  it('reflects the SKU switch and sends the change', async () => {
    stub = stubFetch({
      'GET /api/business': dataResponse(settings),
      'GET /api/customer-types': customerTypes,
      'PUT /api/business': dataResponse({ ...settings, invoiceShowSku: false }),
    });
    renderWithProviders(<BusinessSettingsForm />, { withSession: false });

    const toggle = await screen.findByLabelText(/print skus on invoices/i);
    expect(toggle).toBeChecked();

    await userEvent.click(toggle);
    await userEvent.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => {
      const put = stub?.calls.find((call) => call.key === 'PUT /api/business');
      // Sent explicitly rather than omitted: an absent boolean would be read
      // as "no opinion" and the server would reject the body.
      expect(put?.body).toMatchObject({ invoiceShowSku: false });
    });
  });

  it('populates the opening cash position and sends a change as a decimal string', async () => {
    stub = stubFetch({
      'GET /api/business': dataResponse(settings),
      'GET /api/customer-types': customerTypes,
      'PUT /api/business': dataResponse({ ...settings, openingCashBalance: '9000.50' }),
    });
    renderWithProviders(<BusinessSettingsForm />, { withSession: false });

    const balance = await screen.findByLabelText(/opening cash balance/i);
    expect(balance).toHaveValue('12500.00');
    // The column is a date, so only the day reaches the input.
    expect(screen.getByLabelText(/counted on/i)).toHaveValue('2026-09-01');

    await userEvent.clear(balance);
    await userEvent.type(balance, '9000.50');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      const put = stub?.calls.find((call) => call.key === 'PUT /api/business');
      // A string, never a number: the two decimal places have to survive the
      // round trip exactly.
      expect(put?.body).toMatchObject({ openingCashBalance: '9000.50', openingCashDate: '2026-09-01' });
    });
  });

  it('withdraws the opening position when the date is cleared, and reads a blank amount as zero', async () => {
    stub = stubFetch({
      'GET /api/business': dataResponse(settings),
      'GET /api/customer-types': customerTypes,
      'PUT /api/business': dataResponse({ ...settings, openingCashBalance: '0.00', openingCashDate: null }),
    });
    renderWithProviders(<BusinessSettingsForm />, { withSession: false });

    await userEvent.clear(await screen.findByLabelText(/opening cash balance/i));
    await userEvent.clear(screen.getByLabelText(/counted on/i));
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      const put = stub?.calls.find((call) => call.key === 'PUT /api/business');
      // Null rather than omitted: absent would mean "leave it as it is", and
      // the stored date would go on hiding every movement before it.
      expect(put?.body).toMatchObject({ openingCashBalance: '0', openingCashDate: null });
    });
  });

  it('refuses an opening cash date in the future before it reaches the API', async () => {
    stub = stubFetch({ 'GET /api/business': dataResponse(settings), 'GET /api/customer-types': customerTypes });
    renderWithProviders(<BusinessSettingsForm />, { withSession: false });

    const counted = await screen.findByLabelText(/counted on/i);
    await userEvent.clear(counted);
    await userEvent.type(counted, '2031-01-01');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    expect(await screen.findByText(/cannot be in the future/i)).toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === 'PUT /api/business')).toBe(false);
  });

  it('renders an error state with a retry when loading fails', async () => {
    stub = stubFetch({
      'GET /api/business': errorResponse(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.'),
      'GET /api/customer-types': customerTypes,
    });
    renderWithProviders(<BusinessSettingsForm />, { withSession: false });

    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong. Please try again.');
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  it('keeps Save disabled until something actually changes', async () => {
    stub = stubFetch({ 'GET /api/business': dataResponse(settings), 'GET /api/customer-types': customerTypes });
    renderWithProviders(<BusinessSettingsForm />, { withSession: false });

    const save = await screen.findByRole('button', { name: /save changes/i });
    expect(save).toBeDisabled();

    await userEvent.clear(screen.getByLabelText(/business name/i));
    await userEvent.type(screen.getByLabelText(/business name/i), 'Naimat Traders & Sons');

    await waitFor(() => expect(save).toBeEnabled());
  });

  it('sends blank optional fields as null rather than empty strings', async () => {
    stub = stubFetch({
      'GET /api/business': dataResponse(settings), 'GET /api/customer-types': customerTypes,
      'PUT /api/business': dataResponse({ ...settings, address: null, phones: [] }),
    });
    renderWithProviders(<BusinessSettingsForm />, { withSession: false });

    await userEvent.clear(await screen.findByLabelText(/^address$/i));
    // Removing the only number must send an empty list, not a blank row.
    await userEvent.click(screen.getByRole('button', { name: /remove phone 1/i }));
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      const put = stub?.calls.find((call) => call.key === 'PUT /api/business');
      expect(put?.body).toMatchObject({ address: null, phones: [] });
    });
  });

  it('rejects an invalid invoice prefix before it reaches the API', async () => {
    stub = stubFetch({ 'GET /api/business': dataResponse(settings), 'GET /api/customer-types': customerTypes });
    renderWithProviders(<BusinessSettingsForm />, { withSession: false });

    const prefix = await screen.findByLabelText(/invoice prefix/i);
    await userEvent.clear(prefix);
    await userEvent.type(prefix, '../etc');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    expect(await screen.findByText(/letters, numbers, hyphens and slashes only/i)).toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === 'PUT /api/business')).toBe(false);
  });

  it('maps a server field error back onto the input that caused it', async () => {
    stub = stubFetch({
      'GET /api/business': dataResponse(settings), 'GET /api/customer-types': customerTypes,
      'PUT /api/business': errorResponse(422, 'VALIDATION_ERROR', 'Please correct the highlighted fields.', {
        currency: ['Currency is required.'],
      }),
    });
    renderWithProviders(<BusinessSettingsForm />, { withSession: false });

    const name = await screen.findByLabelText(/business name/i);
    await userEvent.clear(name);
    await userEvent.type(name, 'Naimat Traders Limited');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    expect(await screen.findByText('Currency is required.')).toBeInTheDocument();
    expect(screen.getByLabelText(/^currency$/i)).toHaveAttribute('aria-invalid', 'true');
  });

  it('confirms the save and re-disables the button once the form is clean again', async () => {
    stub = stubFetch({
      'GET /api/business': dataResponse(settings), 'GET /api/customer-types': customerTypes,
      'PUT /api/business': dataResponse({ ...settings, name: 'Naimat Traders Limited' }),
    });
    renderWithProviders(<BusinessSettingsForm />, { withSession: false });

    const name = await screen.findByLabelText(/business name/i);
    await userEvent.clear(name);
    await userEvent.type(name, 'Naimat Traders Limited');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    expect(await screen.findByText(/settings saved/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /save changes/i })).toBeDisabled();
  });

  it('rejects an oversized logo in the browser before uploading', async () => {
    stub = stubFetch({ 'GET /api/business': dataResponse(settings), 'GET /api/customer-types': customerTypes });
    renderWithProviders(<BusinessSettingsForm />, { withSession: false });

    await screen.findByText('Business logo');
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const large = new File([new Uint8Array(3 * 1024 * 1024)], 'logo.png', { type: 'image/png' });

    await userEvent.upload(input, large);

    expect(await screen.findByText(/smaller than 2 MB/i)).toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === 'POST /api/business/logo')).toBe(false);
  });
  it('offers no way to upload when the deployment cannot keep a file', async () => {
    // A serverless host discards its filesystem between requests, so an
    // upload there would appear to succeed and then be gone. The control is
    // withdrawn rather than disabled: an explanation with no button answers
    // the question a disabled button raises.
    stub = stubFetch({
      'GET /api/business': dataResponse({ ...settings, uploadsEnabled: false }),
      'GET /api/customer-types': customerTypes,
    });
    renderWithProviders(<BusinessSettingsForm />, { withSession: false });

    expect(await screen.findByText(/does not store uploaded files/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /upload logo/i })).not.toBeInTheDocument();
    expect(document.querySelector('input[type="file"]')).toBeNull();
  });

  it('previews the logo that documents will actually print', async () => {
    stub = stubFetch({
      'GET /api/business': dataResponse({ ...settings, uploadsEnabled: false }),
      'GET /api/customer-types': customerTypes,
    });
    renderWithProviders(<BusinessSettingsForm />, { withSession: false });

    // Not an empty box: a shopkeeper who cannot upload still needs to see
    // what goes out on their invoices.
    const preview = await screen.findByRole('img', { name: /naimat traders logo/i });
    expect(preview.getAttribute('src')).toBeTruthy();
  });
});
