import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { administrator, staffUser } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, RouteMap, StubResponse } from '@/test/api-mock';
import { PERMISSIONS } from '@/features/auth/permissions';
import { NAV_GROUPS } from '@/components/nav-model';
import { PayDialog } from './pay-dialog';
import { PayrollPage } from './payroll-page';
import { PayslipsPanel } from './payslips-panel';
import { SalaryDialog } from './salary-dialog';
import { validateAmount, validateTitle } from './line-validation';
import { currentMonth, monthLabel } from './payroll.api';
import type { EmployeePayrollRow, PayslipSummary } from './payroll.api';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });
const business = dataResponse({ id: 'b1', name: 'Naimat Traders', currency: 'PKR', defaultPaymentMethod: 'Bank' });
const callsTo = (key: string) => stub?.calls.filter((call) => call.key === key) ?? [];

const summary = (overrides: Partial<PayslipSummary> = {}): PayslipSummary => ({
  id: 'p1',
  number: 'PS-000001',
  userId: 'u-ali',
  periodMonth: '2026-10',
  employeeName: 'Ali Raza',
  employeeRole: 'Staff',
  salaryType: 'FIXED',
  baseSalary: '50000',
  additions: '0',
  deductions: '0',
  netSalary: '50000',
  status: 'UNPAID',
  paidAt: null,
  paidMethod: null,
  createdAt: '2026-10-20T05:00:00.000Z',
  ...overrides,
});

describe('titles and amounts', () => {
  it('accept a sensible title and refuse one that is blank, one letter, or too long', () => {
    expect(validateTitle('Advance recovery')).toBeNull();
    expect(validateTitle('  ok  ')).toBeNull();
    expect(validateTitle('')).toMatch(/at least 2/);
    expect(validateTitle(' x ')).toMatch(/at least 2/);
    expect(validateTitle('x'.repeat(81))).toMatch(/80/);
  });

  it('accept money with up to two decimals, and refuse everything else', () => {
    for (const ok of ['1', '2500', '2500.5', '2500.50', '0.01']) expect(validateAmount(ok)).toBeNull();
    for (const bad of ['', 'abc', '1.234', '-5', '1,000', '1e3', ' ', '.5', '5.']) expect(validateAmount(bad)).not.toBeNull();
    expect(validateAmount('0')).toMatch(/above zero/);
    expect(validateAmount('0.00')).toMatch(/above zero/);
  });

  it('write a month the way a person reads it', () => {
    expect(monthLabel('2026-10')).toBe('October 2026');
    expect(currentMonth()).toMatch(/^\d{4}-(0[1-9]|1[0-2])$/);
  });
});

