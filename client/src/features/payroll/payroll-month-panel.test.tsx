import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { administrator, staffUser } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, RouteMap } from '@/test/api-mock';
import { PERMISSIONS } from '@/features/auth/permissions';
import { PayrollMonthPanel } from './payroll-month-panel';
import { currentMonth, monthLabel } from './payroll.api';
import type { EmployeePayrollRow, PayrollOverview, PayslipSummary } from './payroll.api';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const manager = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });
const viewer = staffUser({ id: 'u2', name: 'Accountant', permissions: [PERMISSIONS.PAYROLL_VIEW] });

const slip = (overrides: Partial<PayslipSummary> = {}): PayslipSummary => ({
  id: 'p1',
  number: 'PS-000001',
  userId: 'u-bilal',
  periodMonth: currentMonth(),
  employeeName: 'Bilal Ahmed',
  employeeRole: 'Staff',
  salaryType: 'FIXED',
  baseSalary: '50000',
  additions: '5000',
  deductions: '0',
  netSalary: '55000',
  status: 'UNPAID',
  paidAt: null,
  paidMethod: null,
  createdAt: '2026-10-20T05:00:00.000Z',
  ...overrides,
});

const ali: EmployeePayrollRow = {
  userId: 'u-ali',
  name: 'Ali Raza',
  roleName: 'Staff',
  active: true,
  salaryType: 'FIXED',
  baseSalary: '40000',
  commissionRate: '0',
  recoveryRate: '0',
  commission: null,
  deductions: [
    { id: 'd1', title: 'Advance recovery', amount: '2000', active: true },
    { id: 'd2', title: 'Old loan', amount: '700', active: false },
  ],
  standingDeductions: '2000',
  payslip: null,
  projectedNet: '38000',
};
const bilal: EmployeePayrollRow = {
  userId: 'u-bilal',
  name: 'Bilal Ahmed',
  roleName: 'Staff',
  active: true,
  salaryType: 'FIXED',
  baseSalary: '50000',
  commissionRate: '0',
  recoveryRate: '0',
  commission: null,
  deductions: [],
  standingDeductions: '0',
  payslip: slip(),
  projectedNet: '50000',
};
const imran: EmployeePayrollRow = {
  userId: 'u-imran',
  name: 'Imran Yousaf',
  roleName: 'Order Booker',
  active: true,
  salaryType: 'COMMISSION',
  baseSalary: '0',
  commissionRate: '2.5',
  recoveryRate: '0',
  commission: {
    sales: { sold: '1500000', returned: '0', invoiceCount: 42, base: '1500000', rate: '2.5', amount: '37500' },
    recovery: { base: '200000', rate: '0', amount: '0' },
    total: '37500',
  },
  deductions: [],
  standingDeductions: '0',
  payslip: slip({ id: 'p2', number: 'PS-000002', userId: 'u-imran', employeeName: 'Imran Yousaf', baseSalary: '0', additions: '37500', netSalary: '37500', status: 'PAID' }),
  projectedNet: '0',
};

const hamza: EmployeePayrollRow = {
  ...ali,
  userId: 'u-hamza',
  name: 'Hamza Tariq',
  roleName: 'Order Booker',
  salaryType: 'SALARY_COMMISSION',
  baseSalary: '30000',
  commissionRate: '2',
  recoveryRate: '4',
  commission: {
    sales: { sold: '500000', returned: '20000', invoiceCount: 12, base: '480000', rate: '2', amount: '9600' },
    recovery: { base: '200000', rate: '4', amount: '8000' },
    total: '17600',
  },
  projectedNet: '45600',
};

const overview = (rows: EmployeePayrollRow[] = [ali, bilal, imran]): PayrollOverview => ({
  month: currentMonth(),
  monthLabel: monthLabel(currentMonth()),
  rows,
  summary: { employees: rows.length, withPayslip: 2, awaitingPayslip: 1, totalNet: '92500', paidNet: '37500', unpaidNet: '55000' },
});

const business = dataResponse({ id: 'b1', name: 'Naimat Traders', currency: 'PKR', defaultPaymentMethod: 'Cash' });

function render(routes: RouteMap = {}, user = manager) {
  stub = stubFetch({
    'GET /api/auth/me': dataResponse(user),
    'GET /api/business': business,
    'GET /api/payroll': dataResponse(overview()),
    ...routes,
  });
  return renderWithProviders(<PayrollMonthPanel />, { user });
}

const rowOf = async (name: string) => (await screen.findByText(name)).closest('tr') as HTMLElement;

