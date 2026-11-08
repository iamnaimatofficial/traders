import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { administrator } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, StubResponse } from '@/test/api-mock';
import { Toaster } from '@/components/ui/toaster';
import { toIsoDate } from '@/lib/date-ranges';
import { clearToasts } from '@/lib/toast';
import { BankAccountsPage } from './bank-accounts-page';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
  clearToasts();
});

const admin = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });

const MEEZAN_ID = '11111111-1111-4111-8111-111111111111';
const HABIB_ID = '22222222-2222-4222-8222-222222222222';
const ALLIED_ID = '33333333-3333-4333-8333-333333333333';

const account = (id: string, bankName: string, accountNumber: string, extra: Record<string, unknown> = {}) => ({
  id,
  bankName,
  accountTitle: 'Naimat Traders',
  accountNumber,
  iban: null,
  isDefault: false,
  active: true,
  createdAt: '2026-08-01T09:00:00.000Z',
  updatedAt: '2026-08-01T09:00:00.000Z',
  ...extra,
});

const meezan = account(MEEZAN_ID, 'Meezan Bank', '0123456789', {
  iban: 'PK36SCBL0000001123456702',
  isDefault: true,
});
const habib = account(HABIB_ID, 'Habib Bank', '9876543210', { accountTitle: 'Naimat Trading Co' });

const summaryRow = (
  bankAccount: unknown,
  figures: Partial<{ receivedCount: number; receivedTotal: string; paidOutCount: number; paidOutTotal: string }> = {},
) => ({
  account: bankAccount,
  receivedCount: 0,
  receivedTotal: '0.00',
  paidOutCount: 0,
  paidOutTotal: '0.00',
  ...figures,
});

const SUMMARY = [
  summaryRow(meezan, { receivedCount: 3, receivedTotal: '1500.00', paidOutCount: 1, paidOutTotal: '400.00' }),
  summaryRow(habib, { receivedCount: 1, receivedTotal: '250.00' }),
];

const NOT_RECORDED = summaryRow(null, { receivedCount: 2, receivedTotal: '90.00', paidOutCount: 1, paidOutTotal: '10.00' });

const payment = (id: string, partyName: string, bankAccountLabel: string | null, extra: Record<string, unknown> = {}) => ({
  id,
  partyType: 'CUSTOMER',
  partyId: 'c1',
  partyName,
  areaName: null,
  amount: '500.00',
  date: '2026-09-02T10:00:00.000Z',
  paymentMethod: 'Bank',
  bankAccountId: bankAccountLabel === null ? null : MEEZAN_ID,
  bankAccountLabel,
  reference: 'REF-1',
  notes: null,
  createdByName: 'Owner',
  createdAt: '2026-09-02T10:00:00.000Z',
  ...extra,
});

const paymentsPage = (rows: unknown[], meta: Record<string, number> = {}): StubResponse => ({
  status: 200,
  body: { data: rows, meta: { total: rows.length, page: 1, pageSize: 15, pageCount: 1, ...meta } },
});

const BASE = {
  'GET /api/auth/me': dataResponse(admin),
  'GET /api/business': dataResponse({ id: 'b1', name: 'Naimat Traders', currency: 'PKR', defaultPaymentMethod: 'Cash' }),
  'GET /api/bank-accounts/summary': dataResponse(SUMMARY),
};

const render = () => renderWithProviders(<BankAccountsPage />, { user: admin });

/** The card that carries a bank's name, for reading what is inside it. */
const cardOf = (bankName: string) => screen.getByRole('button', { name: new RegExp(bankName) }).closest('li') as HTMLElement;

/** A "Received: …" or "Paid out: …" line, whose label and figure are styled apart but read as one sentence. */
const line = (card: HTMLElement, text: string) =>
  within(card).getByText((_, element) => element?.tagName === 'P' && element.textContent === text);

/** The most recent request to a path, with its query string. */
const lastRequest = (path: string) => stub?.calls.filter((call) => call.key === `GET ${path}`).at(-1)?.url ?? '';

