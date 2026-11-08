import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { staffUser } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, StubResponse } from '@/test/api-mock';
import { CustomersPage } from './customers-page';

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

const regularType = { id: '11111111-1111-4111-8111-111111111111', name: 'Regular', active: true, customerCount: 2 };
const wholesaleType = { id: '55555555-5555-4555-8555-555555555555', name: 'Wholesale', active: true, customerCount: 1 };

const ali = {
  id: '22222222-2222-4222-8222-222222222222',
  code: 'C-000001',
  name: 'Ali Traders',
  phone: '03001234567',
  address: null,
  typeId: '11111111-1111-4111-8111-111111111111',
  type: { id: '11111111-1111-4111-8111-111111111111', name: 'Regular', active: true },
  areaId: null,
  area: null,
  openingBalance: '25000.50',
  creditLimit: '50000',
  notes: null,
  active: true,
  createdAt: '2026-08-01T09:00:00.000Z',
  updatedAt: '2026-08-01T09:00:00.000Z',
};

const closed = {
  ...ali,
  id: '33333333-3333-4333-8333-333333333333',
  code: 'C-000002',
  name: 'Closed Shop',
  phone: null,
  creditLimit: null,
  active: false,
};

const iqbalTown = {
  id: '44444444-4444-4444-8444-444444444444',
  name: 'Iqbal Town',
  routeDay: 'MONDAY' as const,
  notes: null,
  active: true,
  customerCount: 1,
  createdAt: '2026-08-01T09:00:00.000Z',
  updatedAt: '2026-08-01T09:00:00.000Z',
};

const BASE = {
  'GET /api/auth/me': dataResponse(currentUser),
  'GET /api/customer-types': page([regularType]),
  'GET /api/recovery-areas': page([iqbalTown]),
  'GET /api/business': dataResponse({ id: 'b1', currency: 'PKR', name: 'Naimat Traders' }),
};

