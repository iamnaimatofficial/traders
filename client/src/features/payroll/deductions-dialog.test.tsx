import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { administrator } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, RouteMap } from '@/test/api-mock';
import { DeductionsDialog } from './deductions-dialog';
import type { Deduction, EmployeePayrollRow } from './payroll.api';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });

const employee: EmployeePayrollRow = {
  userId: 'u-ali',
  name: 'Ali Raza',
  roleName: 'Staff',
  active: true,
  salaryType: 'FIXED',
  baseSalary: '40000',
  commissionRate: '0',
  recoveryRate: '0',
  commission: null,
  deductions: [],
  standingDeductions: '0',
  payslip: null,
  projectedNet: '40000',
};

const advance: Deduction = { id: 'd1', title: 'Advance recovery', amount: '2000', active: true };
const loan: Deduction = { id: 'd2', title: 'Old loan', amount: '700', active: false };

const LIST = 'GET /api/payroll/employees/u-ali/deductions';

function render(routes: RouteMap = {}, canManage = true) {
  stub = stubFetch({ 'GET /api/auth/me': dataResponse(admin), [LIST]: dataResponse([advance, loan]), ...routes });
  return renderWithProviders(<DeductionsDialog open onClose={() => undefined} employee={employee} canManage={canManage} currency="PKR" />, {
    user: admin,
  });
}

const callsTo = (key: string) => stub?.calls.filter((call) => call.key === key) ?? [];

describe('DeductionsDialog', () => {
  it('lists the deductions, and says which are on, with what is taken each month', async () => {
    render();

    const list = await screen.findByRole('list', { name: /standing deductions/i });
    expect(within(list).getByText('Advance recovery')).toBeInTheDocument();
    expect(within(list).getByText('Old loan')).toBeInTheDocument();
    expect(within(list).getByText('Taken every month')).toBeInTheDocument();
    expect(within(list).getByText('Switched off')).toBeInTheDocument();
    // Only the one that is on counts towards the monthly total.
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/taken each month/i).parentElement).toHaveTextContent('2,000.00');
  });

  it('explains that a payslip copies them, so changing one never alters a payslip already made', async () => {
    render();

    expect(await screen.findByText(/never alters a payslip already made/i)).toBeInTheDocument();
  });

  it('invites the first one when there are none', async () => {
    render({ [LIST]: dataResponse([]) });

    expect(await screen.findByText(/no standing deductions/i)).toBeInTheDocument();
  });

  it('adds a deduction with its title, and clears the form', async () => {
    render({ 'POST /api/payroll/employees/u-ali/deductions': dataResponse({ id: 'd3', title: 'Uniform', amount: '500', active: true }, 201) });
    await screen.findByRole('list', { name: /standing deductions/i });

    await userEvent.type(screen.getByLabelText('Deduction title'), '  Uniform ');
    await userEvent.type(screen.getByLabelText('Deduction amount'), '500');
    await userEvent.click(screen.getByRole('button', { name: /add deduction/i }));

    await waitFor(() => expect(callsTo('POST /api/payroll/employees/u-ali/deductions')[0]?.body).toEqual({ title: 'Uniform', amount: '500' }));
    await waitFor(() => expect(screen.getByLabelText('Deduction title')).toHaveValue(''));
  });

  it('will not send a deduction without a title or with a bad amount, and says what is wrong beside each box', async () => {
    render();
    await screen.findByRole('list', { name: /standing deductions/i });

    await userEvent.click(screen.getByRole('button', { name: /add deduction/i }));
    expect(await screen.findByText(/enter a title of at least 2 characters/i)).toBeInTheDocument();
    expect(screen.getByText(/enter an amount, like 2500/i)).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Deduction title'), 'Fine');
    await userEvent.type(screen.getByLabelText('Deduction amount'), '0');
    await userEvent.click(screen.getByRole('button', { name: /add deduction/i }));
    expect(await screen.findByText(/amount above zero/i)).toBeInTheDocument();

    expect(callsTo('POST /api/payroll/employees/u-ali/deductions')).toHaveLength(0);
  });

  it('shows the server’s refusal', async () => {
    render({ 'POST /api/payroll/employees/u-ali/deductions': errorResponse(404, 'NOT_FOUND', 'That employee was not found.') });
    await screen.findByRole('list', { name: /standing deductions/i });

    await userEvent.type(screen.getByLabelText('Deduction title'), 'Uniform');
    await userEvent.type(screen.getByLabelText('Deduction amount'), '500');
    await userEvent.click(screen.getByRole('button', { name: /add deduction/i }));

    expect(await screen.findByText(/that employee was not found/i)).toBeInTheDocument();
  });

  it('switches one off and on without removing it', async () => {
    render({ 'PATCH /api/payroll/deductions/d1': dataResponse({ ...advance, active: false }) });
    await screen.findByRole('list', { name: /standing deductions/i });

    await userEvent.click(screen.getByRole('switch', { name: /advance recovery is on/i }));

    await waitFor(() => expect(callsTo('PATCH /api/payroll/deductions/d1')[0]?.body).toEqual({ active: false }));
  });

  it('edits the title and amount in place, sending both', async () => {
    render({ 'PATCH /api/payroll/deductions/d1': dataResponse({ ...advance, title: 'Loan instalment', amount: '2500.50' }) });
    await screen.findByRole('list', { name: /standing deductions/i });

    await userEvent.click(screen.getByRole('button', { name: /edit advance recovery/i }));
    const title = screen.getByLabelText('Title for Advance recovery');
    await userEvent.clear(title);
    await userEvent.type(title, 'Loan instalment');
    const amount = screen.getByLabelText('Amount for Advance recovery');
    await userEvent.clear(amount);
    await userEvent.type(amount, '2500.50');
    await userEvent.click(screen.getByRole('button', { name: /save advance recovery/i }));

    await waitFor(() => expect(callsTo('PATCH /api/payroll/deductions/d1')[0]?.body).toEqual({ title: 'Loan instalment', amount: '2500.50' }));
  });

  it('keeps editing open, with a message, when the edit is not valid', async () => {
    render();
    await screen.findByRole('list', { name: /standing deductions/i });

    await userEvent.click(screen.getByRole('button', { name: /edit advance recovery/i }));
    const amount = screen.getByLabelText('Amount for Advance recovery');
    await userEvent.clear(amount);
    await userEvent.type(amount, 'abc');
    await userEvent.click(screen.getByRole('button', { name: /save advance recovery/i }));

    expect(await screen.findByText(/enter an amount, like 2500/i)).toBeInTheDocument();
    expect(callsTo('PATCH /api/payroll/deductions/d1')).toHaveLength(0);
  });

  it('removes a deduction', async () => {
    render({ 'DELETE /api/payroll/deductions/d2': { status: 204 } });
    await screen.findByRole('list', { name: /standing deductions/i });

    await userEvent.click(screen.getByRole('button', { name: /remove old loan/i }));

    await waitFor(() => expect(callsTo('DELETE /api/payroll/deductions/d2')).toHaveLength(1));
  });

  it('is read-only for someone who may only view payroll', async () => {
    render({}, false);

    await screen.findByRole('list', { name: /standing deductions/i });
    expect(screen.queryByRole('button', { name: /add deduction/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /edit advance recovery/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /remove/i })).not.toBeInTheDocument();
  });
});