describe('BankAccountsPage — the cards', () => {
  it('shows a card per account with received and paid-out totals', async () => {
    stub = stubFetch({ ...BASE });
    render();

    const meezanCard = await waitFor(() => cardOf('Meezan Bank'));
    expect(within(meezanCard).getByText('Naimat Traders')).toBeInTheDocument();
    expect(within(meezanCard).getByText('0123456789')).toBeInTheDocument();
    // Grouped in fours, the way it is printed.
    expect(within(meezanCard).getByText('PK36 SCBL 0000 0011 2345 6702')).toBeInTheDocument();
    expect(line(meezanCard, 'Received: 3 payments, Rs 1,500.00')).toBeInTheDocument();
    expect(line(meezanCard, 'Paid out: 1 payment, Rs 400.00')).toBeInTheDocument();

    const habibCard = cardOf('Habib Bank');
    expect(within(habibCard).getByText('Naimat Trading Co')).toBeInTheDocument();
    expect(within(habibCard).getByText('9876543210')).toBeInTheDocument();
    expect(line(habibCard, 'Received: 1 payment, Rs 250.00')).toBeInTheDocument();
    expect(line(habibCard, 'Paid out: 0 payments, Rs 0.00')).toBeInTheDocument();
    // No IBAN on file, so no empty line where one would be.
    expect(within(habibCard).queryByText(/IBAN/i)).not.toBeInTheDocument();
  });

  it('shows no bank balance anywhere: only what came in and what went out', async () => {
    stub = stubFetch({ ...BASE });
    render();

    await waitFor(() => cardOf('Meezan Bank'));
    expect(screen.queryByText(/balance/i)).not.toBeInTheDocument();
  });

  it('shows the Not recorded card only when the summary has it', async () => {
    stub = stubFetch({ ...BASE });
    const first = render();

    await waitFor(() => cardOf('Meezan Bank'));
    expect(screen.queryByText('Not recorded')).not.toBeInTheDocument();
    expect(screen.queryByText('Bank payments recorded without an account.')).not.toBeInTheDocument();
    first.unmount();
    stub.restore();

    stub = stubFetch({ ...BASE, 'GET /api/bank-accounts/summary': dataResponse([...SUMMARY, NOT_RECORDED]) });
    render();

    const card = await waitFor(() => cardOf('Not recorded'));
    expect(within(card).getByText('Bank payments recorded without an account.')).toBeInTheDocument();
    expect(line(card, 'Received: 2 payments, Rs 90.00')).toBeInTheDocument();
    expect(line(card, 'Paid out: 1 payment, Rs 10.00')).toBeInTheDocument();
    // There is no number to copy.
    expect(within(card).queryByRole('button', { name: /copy/i })).not.toBeInTheDocument();
  });

  it('marks a deactivated account that still has payments in the range', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/bank-accounts/summary': dataResponse([
        ...SUMMARY,
        summaryRow(account(ALLIED_ID, 'Allied Bank', '5555555555', { active: false }), { receivedCount: 1, receivedTotal: '75.00' }),
      ]),
    });
    render();

    const card = await waitFor(() => cardOf('Allied Bank'));
    expect(within(card).getByText('Inactive')).toBeInTheDocument();
    expect(within(cardOf('Habib Bank')).queryByText('Inactive')).not.toBeInTheDocument();
  });

  it('says so when the shop has no bank accounts and nothing was paid through one', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/bank-accounts/summary': dataResponse([]) });
    render();

    expect(await screen.findByText('No bank accounts yet')).toBeInTheDocument();
  });

  it('surfaces a load failure with a retry', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/bank-accounts/summary': errorResponse(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.'),
    });
    render();

    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });
});