describe('CustomersPage', () => {
  it('lists customers with type, balances and status', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/customers': page([ali, closed]) });
    renderWithProviders(<CustomersPage />, { user: currentUser });

    const row = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    expect(within(row).getByText('Regular')).toBeInTheDocument();
    expect(within(row).getByText('Active')).toBeInTheDocument();
    // Server decimal strings are formatted for display, never recomputed.
    expect(within(row).getByText(/25,000\.50/)).toBeInTheDocument();

    const inactiveRow = screen.getByText('Closed Shop').closest('tr') as HTMLElement;
    expect(within(inactiveRow).getByText('Inactive')).toBeInTheDocument();
    // The code and the phone share one line, so the assertion matches the line
    // rather than the phrase alone.
    expect(within(inactiveRow).getByText(/C-000002 · No phone number/)).toBeInTheDocument();
  });

  it('shows an empty state inviting the first customer', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/customers': page([]) });
    renderWithProviders(<CustomersPage />, { user: currentUser });

    expect(await screen.findByText('No customers yet')).toBeInTheDocument();
  });

  it('distinguishes "no matches" from "no customers" once a filter is applied', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/customers': page([]) });
    renderWithProviders(<CustomersPage />, { user: currentUser });

    await screen.findByText('No customers yet');
    await userEvent.type(screen.getByLabelText(/search customers/i), 'zzz');

    expect(await screen.findByText('No matching customers')).toBeInTheDocument();
  });

  it('surfaces a load failure with a retry', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/customers': errorResponse(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.'),
    });
    renderWithProviders(<CustomersPage />, { user: currentUser });

    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  it('creates a customer, sending amounts as strings and blanks as null', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/customers': page([]), 'POST /api/customers': dataResponse(ali) });
    renderWithProviders(<CustomersPage />, { user: currentUser });

    await userEvent.click(await screen.findByRole('button', { name: /add customer/i }));

    await userEvent.type(await screen.findByLabelText(/customer name/i), 'Ali Traders');
    await userEvent.selectOptions(screen.getByLabelText(/^customer type$/i), '11111111-1111-4111-8111-111111111111');
    await userEvent.type(screen.getByLabelText(/opening balance/i), '25000.50');
    await userEvent.click(screen.getByRole('button', { name: /create customer/i }));

    await waitFor(() => {
      const post = stub?.calls.find((call) => call.key === 'POST /api/customers');
      expect(post?.body).toEqual({
        name: 'Ali Traders',
        phone: null,
        address: null,
        typeId: '11111111-1111-4111-8111-111111111111',
        areaId: null,
        openingBalance: '25000.50',
        creditLimit: null,
        notes: null,
        addressAs: null,
        active: true,
      });
    });
  });

  it('saves "Bulane ka naam (messages mein)" on create, blank as null', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/customers': page([]), 'POST /api/customers': dataResponse(ali) });
    renderWithProviders(<CustomersPage />, { user: currentUser });

    await userEvent.click(await screen.findByRole('button', { name: /add customer/i }));
    await userEvent.type(await screen.findByLabelText(/customer name/i), 'Ali Traders');
    await userEvent.selectOptions(screen.getByLabelText(/^customer type$/i), '11111111-1111-4111-8111-111111111111');
    expect(screen.getByText(/e\.g\. Ahmed bhai/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Bulane ka naam (messages mein)'), '  Ali bhai ');
    await userEvent.click(screen.getByRole('button', { name: /create customer/i }));

    await waitFor(() => {
      const post = stub?.calls.find((call) => call.key === 'POST /api/customers');
      expect(post?.body).toMatchObject({ addressAs: 'Ali bhai' });
    });
  });

  it('saves "Bulane ka naam (messages mein)" on edit, and clears it to null', async () => {
    const patchKey = 'PATCH /api/customers/22222222-2222-4222-8222-222222222222';
    stub = stubFetch({
      ...BASE,
      'GET /api/customers': page([{ ...ali, addressAs: 'Ali bhai' }]),
      [patchKey]: dataResponse({ ...ali, addressAs: null }),
    });
    renderWithProviders(<CustomersPage />, { user: currentUser });

    const row = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /edit/i }));

    const field = await screen.findByLabelText('Bulane ka naam (messages mein)');
    expect(field).toHaveValue('Ali bhai');
    await userEvent.clear(field);
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      expect(stub?.calls.find((call) => call.key === patchKey)?.body).toEqual({ addressAs: null });
    });
  });

  it('refuses a "Bulane ka naam" longer than 60 characters without calling the API', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/customers': page([]) });
    renderWithProviders(<CustomersPage />, { user: currentUser });

    await userEvent.click(await screen.findByRole('button', { name: /add customer/i }));
    await userEvent.type(await screen.findByLabelText(/customer name/i), 'Ali Traders');
    await userEvent.selectOptions(screen.getByLabelText(/^customer type$/i), '11111111-1111-4111-8111-111111111111');
    await userEvent.click(screen.getByLabelText('Bulane ka naam (messages mein)'));
    await userEvent.paste('a'.repeat(61));
    await userEvent.click(screen.getByRole('button', { name: /create customer/i }));

    expect(await screen.findByText(/must be 60 characters or fewer/i)).toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === 'POST /api/customers')).toBe(false);
  });

  it('defaults a blank opening balance to zero rather than sending an empty string', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/customers': page([]), 'POST /api/customers': dataResponse(ali) });
    renderWithProviders(<CustomersPage />, { user: currentUser });

    await userEvent.click(await screen.findByRole('button', { name: /add customer/i }));
    await userEvent.type(await screen.findByLabelText(/customer name/i), 'Walk-in');
    await userEvent.selectOptions(screen.getByLabelText(/^customer type$/i), '11111111-1111-4111-8111-111111111111');
    await userEvent.click(screen.getByRole('button', { name: /create customer/i }));

    await waitFor(() => {
      const post = stub?.calls.find((call) => call.key === 'POST /api/customers');
      expect(post?.body).toMatchObject({ openingBalance: '0' });
    });
  });

  it('rejects a malformed amount in the browser without calling the API', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/customers': page([]) });
    renderWithProviders(<CustomersPage />, { user: currentUser });

    await userEvent.click(await screen.findByRole('button', { name: /add customer/i }));
    await userEvent.type(await screen.findByLabelText(/customer name/i), 'Ali Traders');
    await userEvent.selectOptions(screen.getByLabelText(/^customer type$/i), '11111111-1111-4111-8111-111111111111');
    await userEvent.type(screen.getByLabelText(/opening balance/i), '25,000');
    await userEvent.click(screen.getByRole('button', { name: /create customer/i }));

    expect(await screen.findByText(/at most 2 decimal places/i)).toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === 'POST /api/customers')).toBe(false);
  });

  it('starts a new customer on the first active type, so the usual case needs no click', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/customers': page([]), 'POST /api/customers': dataResponse(ali) });
    renderWithProviders(<CustomersPage />, { user: currentUser });

    await userEvent.click(await screen.findByRole('button', { name: /add customer/i }));
    await userEvent.type(await screen.findByLabelText(/customer name/i), 'Walk-in');
    await waitFor(() => expect(screen.getByLabelText(/^customer type$/i)).toHaveValue(regularType.id));
    await userEvent.click(screen.getByRole('button', { name: /create customer/i }));

    await waitFor(() => {
      const post = stub?.calls.find((call) => call.key === 'POST /api/customers');
      expect(post?.body).toMatchObject({ typeId: regularType.id });
    });
  });

  it('starts on the business’s chosen default type when it has one', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/customer-types': page([regularType, wholesaleType]),
      'GET /api/business': dataResponse({ id: 'b1', currency: 'PKR', name: 'Naimat Traders', defaultCustomerTypeId: wholesaleType.id }),
      'GET /api/customers': page([]),
    });
    renderWithProviders(<CustomersPage />, { user: currentUser });

    await userEvent.click(await screen.findByRole('button', { name: /add customer/i }));

    await waitFor(() => expect(screen.getByLabelText(/^customer type$/i)).toHaveValue(wholesaleType.id));
  });

  it('keeps the type of an existing customer when editing, whatever the default is', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/customer-types': page([wholesaleType, regularType]),
      'GET /api/customers': page([ali]),
    });
    renderWithProviders(<CustomersPage />, { user: currentUser });

    const row = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /edit/i }));

    await waitFor(() => expect(screen.getByLabelText(/^customer type$/i)).toHaveValue(regularType.id));
  });

  it('requires a customer type before submitting', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/customers': page([]) });
    renderWithProviders(<CustomersPage />, { user: currentUser });

    await userEvent.click(await screen.findByRole('button', { name: /add customer/i }));
    await userEvent.type(await screen.findByLabelText(/customer name/i), 'Ali Traders');
    // Defaulted, but still required: choosing the blank option puts it back.
    await waitFor(() => expect(screen.getByLabelText(/^customer type$/i)).toHaveValue(regularType.id));
    await userEvent.selectOptions(screen.getByLabelText(/^customer type$/i), '');
    await userEvent.click(screen.getByRole('button', { name: /create customer/i }));

    expect(await screen.findByText(/choose a customer type/i)).toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === 'POST /api/customers')).toBe(false);
  });

  it('hides the opening balance when editing — it cannot be rewritten', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/customers': page([ali]) });
    renderWithProviders(<CustomersPage />, { user: currentUser });

    const row = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /edit/i }));

    expect(await screen.findByLabelText(/customer name/i)).toHaveValue('Ali Traders');
    expect(screen.queryByLabelText(/opening balance/i)).not.toBeInTheDocument();
  });

  it('sends only the fields an edit actually changed', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/customers': page([ali]),
      'PATCH /api/customers/22222222-2222-4222-8222-222222222222': dataResponse({ ...ali, phone: '03119876543' }),
    });
    renderWithProviders(<CustomersPage />, { user: currentUser });

    const row = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /edit/i }));

    const phone = await screen.findByLabelText(/^phone$/i);
    await userEvent.clear(phone);
    await userEvent.type(phone, '03119876543');
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      const patch = stub?.calls.find((call) => call.key === 'PATCH /api/customers/22222222-2222-4222-8222-222222222222');
      expect(patch?.body).toEqual({ phone: '03119876543' });
    });
  });

  it('puts a customer on a recovery round, and takes them off it again', async () => {
    const onRound = { ...ali, areaId: iqbalTown.id, area: { ...iqbalTown, id: iqbalTown.id } };
    stub = stubFetch({
      ...BASE,
      'GET /api/customers': page([ali]),
      'PATCH /api/customers/22222222-2222-4222-8222-222222222222': dataResponse(onRound),
    });
    renderWithProviders(<CustomersPage />, { user: currentUser });

    const row = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    // Nobody has assigned a round yet, so the column says so rather than blank.
    expect(within(row).getByText('No area')).toBeInTheDocument();

    await userEvent.click(within(row).getByRole('button', { name: /edit/i }));
    // Anchored: the toolbar filter is also labelled "Filter by recovery area".
    await userEvent.selectOptions(await screen.findByLabelText(/^recovery area$/i), iqbalTown.id);
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      const patch = stub?.calls.find((call) => call.key === 'PATCH /api/customers/22222222-2222-4222-8222-222222222222');
      expect(patch?.body).toEqual({ areaId: iqbalTown.id });
    });
  });

  it('shows which round a customer is on, and the day it is walked', async () => {
    const onRound = { ...ali, areaId: iqbalTown.id, area: { ...iqbalTown, id: iqbalTown.id } };
    stub = stubFetch({ ...BASE, 'GET /api/customers': page([onRound]) });
    renderWithProviders(<CustomersPage />, { user: currentUser });

    const row = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    expect(within(row).getByText('Iqbal Town')).toBeInTheDocument();
    expect(within(row).getByText('Monday')).toBeInTheDocument();
  });

  it('maps a server field error back onto the input that caused it', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/customers': page([]),
      'POST /api/customers': errorResponse(422, 'UNPROCESSABLE', 'The selected customer type is not available.', {
        typeId: ['Choose an active customer type.'],
      }),
    });
    renderWithProviders(<CustomersPage />, { user: currentUser });

    await userEvent.click(await screen.findByRole('button', { name: /add customer/i }));
    await userEvent.type(await screen.findByLabelText(/customer name/i), 'Ali Traders');
    await userEvent.selectOptions(screen.getByLabelText(/^customer type$/i), '11111111-1111-4111-8111-111111111111');
    await userEvent.click(screen.getByRole('button', { name: /create customer/i }));

    expect(await screen.findByText('Choose an active customer type.')).toBeInTheDocument();
    expect(screen.getByLabelText(/^customer type$/i)).toHaveAttribute('aria-invalid', 'true');
  });

  it('blocks creation and explains why when no customer types exist', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/customer-types': page([]), 'GET /api/customers': page([]) });
    renderWithProviders(<CustomersPage />, { user: currentUser });

    await userEvent.click(await screen.findByRole('button', { name: /add customer/i }));

    expect(await screen.findByText(/no active customer types exist/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /create customer/i })).toBeDisabled();
  });
});