describe('PayrollMonthPanel', () => {
  it('lists every employee with their base salary, standing deductions and projected net', async () => {
    render();

    const row = await rowOf('Ali Raza');
    expect(within(row).getByText('Staff')).toBeInTheDocument();
    expect(within(row).getByText(/40,000\.00/)).toBeInTheDocument();
    // Only the deductions that are switched on count, and they are named.
    expect(within(row).getByText(/2,000\.00/)).toBeInTheDocument();
    expect(within(row).getByText('Advance recovery')).toBeInTheDocument();
    expect(within(row).queryByText(/Old loan/)).not.toBeInTheDocument();
    // Before a payslip exists the net is marked as a projection.
    expect(within(row).getByText(/38,000\.00/)).toBeInTheDocument();
    expect(within(row).getByText('Projected')).toBeInTheDocument();
    expect(within(row).getByText('No payslip')).toBeInTheDocument();
  });

  it('shows a payslip’s own net and status in place of the projection', async () => {
    render();

    const bilalRow = await rowOf('Bilal Ahmed');
    expect(within(bilalRow).getByText(/55,000\.00/)).toBeInTheDocument();
    expect(within(bilalRow).getByText(/includes .*5,000\.00 added/i)).toBeInTheDocument();
    expect(within(bilalRow).getByText('Unpaid')).toBeInTheDocument();
    expect(within(bilalRow).queryByText('Projected')).not.toBeInTheDocument();

    const imranRow = await rowOf('Imran Yousaf');
    expect(within(imranRow).getByText('Paid')).toBeInTheDocument();
    expect(within(imranRow).getByText('Commission only')).toBeInTheDocument();
    expect(within(imranRow).getByText(/2\.5% sales$/)).toBeInTheDocument();
  });

  it('shows what sales and recovery have earned so far, each with its percentage and what it is of', async () => {
    render({ 'GET /api/payroll': dataResponse(overview([ali, imran, hamza])) });

    const row = await rowOf('Hamza Tariq');
    const headers = screen.getAllByRole('columnheader').map((cell) => cell.textContent?.trim());
    const cell = (name: string, of = row) => within(of).getAllByRole('cell')[headers.indexOf(name)];
    expect(cell('Salary')).toHaveTextContent('30,000.00');
    expect(within(row).getByRole('button', { name: /change salary for hamza tariq/i })).toBeInTheDocument();
    expect(cell('Sales commission')).toHaveTextContent(/9,600\.00.*2% of 480,000.*after 20,000 returned/);
    expect(cell('Recovery commission')).toHaveTextContent(/8,000\.00.*4% of 200,000/);
    // Said again under the net, which is the column a phone still shows.
    expect(cell('Net salary')).toHaveTextContent(/45,600\.00.*Projected.*with .*17,600\.00 commission.*No payslip/);

    // A dash where the person earns nothing that way at all.
    const aliRow = await rowOf('Ali Raza');
    expect(cell('Sales commission', aliRow)).toHaveTextContent('—');
    expect(cell('Recovery commission', await rowOf('Imran Yousaf'))).toHaveTextContent('—');
  });

  it('totals the month in cards: employees, net, paid and unpaid', async () => {
    render();

    await screen.findByText('Ali Raza');
    const band = screen.getByRole('region', { name: /payroll totals/i });
    expect(within(band).getByText('Employees')).toBeInTheDocument();
    expect(within(band).getByText(/92,500\.00/)).toBeInTheDocument();
    expect(within(band).getByText(/37,500\.00/)).toBeInTheDocument();
    expect(within(band).getAllByText(/55,000\.00/).length).toBeGreaterThan(0);
  });

  it('asks the server for the month chosen', async () => {
    render({ 'GET /api/payroll': dataResponse(overview()) });
    await screen.findByText('Ali Raza');

    // A month is chosen from the calendar, which opens on the year being shown.
    await userEvent.click(screen.getByLabelText('Month'));
    const calendar = screen.getByRole('dialog', { name: /choose a month/i });
    await userEvent.click(within(calendar).getByRole('button', { name: 'Previous year' }));
    await userEvent.click(within(calendar).getByRole('button', { name: 'September' }));

    const year = new Date().getFullYear() - 1;
    await waitFor(() => expect(stub?.calls.some((call) => call.key === 'GET /api/payroll' && call.url.includes(`month=${year}-09`))).toBe(true));
  });

  it('offers a manager every action, in the right place for each row', async () => {
    render();

    const aliRow = await rowOf('Ali Raza');
    expect(within(aliRow).getByRole('button', { name: /deductions for ali raza/i })).toBeInTheDocument();
    expect(within(aliRow).getByRole('button', { name: /change salary for ali raza/i })).toBeInTheDocument();
    expect(within(aliRow).getByRole('button', { name: /create payslip for ali raza/i })).toBeInTheDocument();
    expect(within(aliRow).queryByRole('link', { name: /view payslip/i })).not.toBeInTheDocument();

    const bilalRow = await rowOf('Bilal Ahmed');
    expect(within(bilalRow).getByRole('link', { name: /view payslip for bilal ahmed/i })).toHaveAttribute('href', '/payroll/payslips/p1');
    expect(within(bilalRow).getByRole('button', { name: /mark bilal ahmed's payslip paid/i })).toBeInTheDocument();
    expect(within(bilalRow).queryByRole('button', { name: /create payslip/i })).not.toBeInTheDocument();
    // Salary is not changed once a payslip is being worked on.
    expect(within(bilalRow).queryByRole('button', { name: /change salary/i })).not.toBeInTheDocument();

    const imranRow = await rowOf('Imran Yousaf');
    expect(within(imranRow).getByRole('link', { name: /view payslip/i })).toBeInTheDocument();
    expect(within(imranRow).queryByRole('button', { name: /mark .* paid/i })).not.toBeInTheDocument();
    // No fixed salary to change for someone paid by commission.
    expect(within(imranRow).queryByRole('button', { name: /change salary/i })).not.toBeInTheDocument();
  });

  it('lets a viewer read everything and change nothing', async () => {
    render({}, viewer);

    const aliRow = await rowOf('Ali Raza');
    expect(within(aliRow).getByRole('button', { name: /deductions for ali raza/i })).toBeInTheDocument();
    expect(within(aliRow).queryByRole('button', { name: /create payslip/i })).not.toBeInTheDocument();
    expect(within(aliRow).queryByRole('button', { name: /change salary/i })).not.toBeInTheDocument();
    const bilalRow = await rowOf('Bilal Ahmed');
    expect(within(bilalRow).getByRole('link', { name: /view payslip/i })).toBeInTheDocument();
    expect(within(bilalRow).queryByRole('button', { name: /mark .* paid/i })).not.toBeInTheDocument();
  });

  it('offers no new payslip for someone who is no longer active', async () => {
    render({ 'GET /api/payroll': dataResponse(overview([{ ...ali, active: false }])) });

    const row = await rowOf('Ali Raza');
    expect(within(row).getByText('(inactive)')).toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: /create payslip/i })).not.toBeInTheDocument();
  });

  it('opens the payslip form from a row, for that employee and month', async () => {
    render({
      [`GET /api/payroll/employees/u-ali/draft`]: dataResponse({
        userId: 'u-ali',
        name: 'Ali Raza',
        roleName: 'Staff',
        month: currentMonth(),
        monthLabel: monthLabel(currentMonth()),
        salaryType: 'FIXED',
        baseSalary: '40000',
        standingLines: [],
        commission: null,
        commissionLines: [],
        monthOpen: true,
        existing: null,
      }),
    });
    const row = await rowOf('Ali Raza');

    await userEvent.click(within(row).getByRole('button', { name: /create payslip for ali raza/i }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/new payslip — ali raza/i)).toBeInTheDocument();
    await waitFor(() =>
      expect(stub?.calls.some((call) => call.key === 'GET /api/payroll/employees/u-ali/draft' && call.url.includes(`month=${currentMonth()}`))).toBe(true),
    );
  });

  it('opens the payment dialog for an unpaid payslip', async () => {
    render();
    const row = await rowOf('Bilal Ahmed');

    await userEvent.click(within(row).getByRole('button', { name: /mark bilal ahmed's payslip paid/i }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/pay bilal ahmed/i)).toBeInTheDocument();
    expect(within(dialog).getByText(`PS-000001 · ${monthLabel(currentMonth())}`)).toBeInTheDocument();
  });

  it('says so when there is nobody to pay, and when the month cannot be loaded', async () => {
    render({ 'GET /api/payroll': dataResponse({ ...overview([]), summary: { employees: 0, withPayslip: 0, awaitingPayslip: 0, totalNet: '0', paidNet: '0', unpaidNet: '0' } }) });
    expect(await screen.findByText('No employees yet')).toBeInTheDocument();
    stub?.restore();

    render({ 'GET /api/payroll': errorResponse(500, 'INTERNAL', 'Something broke.') });
    expect((await screen.findAllByText(/something broke/i)).length).toBeGreaterThan(0);
  });
});