describe('PayDialog', () => {
  function render(routes: RouteMap = {}, onClose = vi.fn(), onPaid = vi.fn()) {
    stub = stubFetch({
      'GET /api/auth/me': dataResponse(admin),
      'GET /api/business': business,
      'GET /api/payment-methods': {
        status: 200,
        body: {
          data: [{ name: 'Bank' }, { name: 'Cash' }, { name: 'JazzCash' }],
          meta: { total: 3, page: 1, pageSize: 100, pageCount: 1 },
        },
      },
      ...routes,
    });
    renderWithProviders(<PayDialog open payslip={summary({ netSalary: '53000' })} currency="PKR" onClose={onClose} onPaid={onPaid} />, { user: admin });
    return { onClose, onPaid };
  }

  it('says who is being paid, how much, and what recording it does', async () => {
    render();

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Pay Ali Raza')).toBeInTheDocument();
    expect(within(dialog).getByText('PS-000001 · October 2026')).toBeInTheDocument();
    expect(within(dialog).getAllByText(/53,000\.00/).length).toBeGreaterThan(0);
    expect(within(dialog).getByText(/records a salaries expense/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/mark the payslip unpaid again to undo it/i)).toBeInTheDocument();
  });

  it('starts on the shop’s usual way of paying, as a dropdown of its payment methods', async () => {
    render();

    await waitFor(() => expect(screen.getByLabelText(/paid by/i)).toHaveValue('Bank'));
    const options = within(screen.getByLabelText(/paid by/i)).getAllByRole('option').map((option) => option.textContent);
    expect(options).toEqual(['Bank', 'Cash', 'JazzCash']);
  });

  it('starts on Cash when the shop has no usual method set', async () => {
    render({ 'GET /api/business': dataResponse({ id: 'b1', name: 'Naimat Traders', currency: 'PKR', defaultPaymentMethod: '' }) });

    await waitFor(() => expect(screen.getByLabelText(/paid by/i)).toHaveValue('Cash'));
  });

  it('sends the method, a date no later than now, and the reference when there is one', async () => {
    const { onClose, onPaid } = render({ 'POST /api/payroll/payslips/p1/pay': dataResponse(summary({ status: 'PAID' })) });
    await waitFor(() => expect(screen.getByLabelText(/paid by/i)).toHaveValue('Bank'));
    await userEvent.selectOptions(screen.getByLabelText(/paid by/i), 'Cash');
    await userEvent.type(screen.getByLabelText(/^reference/i), 'RCPT-9');

    await userEvent.click(screen.getByRole('button', { name: /mark as paid/i }));

    await waitFor(() => expect(callsTo('POST /api/payroll/payslips/p1/pay')).toHaveLength(1));
    const body = callsTo('POST /api/payroll/payslips/p1/pay')[0]?.body as { paymentMethod: string; paidAt: string; reference: string };
    expect(body).toMatchObject({ paymentMethod: 'Cash', reference: 'RCPT-9' });
    expect(new Date(body.paidAt).getTime()).toBeLessThanOrEqual(Date.now());
    await waitFor(() => expect(onPaid).toHaveBeenCalled());
    expect(onClose).toHaveBeenCalled();
  });

  it('leaves the reference out when none is typed', async () => {
    render({ 'POST /api/payroll/payslips/p1/pay': dataResponse(summary({ status: 'PAID' })) });
    await waitFor(() => expect(screen.getByLabelText(/paid by/i)).toHaveValue('Bank'));

    await userEvent.click(screen.getByRole('button', { name: /mark as paid/i }));

    await waitFor(() => expect(callsTo('POST /api/payroll/payslips/p1/pay')).toHaveLength(1));
    expect(callsTo('POST /api/payroll/payslips/p1/pay')[0]?.body).not.toHaveProperty('reference');
  });

  it('shows the server’s refusal and stays open', async () => {
    const { onClose } = render({ 'POST /api/payroll/payslips/p1/pay': errorResponse(409, 'CONFLICT', 'This payslip has already been paid.') });
    await waitFor(() => expect(screen.getByLabelText(/paid by/i)).toHaveValue('Bank'));

    await userEvent.click(screen.getByRole('button', { name: /mark as paid/i }));

    expect(await screen.findByText(/already been paid/i)).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('SalaryDialog', () => {
  const employee: EmployeePayrollRow = {
    userId: 'u-ali',
    name: 'Ali Raza',
    roleName: 'Staff',
    active: true,
    salaryType: 'FIXED',
    baseSalary: '50000',
    commissionRate: '0',
    recoveryRate: '0',
    commission: null,
    deductions: [],
    standingDeductions: '0',
    payslip: null,
    projectedNet: '50000',
  };

  function render(routes: RouteMap = {}, onClose = vi.fn()) {
    stub = stubFetch({ 'GET /api/auth/me': dataResponse(admin), ...routes });
    renderWithProviders(<SalaryDialog open employee={employee} currency="PKR" onClose={onClose} />, { user: admin });
    return { onClose };
  }

  it('starts from the current salary, and says payslips already made keep theirs', async () => {
    render();

    expect(await screen.findByLabelText(/monthly salary/i)).toHaveValue('50000');
    expect(screen.getByText(/payslips already made keep the salary they were made with/i)).toBeInTheDocument();
  });

  it('saves the new salary and closes', async () => {
    const { onClose } = render({ 'PUT /api/payroll/employees/u-ali/salary': dataResponse({ userId: 'u-ali', baseSalary: '60000' }) });
    const box = await screen.findByLabelText(/monthly salary/i);
    await userEvent.clear(box);
    await userEvent.type(box, '60000');

    await userEvent.click(screen.getByRole('button', { name: /save salary/i }));

    await waitFor(() => expect(callsTo('PUT /api/payroll/employees/u-ali/salary')[0]?.body).toEqual({ salary: '60000' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('refuses a salary of nothing or one that is not an amount, before sending', async () => {
    render();
    const box = await screen.findByLabelText(/monthly salary/i);

    await userEvent.clear(box);
    await userEvent.type(box, '0');
    await userEvent.click(screen.getByRole('button', { name: /save salary/i }));
    expect(await screen.findByText(/amount above zero/i)).toBeInTheDocument();

    await userEvent.clear(box);
    await userEvent.type(box, 'lots');
    await userEvent.click(screen.getByRole('button', { name: /save salary/i }));
    expect(await screen.findByText(/enter an amount, like 2500/i)).toBeInTheDocument();

    expect(callsTo('PUT /api/payroll/employees/u-ali/salary')).toHaveLength(0);
  });

  it('shows the server’s reason', async () => {
    render({ 'PUT /api/payroll/employees/u-ali/salary': errorResponse(422, 'UNPROCESSABLE', 'Ali Raza is paid by commission, so there is no fixed salary to change here.') });
    await screen.findByLabelText(/monthly salary/i);

    await userEvent.click(screen.getByRole('button', { name: /save salary/i }));

    expect(await screen.findByText(/paid by commission/i)).toBeInTheDocument();
  });
});

describe('PayslipsPanel — the record', () => {
  const page = (rows: PayslipSummary[]): StubResponse => ({
    status: 200,
    body: { data: rows, meta: { total: rows.length, page: 1, pageSize: 15, pageCount: 1 } },
  });

  function render(routes: RouteMap = {}) {
    stub = stubFetch({ 'GET /api/auth/me': dataResponse(admin), 'GET /api/business': business, ...routes });
    return renderWithProviders(<PayslipsPanel />, { user: admin });
  }

  it('lists payslips with their number as a link, net salary and status', async () => {
    render({
      'GET /api/payroll/payslips': page([
        summary(),
        summary({ id: 'p2', number: 'PS-000002', employeeName: 'Bilal Ahmed', netSalary: '30000', status: 'PAID', paidAt: '2026-10-25T07:00:00.000Z', paidMethod: 'Cash' }),
        summary({ id: 'p3', number: 'PS-000003', employeeName: 'Imran Yousaf', status: 'CANCELLED' }),
      ]),
    });

    const link = await screen.findByRole('link', { name: 'PS-000001' });
    expect(link).toHaveAttribute('href', '/payroll/payslips/p1');
    const paid = (await screen.findByText('Bilal Ahmed')).closest('tr') as HTMLElement;
    expect(within(paid).getByText('Paid')).toBeInTheDocument();
    expect(within(paid).getByText(/30,000\.00/)).toBeInTheDocument();
    expect(within(paid).getByText(/cash/i)).toBeInTheDocument();
    expect(within((await screen.findByText('Imran Yousaf')).closest('tr') as HTMLElement).getByText('Cancelled')).toBeInTheDocument();
  });

  it('asks the server for the status and month chosen', async () => {
    render({ 'GET /api/payroll/payslips': page([summary()]) });
    await screen.findByText('PS-000001');

    await userEvent.selectOptions(screen.getByRole('combobox', { name: /filter by status/i }), 'PAID');
    await waitFor(() => expect(stub?.calls.some((call) => call.url.includes('status=PAID'))).toBe(true));

    // A month is chosen from the calendar, not typed: it names the month in words.
    await userEvent.click(screen.getByLabelText('Month'));
    await userEvent.click(within(screen.getByRole('dialog', { name: /choose a month/i })).getByRole('button', { name: 'September' }));
    const year = new Date().getFullYear();
    await waitFor(() => expect(stub?.calls.some((call) => call.url.includes(`month=${year}-09`))).toBe(true));
  });

  it('says when there are none, and when a filter matches none', async () => {
    render({ 'GET /api/payroll/payslips': page([]) });
    expect(await screen.findByText('No payslips yet')).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByRole('combobox', { name: /filter by status/i }), 'PAID');
    expect(await screen.findByText('No matching payslips')).toBeInTheDocument();
  });
});

describe('PayrollPage', () => {
  it('has the working month and the record as two tabs, opening on the month', async () => {
    stub = stubFetch({
      'GET /api/auth/me': dataResponse(admin),
      'GET /api/business': business,
      'GET /api/payroll': dataResponse({
        month: currentMonth(),
        monthLabel: 'October 2026',
        rows: [],
        summary: { employees: 0, withPayslip: 0, awaitingPayslip: 0, totalNet: '0', paidNet: '0', unpaidNet: '0' },
      }),
      'GET /api/payroll/payslips': { status: 200, body: { data: [], meta: { total: 0, page: 1, pageSize: 15, pageCount: 1 } } },
    });
    renderWithProviders(<PayrollPage />, { user: admin });

    expect(await screen.findByRole('tab', { name: 'Payroll', selected: true })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Payslips' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('tab', { name: 'Payslips' }));

    expect(await screen.findByText('No payslips yet')).toBeInTheDocument();
  });
});

describe('the Payroll menu item', () => {
  const records = NAV_GROUPS.find((group) => group.id === 'records');
  const item = records?.items.find((entry) => entry.to === '/payroll');

  it('sits under Records, behind the payroll permissions', () => {
    expect(item).toBeDefined();
    expect(item?.available).toBe(true);
    expect(item?.anyOf).toEqual([PERMISSIONS.PAYROLL_VIEW, PERMISSIONS.PAYROLL_MANAGE]);
  });

  it('is not held by Staff or an Order Booker, only by whoever is granted it', () => {
    const staff = staffUser({ id: 'u2', name: 'Counter' });
    const holds = (user: { permissions: string[] }) => item?.anyOf?.some((permission) => user.permissions.includes(permission));

    expect(holds(staff)).toBe(false);
    expect(holds(admin)).toBe(true);
    expect(holds(staffUser({ id: 'u3', name: 'Accounts', permissions: [PERMISSIONS.PAYROLL_VIEW] }))).toBe(true);
  });

  it('can be found by the words someone would type for it', () => {
    expect(item?.keywords).toEqual(expect.arrayContaining(['salary', 'payslip', 'wages']));
  });
});
