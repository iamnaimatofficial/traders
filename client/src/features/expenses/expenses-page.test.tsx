import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { administrator, staffUser } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, StubResponse } from '@/test/api-mock';
import { formatDateInput } from '@/lib/date-input';
import { describeRange } from '@/lib/date-ranges';
import { ExpensesPage } from './expenses-page';
import { currentMonthRange } from './expenses.api';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });
const staff = staffUser({ id: 'u2', name: 'Sara', email: 'sara@naimat.test' });

const RENT = '77777777-7777-4777-8777-777777777777';
const POWER = '88888888-8888-4888-8888-888888888888';

const page = (rows: unknown[], total = rows.length): StubResponse => ({
  status: 200,
  body: { data: rows, meta: { total, page: 1, pageSize: 15, pageCount: 1 } },
});

const categories = page([
  { id: RENT, name: 'Shop rent', active: true, expenseCount: 1, createdAt: '', updatedAt: '' },
  { id: POWER, name: 'Electricity', active: true, expenseCount: 1, createdAt: '', updatedAt: '' },
]);

const rentExpense = {
  id: 'e1',
  categoryId: RENT,
  categoryName: 'Shop rent',
  amount: '35000.00',
  date: '2026-09-02T07:00:00.000Z',
  paymentMethod: 'Bank',
  reference: 'RENT-09',
  notes: 'Monthly shop rent',
  createdByName: 'Owner',
  createdAt: '2026-09-02T07:00:00.000Z',
};

const summary = dataResponse({
  currency: 'PKR',
  timezone: 'Asia/Karachi',
  rangeLabel: '2026-09-01 to 2026-09-30',
  revenue: '120000.00',
  costOfGoodsSold: '80000.00',
  grossProfit: '40000.00',
  expenses: '35400.00',
  expenseCount: 2,
  netProfit: '4600.00',
  byCategory: [
    { categoryId: RENT, categoryName: 'Shop rent', amount: '35000.00', count: 1 },
    { categoryId: POWER, categoryName: 'Electricity', amount: '400.00', count: 1 },
  ],
});

const BASE = {
  'GET /api/auth/me': dataResponse(admin),
  'GET /api/expenses': page([rentExpense]),
  'GET /api/expenses/summary': summary,
  'GET /api/expense-categories': categories,
  'GET /api/business': dataResponse({ id: 'b1', name: 'Naimat Traders', currency: 'PKR', defaultPaymentMethod: 'Cash' }),
};

/** The value of a stat tile, read the way the other screens read one. */
function tile(label: string): HTMLElement {
  const heading = screen.getByText(label, { selector: 'p' });
  return heading.closest('div') as HTMLElement;
}