describe('BankAccountsPage — the date range', () => {
  it('starts on all time, like the payment log, and asks the server for no dates', async () => {
    stub = stubFetch({ ...BASE });
    render();

    await waitFor(() => cardOf('Meezan Bank'));
    expect(lastRequest('/api/bank-accounts/summary')).not.toContain('dateFrom');
    expect(lastRequest('/api/bank-accounts/summary')).not.toContain('dateTo');
    expect(screen.getByRole('button', { name: 'Today' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('re-reads the cards for the range chosen', async () => {
    stub = stubFetch({ ...BASE });
    render();
    await waitFor(() => cardOf('Meezan Bank'));

    await userEvent.click(screen.getByRole('button', { name: 'Today' }));

    const today = toIsoDate(new Date());
    await waitFor(() => expect(lastRequest('/api/bank-accounts/summary')).toContain(`dateFrom=${today}&dateTo=${today}`));
  });
});

describe('BankAccountsPage — an account’s payments', () => {
  const MEEZAN_PAYMENTS = `/api/bank-accounts/${MEEZAN_ID}/payments`;

  it('opens an account’s payments when its card is clicked', async () => {
    stub = stubFetch({
      ...BASE,
      [`GET ${MEEZAN_PAYMENTS}`]: paymentsPage([
        payment('p1', 'Ali Traders', 'Meezan Bank · 0123456789'),
        payment('p2', 'Metro Wholesale', 'Meezan Bank · 0123456789', {
          partyType: 'SUPPLIER',
          amount: '400.00',
          reference: null,
        }),
      ]),
    });
    render();

    // Nothing is open until a card is chosen.
    await waitFor(() => cardOf('Meezan Bank'));
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(stub.calls.some((call) => call.key.endsWith('/payments'))).toBe(false);

    await userEvent.click(within(cardOf('Meezan Bank')).getByRole('button', { name: /Meezan Bank/ }));

    const customerRow = (await screen.findByText('Ali Traders')).closest('tr') as HTMLElement;
    expect(within(customerRow).getByText('Received from customer')).toBeInTheDocument();
    expect(within(customerRow).getByText('Rs 500.00')).toBeInTheDocument();
    expect(within(customerRow).getByText('REF-1')).toBeInTheDocument();
    const supplierRow = screen.getByText('Metro Wholesale').closest('tr') as HTMLElement;
    expect(within(supplierRow).getByText('Paid to supplier')).toBeInTheDocument();

    // The payment log's own columns, not a second set.
    expect(screen.getAllByRole('columnheader').map((header) => header.textContent)).toEqual([
      'Party',
      'Amount',
      'Method',
      'Account',
      'Reference',
      'Date',
    ]);

    // Below the cards, and the chosen card says it is the one open.
    expect(screen.getByRole('heading', { name: /Meezan Bank/, level: 2 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Meezan Bank/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /Habib Bank/ })).toHaveAttribute('aria-pressed', 'false');
    expect(lastRequest(MEEZAN_PAYMENTS)).toContain('page=1');
    expect(lastRequest(MEEZAN_PAYMENTS)).toContain('pageSize=15');
  });

  it('scrolls the payments into view when a card is chosen, since on a phone they open below the screen', async () => {
    const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
    stub = stubFetch({
      ...BASE,
      [`GET ${MEEZAN_PAYMENTS}`]: paymentsPage([payment('p1', 'Ali Traders', 'Meezan Bank · 0123456789')]),
      [`GET /api/bank-accounts/${HABIB_ID}/payments`]: paymentsPage([payment('p2', 'Bilal Store', 'Habib Bank · 9876543210')]),
    });
    render();

    // Nothing to scroll to until a card is chosen.
    await waitFor(() => cardOf('Meezan Bank'));
    expect(scrollIntoView).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: /Meezan Bank/ }));
    await screen.findByText('Ali Traders');

    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'smooth' });
    // It is the list that comes into view, not the card that was pressed.
    const scrolled = scrollIntoView.mock.contexts[0] as HTMLElement;
    expect(scrolled).toContainElement(screen.getByRole('heading', { name: /Meezan Bank/, level: 2 }));
    expect(scrolled).not.toContainElement(screen.getByRole('button', { name: /Meezan Bank/ }));

    // Another card brings its own list into view too.
    await userEvent.click(screen.getByRole('button', { name: /Habib Bank/ }));
    await screen.findByText('Bilal Store');
    expect(scrollIntoView).toHaveBeenCalledTimes(2);

    // Closing the list leaves the page where it is.
    await userEvent.click(screen.getByRole('button', { name: /Habib Bank/ }));
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
  });

  it('does not scroll the page when the date range changes under an open list', async () => {
    const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
    stub = stubFetch({
      ...BASE,
      [`GET ${MEEZAN_PAYMENTS}`]: paymentsPage([payment('p1', 'Ali Traders', 'Meezan Bank · 0123456789')]),
    });
    render();

    await userEvent.click(await screen.findByRole('button', { name: /Meezan Bank/ }));
    await screen.findByText('Ali Traders');
    expect(scrollIntoView).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole('button', { name: 'Today' }));
    await waitFor(() => expect(lastRequest(MEEZAN_PAYMENTS)).toContain('dateFrom='));

    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it('opens the list without scrolling in a browser that has no scrollIntoView', async () => {
    const original = Element.prototype.scrollIntoView;
    // @ts-expect-error — removed on purpose, to be what an old browser or a bare DOM looks like.
    delete Element.prototype.scrollIntoView;
    try {
      stub = stubFetch({
        ...BASE,
        [`GET ${MEEZAN_PAYMENTS}`]: paymentsPage([payment('p1', 'Ali Traders', 'Meezan Bank · 0123456789')]),
      });
      render();

      await userEvent.click(await screen.findByRole('button', { name: /Meezan Bank/ }));

      expect(await screen.findByText('Ali Traders')).toBeInTheDocument();
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('closes the list when the open card is pressed again', async () => {
    stub = stubFetch({
      ...BASE,
      [`GET ${MEEZAN_PAYMENTS}`]: paymentsPage([payment('p1', 'Ali Traders', 'Meezan Bank · 0123456789')]),
    });
    render();

    await userEvent.click(await screen.findByRole('button', { name: /Meezan Bank/ }));
    await screen.findByText('Ali Traders');

    await userEvent.click(screen.getByRole('button', { name: /Meezan Bank/ }));

    expect(screen.queryByText('Ali Traders')).not.toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Meezan Bank/ })).toHaveAttribute('aria-pressed', 'false');
  });

  it('opens the payments that name no account from the Not recorded card', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/bank-accounts/summary': dataResponse([...SUMMARY, NOT_RECORDED]),
      'GET /api/bank-accounts/none/payments': paymentsPage([payment('p9', 'Walk-in Customer', null)]),
    });
    render();

    await userEvent.click(await screen.findByRole('button', { name: /Not recorded/ }));

    expect(await screen.findByText('Walk-in Customer')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Not recorded/, level: 2 })).toBeInTheDocument();
  });

  it('switches to another account without showing the last one’s payments under its name', async () => {
    stub = stubFetch({
      ...BASE,
      [`GET ${MEEZAN_PAYMENTS}`]: paymentsPage([payment('p1', 'Ali Traders', 'Meezan Bank · 0123456789')]),
      // Slow, so there is a moment in which the new account's list has not arrived.
      [`GET /api/bank-accounts/${HABIB_ID}/payments`]: {
        ...paymentsPage([payment('p2', 'Bilal Store', 'Habib Bank · 9876543210')]),
        delay: 150,
      },
    });
    render();

    await userEvent.click(await screen.findByRole('button', { name: /Meezan Bank/ }));
    await screen.findByText('Ali Traders');

    await userEvent.click(screen.getByRole('button', { name: /Habib Bank/ }));

    // The heading has moved on, and Meezan's rows went with it rather than waiting under it.
    expect(await screen.findByRole('heading', { name: /Habib Bank/, level: 2 })).toBeInTheDocument();
    expect(screen.queryByText('Ali Traders')).not.toBeInTheDocument();

    expect(await screen.findByText('Bilal Store')).toBeInTheDocument();
    expect(screen.queryByText('Ali Traders')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Habib Bank/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /Meezan Bank/ })).toHaveAttribute('aria-pressed', 'false');
  });

  it('pages through the list, 15 at a time', async () => {
    stub = stubFetch({
      ...BASE,
      [`GET ${MEEZAN_PAYMENTS}`]: () =>
        paymentsPage([payment('p1', 'Ali Traders', 'Meezan Bank · 0123456789')], { total: 20, pageCount: 2 }),
    });
    render();

    await userEvent.click(await screen.findByRole('button', { name: /Meezan Bank/ }));
    expect(await screen.findByText(/Page 1 of 2/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Next' }));

    await waitFor(() => expect(lastRequest(MEEZAN_PAYMENTS)).toContain('page=2'));
  });

  it('lists the payments in the range chosen, and starts again from the first page', async () => {
    stub = stubFetch({
      ...BASE,
      [`GET ${MEEZAN_PAYMENTS}`]: () =>
        paymentsPage([payment('p1', 'Ali Traders', 'Meezan Bank · 0123456789')], { total: 20, pageCount: 2 }),
    });
    render();

    await userEvent.click(await screen.findByRole('button', { name: /Meezan Bank/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Next' }));
    await waitFor(() => expect(lastRequest(MEEZAN_PAYMENTS)).toContain('page=2'));

    await userEvent.click(screen.getByRole('button', { name: 'Today' }));

    const today = toIsoDate(new Date());
    await waitFor(() => {
      const url = lastRequest(MEEZAN_PAYMENTS);
      expect(url).toContain(`dateFrom=${today}&dateTo=${today}`);
      expect(url).toContain('page=1');
    });
  });

  it('says so when the account has no payments in the range', async () => {
    stub = stubFetch({ ...BASE, [`GET ${MEEZAN_PAYMENTS}`]: paymentsPage([]) });
    render();

    await userEvent.click(await screen.findByRole('button', { name: /Meezan Bank/ }));

    expect(await screen.findByText('No payments yet')).toBeInTheDocument();
  });

  it('closes the list when its account drops out of the cards for a new range', async () => {
    const allied = summaryRow(account(ALLIED_ID, 'Allied Bank', '5555555555', { active: false }), {
      receivedCount: 1,
      receivedTotal: '75.00',
    });
    let rows = [...SUMMARY, allied];
    stub = stubFetch({
      ...BASE,
      'GET /api/bank-accounts/summary': () => dataResponse(rows),
      [`GET /api/bank-accounts/${ALLIED_ID}/payments`]: paymentsPage([payment('p3', 'Zahid Mart', 'Allied Bank · 5555555555')]),
    });
    render();

    await userEvent.click(await screen.findByRole('button', { name: /Allied Bank/ }));
    await screen.findByText('Zahid Mart');

    // Allied has nothing in the new range, so the server leaves its card out.
    rows = SUMMARY;
    await userEvent.click(screen.getByRole('button', { name: 'Today' }));

    await waitFor(() => expect(screen.queryByRole('button', { name: /Allied Bank/ })).not.toBeInTheDocument());
    expect(screen.queryByText('Zahid Mart')).not.toBeInTheDocument();
  });
});

describe('BankAccountsPage — copying the account number', () => {
  const stubClipboard = (writeText: (text: string) => Promise<void>) => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  };

  /** A page served over plain http has no clipboard API at all. */
  const removeClipboard = () => {
    Reflect.deleteProperty(navigator, 'clipboard');
    expect(navigator.clipboard).toBeUndefined();
  };

  /**
   * Stands in for the browser's legacy copy command, and records what it was asked to copy:
   * the selection inside the hidden field that is on the page at that moment.
   */
  const stubExecCommand = (result: boolean) => {
    const asked: { command: string; selected: string; hidden: boolean }[] = [];
    const execCommand = vi.fn((command: string) => {
      const field = document.querySelector('textarea');
      asked.push({
        command,
        selected: field ? field.value.slice(field.selectionStart, field.selectionEnd) : '',
        hidden: field?.getAttribute('aria-hidden') === 'true',
      });
      return result;
    });
    Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true });
    return { execCommand, asked };
  };

  const renderWithToasts = () =>
    renderWithProviders(
      <>
        <BankAccountsPage />
        <Toaster />
      </>,
      { user: admin },
    );

  const pressCopy = async () => {
    const card = await waitFor(() => cardOf('Meezan Bank'));
    const button = within(card).getByRole('button', { name: /copy account number/i });
    await userEvent.click(button);
    return button;
  };

  afterEach(() => {
    Reflect.deleteProperty(navigator, 'clipboard');
    Reflect.deleteProperty(document, 'execCommand');
  });

  it('copies the account number', async () => {
    const writeText = vi.fn(async () => undefined);
    stubClipboard(writeText);
    const { execCommand } = stubExecCommand(true);
    stub = stubFetch({ ...BASE });
    renderWithToasts();

    await pressCopy();

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('0123456789'));
    expect(await screen.findByText('Account number copied')).toBeInTheDocument();
    // The clipboard API worked, so the older route is left alone.
    expect(execCommand).not.toHaveBeenCalled();
    // A button inside the card, not the card: copying must not also open the list.
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(stub.calls.some((call) => call.key.endsWith('/payments'))).toBe(false);
  });

  it('copies through a hidden field when the page has no clipboard API, as over plain http', async () => {
    removeClipboard();
    const { execCommand, asked } = stubExecCommand(true);
    stub = stubFetch({ ...BASE });
    renderWithToasts();

    const button = await pressCopy();

    expect(await screen.findByText('Account number copied')).toBeInTheDocument();
    expect(screen.queryByText('Could not copy the account number')).not.toBeInTheDocument();
    expect(execCommand).toHaveBeenCalledTimes(1);
    // The number was selected inside a field the reader does not see, when the command ran...
    expect(asked).toEqual([{ command: 'copy', selected: '0123456789', hidden: true }]);
    // ...and the field is gone again, with focus back on the button that was pressed.
    expect(document.querySelector('textarea')).not.toBeInTheDocument();
    expect(button).toHaveFocus();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('falls back to the hidden field when the browser refuses the clipboard API', async () => {
    stubClipboard(async () => {
      throw new Error('denied');
    });
    const { asked } = stubExecCommand(true);
    stub = stubFetch({ ...BASE });
    renderWithToasts();

    await pressCopy();

    expect(await screen.findByText('Account number copied')).toBeInTheDocument();
    expect(asked).toEqual([{ command: 'copy', selected: '0123456789', hidden: true }]);
    expect(screen.queryByText('Could not copy the account number')).not.toBeInTheDocument();
  });

  it('says so, and to copy it by hand, when the hidden field cannot copy either', async () => {
    removeClipboard();
    stubExecCommand(false);
    stub = stubFetch({ ...BASE });
    renderWithToasts();

    await pressCopy();

    expect(await screen.findByText('Could not copy the account number')).toBeInTheDocument();
    expect(screen.getByText('Select the number on the card and copy it by hand.')).toBeInTheDocument();
    expect(screen.queryByText('Account number copied')).not.toBeInTheDocument();
    // Failing leaves nothing behind on the page.
    expect(document.querySelector('textarea')).not.toBeInTheDocument();
  });

  it('says so when the clipboard API refuses and the browser has no legacy copy command', async () => {
    stubClipboard(async () => {
      throw new Error('denied');
    });
    // `document.execCommand` is not defined here, as in a browser that has dropped it.
    stub = stubFetch({ ...BASE });
    renderWithToasts();

    await pressCopy();

    expect(await screen.findByText('Could not copy the account number')).toBeInTheDocument();
    expect(screen.queryByText('Account number copied')).not.toBeInTheDocument();
  });

  it('says so when the legacy copy command throws', async () => {
    removeClipboard();
    Object.defineProperty(document, 'execCommand', {
      value: () => {
        throw new Error('not allowed');
      },
      configurable: true,
    });
    stub = stubFetch({ ...BASE });
    renderWithToasts();

    await pressCopy();

    expect(await screen.findByText('Could not copy the account number')).toBeInTheDocument();
    expect(document.querySelector('textarea')).not.toBeInTheDocument();
  });
});

describe('BankAccountsPage — reading a card', () => {
  it('names a card by its bank and its number, so two accounts at one bank can be told apart', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/bank-accounts/summary': dataResponse([
        summaryRow(meezan),
        summaryRow(account(ALLIED_ID, 'Meezan Bank', '5555555555')),
      ]),
    });
    render();

    expect(await screen.findByRole('button', { name: 'Meezan Bank, account 0123456789' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Meezan Bank, account 5555555555' })).toBeInTheDocument();
  });

  it('leaves the number and the IBAN above the card’s click area, so they can be selected by hand', async () => {
    stub = stubFetch({ ...BASE });
    render();

    const card = await waitFor(() => cardOf('Meezan Bank'));
    // No layout in jsdom, so this pins the classes that lift them over the stretched button.
    for (const text of ['0123456789', 'PK36 SCBL 0000 0011 2345 6702']) {
      expect(within(card).getByText(text)).toHaveClass('relative', 'z-10', 'select-text');
    }
  });
});