describe('CustomersPage — totals band', () => {
  const stats = {
    customers: 10,
    active: 9,
    inactive: 1,
    receivable: '15700',
    owing: 4,
    advance: '500',
    inAdvance: 1,
    withLimit: 6,
    overLimit: 2,
  };

  const WITH_STATS = {
    ...BASE,
    'GET /api/customers': page([ali]),
    'GET /api/customers/stats': dataResponse(stats),
  };

  /** The most recent request to a path, with its query string. */
  const lastRequest = (path: string) => stub?.calls.filter((call) => call.key === `GET ${path}`).at(-1)?.url ?? '';

  it('adds up who owes what, and who is over their limit', async () => {
    stub = stubFetch({ ...WITH_STATS });
    renderWithProviders(<CustomersPage />, { user: currentUser });

    const customers = (await screen.findByText('Customers', { selector: 'p' })).closest('div') as HTMLElement;
    expect(within(customers).getByText('10')).toBeInTheDocument();
    expect(within(customers).getByText('9 active · 1 inactive')).toBeInTheDocument();

    const receivable = screen.getByText('Receivable', { selector: 'p' }).closest('div') as HTMLElement;
    expect(within(receivable).getByText('Rs 15,700.00')).toBeInTheDocument();
    expect(within(receivable).getByText('from 4 customers owing')).toBeInTheDocument();

    const limit = screen.getByText('Over credit limit', { selector: 'p' }).closest('div') as HTMLElement;
    expect(within(limit).getByText('2')).toBeInTheDocument();
    expect(within(limit).getByText('of 6 with a limit set')).toBeInTheDocument();

    const advance = screen.getByText('Advance held', { selector: 'p' }).closest('div') as HTMLElement;
    expect(within(advance).getByText('Rs 500.00')).toBeInTheDocument();
    expect(within(advance).getByText('1 customer paid ahead')).toBeInTheDocument();
  });

  it('counts as settled whoever owes nothing and holds nothing — the customers a collector can skip', async () => {
    stub = stubFetch({ ...WITH_STATS });
    renderWithProviders(<CustomersPage />, { user: currentUser });

    // 10 customers, 4 owing, 1 in advance: five owe nothing and are owed nothing.
    const settled = (await screen.findByText('Settled', { selector: 'p' })).closest('div') as HTMLElement;
    expect(within(settled).getByText('5')).toBeInTheDocument();
    expect(within(settled).getByText('50% owe nothing')).toBeInTheDocument();
  });

  it('colours the over-limit figure only when there is someone over', async () => {
    stub = stubFetch({ ...WITH_STATS });
    renderWithProviders(<CustomersPage />, { user: currentUser });

    const over = (await screen.findByText('Over credit limit', { selector: 'p' })).closest('div') as HTMLElement;
    expect(within(over).getByText('2')).toHaveClass('text-danger');
  });

  it('leaves the over-limit figure plain when nobody is over', async () => {
    stub = stubFetch({ ...WITH_STATS, 'GET /api/customers/stats': dataResponse({ ...stats, overLimit: 0 }) });
    renderWithProviders(<CustomersPage />, { user: currentUser });

    const over = (await screen.findByText('Over credit limit', { selector: 'p' })).closest('div') as HTMLElement;
    expect(within(over).getByText('0')).not.toHaveClass('text-danger');
  });

  it('starts over every customer, and says so', async () => {
    stub = stubFetch({ ...WITH_STATS });
    renderWithProviders(<CustomersPage />, { user: currentUser });

    await screen.findByText('Receivable', { selector: 'p' });
    const caption = screen.getByText('Showing').closest('p') as HTMLElement;
    expect(within(caption).getByText('All customers')).toBeInTheDocument();
  });

  it('narrows the band and the list to one route together', async () => {
    stub = stubFetch({ ...WITH_STATS });
    renderWithProviders(<CustomersPage />, { user: currentUser });

    await screen.findByText('Receivable', { selector: 'p' });
    await userEvent.selectOptions(screen.getByLabelText(/filter by recovery area/i), iqbalTown.id);

    await waitFor(() => expect(lastRequest('/api/customers/stats')).toContain(`areaId=${iqbalTown.id}`));
    expect(lastRequest('/api/customers')).toContain(`areaId=${iqbalTown.id}`);

    const caption = screen.getByText('Showing').closest('p') as HTMLElement;
    await waitFor(() => expect(within(caption).getByText('Iqbal Town')).toBeInTheDocument());
  });

  it('applies the status filter to the band too, because it decides who is in the list', async () => {
    // Unlike the sales and payment bands, where the status is itself a card. Here
    // "10 customers" has to mean the ten rows the table is paging through.
    stub = stubFetch({ ...WITH_STATS });
    renderWithProviders(<CustomersPage />, { user: currentUser });

    await screen.findByText('Receivable', { selector: 'p' });
    await userEvent.selectOptions(screen.getByLabelText(/filter by status/i), 'active');

    await waitFor(() => expect(lastRequest('/api/customers/stats')).toContain('status=active'));
    expect(lastRequest('/api/customers')).toContain('status=active');

    const caption = screen.getByText('Showing').closest('p') as HTMLElement;
    await waitFor(() => expect(within(caption).getByText('Active only')).toBeInTheDocument());
  });

  it('keeps the list when only the band fails', async () => {
    stub = stubFetch({
      ...WITH_STATS,
      'GET /api/customers/stats': errorResponse(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.'),
    });
    renderWithProviders(<CustomersPage />, { user: currentUser });

    expect(await screen.findByText('Ali Traders')).toBeInTheDocument();
    expect(await screen.findByText('The figures could not be loaded.')).toBeInTheDocument();
  });
});