describe('ExpensesPage', () => {
  it('shows the profit the server calculated, expenses included', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<ExpensesPage />, { user: admin });

    await waitFor(() => expect(tile('Net profit')).toHaveTextContent('4,600.00'));
    expect(tile('Sales')).toHaveTextContent('120,000.00');
    expect(tile('Gross profit')).toHaveTextContent('40,000.00');
    expect(tile('Expenses')).toHaveTextContent('35,400.00');
    // Nothing is recomputed here: the net figure comes from the server as-is.
    expect(tile('Net profit')).toHaveTextContent('Gross profit less expenses');
  });

  it('opens on the current month', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<ExpensesPage />, { user: admin });

    const month = currentMonthRange();
    // By role: each date box also has a calendar button that carries its name.
    expect(await screen.findByRole('textbox', { name: /from date/i })).toHaveValue(formatDateInput(month.dateFrom));
    expect(screen.getByRole('textbox', { name: /to date/i })).toHaveValue(formatDateInput(month.dateTo));

    // Both requests carry that range, so the table and the figures agree.
    await waitFor(() => {
      expect(stub?.calls.some((call) => call.key === 'GET /api/expenses')).toBe(true);
    });

    const list = stub.calls.find((call) => call.key === 'GET /api/expenses');
    expect(list?.url).toContain(`dateFrom=${month.dateFrom}`);
    expect(list?.url).toContain(`dateTo=${month.dateTo}`);

    const figures = stub.calls.find((call) => call.key === 'GET /api/expenses/summary');
    expect(figures?.url).toContain(`dateFrom=${month.dateFrom}`);
    expect(figures?.url).toContain(`dateTo=${month.dateTo}`);
  });

  it('says which period the profit figures cover', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<ExpensesPage />, { user: admin });

    await screen.findByText('Net profit', { selector: 'p' });
    const caption = screen.getByText('Showing').closest('p') as HTMLElement;
    // The page opens on the whole of the current month — first day to last, not the
    // "This month" preset that ends today — and the cards follow those dates, so the
    // caption names them rather than a label that would mean something slightly
    // different.
    const month = currentMonthRange();
    expect(within(caption).getByText(describeRange(month.dateFrom, month.dateTo))).toBeInTheDocument();
  });

  it('lists an expense with its heading, amount and reference', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<ExpensesPage />, { user: admin });

    // Scoped to the table: the same heading and amount also appear in the
    // breakdown panel and in the category filter.
    const table = await screen.findByRole('table');
    const row = within(table).getByText('Shop rent').closest('tr') as HTMLElement;
    expect(within(row).getByText(/35,000\.00/)).toBeInTheDocument();
    expect(within(row).getByText('RENT-09')).toBeInTheDocument();
    expect(within(row).getByText('Monthly shop rent')).toBeInTheDocument();
  });

  it('breaks the spending down by heading, largest first', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<ExpensesPage />, { user: admin });

    const breakdown = await screen.findByLabelText('Expenses by category');
    expect(breakdown.textContent).toMatch(/Shop rent[\s\S]*Electricity/);
    // Anchored, so Electricity's 400.00 is not matched by the 35,400.00 total.
    expect(within(breakdown).getByText(/^\D*400\.00$/)).toBeInTheDocument();
    // The panel's own total, so a reader can check it against the tile.
    expect(within(breakdown).getByText(/^\D*35,400\.00$/)).toBeInTheDocument();
  });

  it('records an expense, sending the amount as a string and a real instant', async () => {
    stub = stubFetch({ ...BASE, 'POST /api/expenses': dataResponse(rentExpense, 201) });
    renderWithProviders(<ExpensesPage />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: /record expense/i }));
    await userEvent.selectOptions(await screen.findByLabelText(/^category$/i), RENT);
    await userEvent.type(screen.getByLabelText(/^amount$/i), '35000');
    await userEvent.type(screen.getByLabelText(/^reference$/i), 'RENT-09');

    const submit = screen.getAllByRole('button', { name: /record expense/i }).at(-1) as HTMLElement;
    await userEvent.click(submit);

    await waitFor(() => {
      const post = stub?.calls.find((call) => call.key === 'POST /api/expenses');
      expect(post?.body).toMatchObject({
        categoryId: RENT,
        amount: '35000',
        paymentMethod: 'Cash',
        reference: 'RENT-09',
        notes: null,
      });
    });
    const post = stub.calls.find((call) => call.key === 'POST /api/expenses');
    const body = post?.body as { date: string };
    expect(new Date(body.date).getTime()).toBeLessThanOrEqual(Date.now() + 1000);
  });

  it('defaults the payment method to the business setting and refuses a zero amount', async () => {
    stub = stubFetch({ ...BASE });
    renderWithProviders(<ExpensesPage />, { user: admin });

    await userEvent.click(await screen.findByRole('button', { name: /record expense/i }));
    expect(await screen.findByLabelText(/paid by/i)).toHaveValue('Cash');

    await userEvent.selectOptions(screen.getByLabelText(/^category$/i), RENT);
    await userEvent.type(screen.getByLabelText(/^amount$/i), '0');
    await userEvent.click(screen.getAllByRole('button', { name: /record expense/i }).at(-1) as HTMLElement);

    expect(await screen.findByText(/greater than zero/i)).toBeInTheDocument();
    expect(stub.calls.some((call) => call.key === 'POST /api/expenses')).toBe(false);
  });

  it('confirms before deleting, then removes it', async () => {
    stub = stubFetch({ ...BASE, 'DELETE /api/expenses/e1': { status: 204 } });
    renderWithProviders(<ExpensesPage />, { user: admin });

    const table = await screen.findByRole('table');
    const row = within(table).getByText('Shop rent').closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /delete expense/i }));

    expect(await screen.findByText(/delete this expense\?/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^delete expense$/i }));

    await waitFor(() => {
      expect(stub?.calls.some((call) => call.key === 'DELETE /api/expenses/e1')).toBe(true);
    });
  });

  it('shows Staff the figures but offers no way to change them', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/auth/me': dataResponse(staff) });
    renderWithProviders(<ExpensesPage />, { user: staff });

    await waitFor(() => expect(tile('Net profit')).toHaveTextContent('4,600.00'));
    expect(screen.queryByRole('button', { name: /record expense/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /edit/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /delete expense/i })).not.toBeInTheDocument();
  });

  it('surfaces a load failure with a retry', async () => {
    stub = stubFetch({
      ...BASE,
      'GET /api/expenses': errorResponse(500, 'INTERNAL_ERROR', 'The expenses could not be loaded.'),
    });
    renderWithProviders(<ExpensesPage />, { user: admin });

    expect(await screen.findByText('The expenses could not be loaded.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  it('says nothing is recorded rather than showing an empty panel', async () => {
    stub = stubFetch({ ...BASE, 'GET /api/expenses': page([]) });
    renderWithProviders(<ExpensesPage />, { user: admin });

    expect(await screen.findByText(/nothing recorded this month/i)).toBeInTheDocument();
  });
});

describe('currentMonthRange', () => {
  it('spans the whole calendar month containing the date', () => {
    expect(currentMonthRange(new Date(2026, 8, 15))).toEqual({ dateFrom: '2026-09-01', dateTo: '2026-09-30' });
  });

  it('handles February and a leap year without a special case', () => {
    expect(currentMonthRange(new Date(2026, 1, 10))).toEqual({ dateFrom: '2026-02-01', dateTo: '2026-02-28' });
    expect(currentMonthRange(new Date(2028, 1, 10))).toEqual({ dateFrom: '2028-02-01', dateTo: '2028-02-29' });
  });

  it('handles December, where the next month is in the following year', () => {
    expect(currentMonthRange(new Date(2026, 11, 31))).toEqual({ dateFrom: '2026-12-01', dateTo: '2026-12-31' });
  });
});
