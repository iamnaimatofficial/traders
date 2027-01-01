import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { administrator } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, RouteMap } from '@/test/api-mock';
import { PayslipFormDialog } from './payslip-form-dialog';
import type { Payslip, PayslipDraft } from './payroll.api';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const admin = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });
const MONTH = '2026-10';

const draft = (overrides: Partial<PayslipDraft> = {}): PayslipDraft => ({
  userId: 'u-ali',
  name: 'Ali Raza',
  roleName: 'Staff',
  month: MONTH,
  monthLabel: 'October 2026',
  salaryType: 'FIXED',
  baseSalary: '50000',
  standingLines: [{ id: 'standing-0', kind: 'DEDUCTION', title: 'Advance recovery', amount: '2000' }],
  commission: null,
  commissionLines: [],
  monthOpen: false,
  existing: null,
  ...overrides,
});

const created: Payslip = {
  id: 'p1',
  number: 'PS-000001',
  userId: 'u-ali',
  periodMonth: MONTH,
  employeeName: 'Ali Raza',
  employeeRole: 'Staff',
  employeeCnic: null,
  salaryType: 'FIXED',
  baseSalary: '50000',
  additions: '5000',
  deductions: '2000',
  netSalary: '53000',
  status: 'UNPAID',
  notes: null,
  paidAt: null,
  paidMethod: null,
  paidReference: null,
  cancelledAt: null,
  cancelReason: null,
  createdByName: 'Owner',
  createdAt: '2026-10-20T05:00:00.000Z',
  lines: [],
};

const DRAFT = `GET /api/payroll/employees/u-ali/draft`;

function render(routes: RouteMap = {}, onSaved = vi.fn(), onClose = vi.fn()) {
  stub = stubFetch({ 'GET /api/auth/me': dataResponse(admin), [DRAFT]: dataResponse(draft()), ...routes });
  renderWithProviders(
    <PayslipFormDialog open employee={{ userId: 'u-ali', name: 'Ali Raza' }} month={MONTH} currency="PKR" onClose={onClose} onSaved={onSaved} />,
    { user: admin },
  );
  return { onSaved, onClose };
}

const net = () => screen.getByTestId('net-salary');
const postBody = () => stub?.calls.find((call) => call.key === 'POST /api/payroll/payslips')?.body as { userId: string; month: string; lines: unknown[]; notes?: string };

describe('PayslipFormDialog — creating', () => {
  it('opens with the base salary and the standing deductions already on it', async () => {
    render();

    expect(await screen.findByDisplayValue('Advance recovery')).toBeInTheDocument();
    expect(screen.getByLabelText('Line 1 type')).toHaveValue('DEDUCTION');
    expect(screen.getByLabelText('Line 1 amount')).toHaveValue('2000');
    expect(screen.getByText(/base salary/i, { selector: 'span' }).parentElement).toHaveTextContent('50,000.00');
    // 50,000 − 2,000
    expect(net()).toHaveTextContent('48,000.00');
  });

  it('adds a bonus, a commission, an allowance and a deduction, and totals them as it goes', async () => {
    render();
    await screen.findByDisplayValue('Advance recovery');

    await userEvent.click(screen.getByRole('button', { name: /^bonus$/i }));
    await userEvent.type(screen.getByLabelText('Line 2 title'), 'Eid bonus');
    await userEvent.type(screen.getByLabelText('Line 2 amount'), '5000');
    await userEvent.click(screen.getByRole('button', { name: /^commission$/i }));
    await userEvent.type(screen.getByLabelText('Line 3 title'), 'Sales commission');
    await userEvent.type(screen.getByLabelText('Line 3 amount'), '1500.50');
    await userEvent.click(screen.getByRole('button', { name: /^allowance$/i }));
    await userEvent.type(screen.getByLabelText('Line 4 title'), 'Travel');
    await userEvent.type(screen.getByLabelText('Line 4 amount'), '800');
    await userEvent.click(screen.getByRole('button', { name: /^deduction$/i }));
    await userEvent.type(screen.getByLabelText('Line 5 title'), 'Late arrivals');
    await userEvent.type(screen.getByLabelText('Line 5 amount'), '250.25');

    // 50,000 + 5,000 + 1,500.50 + 800 − 2,000 − 250.25
    expect(net()).toHaveTextContent('55,050.25');
    const totals = screen.getByLabelText('Payslip totals');
    // Additions and deductions are shown separately from the net.
    expect(within(totals).getByText(/bonus, commission and allowances/i)).toBeInTheDocument();
    expect(within(totals).getByText(/^deductions$/i)).toBeInTheDocument();
  });

  it('can change a line’s type, and the totals follow', async () => {
    render();
    await screen.findByDisplayValue('Advance recovery');

    await userEvent.selectOptions(screen.getByLabelText('Line 1 type'), 'BONUS');

    // The 2,000 is now added, not taken off.
    expect(net()).toHaveTextContent('52,000.00');
  });

  it('removes a line, including a standing deduction, for this payslip only', async () => {
    render();
    await screen.findByDisplayValue('Advance recovery');

    await userEvent.click(screen.getByRole('button', { name: /remove line 1/i }));

    expect(screen.queryByDisplayValue('Advance recovery')).not.toBeInTheDocument();
    expect(net()).toHaveTextContent('50,000.00');
    expect(screen.getByText(/none yet/i)).toBeInTheDocument();
  });

  it('sends the lines as typed, trimmed, with the employee and month — and no totals', async () => {
    const { onSaved, onClose } = render({ 'POST /api/payroll/payslips': dataResponse(created, 201) });
    await screen.findByDisplayValue('Advance recovery');
    await userEvent.click(screen.getByRole('button', { name: /^bonus$/i }));
    await userEvent.type(screen.getByLabelText('Line 2 title'), '  Eid bonus ');
    await userEvent.type(screen.getByLabelText('Line 2 amount'), '5000');
    await userEvent.type(screen.getByLabelText(/^notes$/i), 'Paid with the bonus');

    await userEvent.click(screen.getByRole('button', { name: /create payslip/i }));

    await waitFor(() => expect(postBody()).toBeDefined());
    expect(postBody()).toEqual({
      userId: 'u-ali',
      month: MONTH,
      lines: [
        { kind: 'DEDUCTION', title: 'Advance recovery', amount: '2000' },
        { kind: 'BONUS', title: 'Eid bonus', amount: '5000' },
      ],
      notes: 'Paid with the bonus',
    });
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ number: 'PS-000001' })));
    expect(onClose).toHaveBeenCalled();
  });

  it('sends an empty list for a plain payslip', async () => {
    render({ [DRAFT]: dataResponse(draft({ standingLines: [] })), 'POST /api/payroll/payslips': dataResponse(created, 201) });
    await screen.findByText(/none yet/i);

    await userEvent.click(screen.getByRole('button', { name: /create payslip/i }));

    await waitFor(() => expect(postBody()).toBeDefined());
    expect(postBody().lines).toEqual([]);
    expect(postBody().notes).toBeUndefined();
  });

  it('says what is wrong beside each line, and sends nothing', async () => {
    render();
    await screen.findByDisplayValue('Advance recovery');
    await userEvent.click(screen.getByRole('button', { name: /^bonus$/i }));
    await userEvent.type(screen.getByLabelText('Line 2 title'), 'x');
    await userEvent.type(screen.getByLabelText('Line 2 amount'), '12.345');

    await userEvent.click(screen.getByRole('button', { name: /create payslip/i }));

    expect(await screen.findByText(/at least 2 characters/i)).toBeInTheDocument();
    expect(screen.getByText(/enter an amount, like 2500/i)).toBeInTheDocument();
    expect(postBody()).toBeUndefined();
  });

  it('refuses deductions larger than the pay, before sending', async () => {
    render();
    await screen.findByDisplayValue('Advance recovery');
    const amount = screen.getByLabelText('Line 1 amount');
    await userEvent.clear(amount);
    await userEvent.type(amount, '60000');

    // Below zero, and said so: shown with its minus sign.
    expect(net()).toHaveTextContent(/-.*10,000.00/);
    await userEvent.click(screen.getByRole('button', { name: /create payslip/i }));

    expect(await screen.findByText(/below zero/i)).toBeInTheDocument();
    expect(postBody()).toBeUndefined();
  });

  it('refuses a payslip worth nothing', async () => {
    render({ [DRAFT]: dataResponse(draft({ baseSalary: '0', salaryType: 'COMMISSION', standingLines: [] })) });
    await screen.findByText(/none yet/i);

    await userEvent.click(screen.getByRole('button', { name: /create payslip/i }));

    expect(await screen.findByText(/nothing to pay/i)).toBeInTheDocument();
    expect(postBody()).toBeUndefined();
  });

  it('shows the server’s refusal and stays open', async () => {
    const { onClose } = render({
      'POST /api/payroll/payslips': errorResponse(409, 'CONFLICT', 'Ali Raza already has a payslip for October 2026 (PS-000001).'),
    });
    await screen.findByDisplayValue('Advance recovery');

    await userEvent.click(screen.getByRole('button', { name: /create payslip/i }));

    expect(await screen.findByText(/already has a payslip for october 2026/i)).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('stops adding at the most one page can hold', async () => {
    const lines = Array.from({ length: 24 }, (_, index) => ({ id: `standing-${index}`, kind: 'BONUS' as const, title: `Line ${index}`, amount: '10' }));
    render({ [DRAFT]: dataResponse(draft({ standingLines: lines })) });
    await screen.findByDisplayValue('Line 0');

    expect(screen.getByRole('button', { name: /^bonus$/i })).toBeDisabled();
    expect(screen.getByText(/at most 24 lines/i)).toBeInTheDocument();
  });

  describe('commission', () => {
    const earned = draft({
      salaryType: 'SALARY_COMMISSION',
      baseSalary: '30000',
      commission: {
        sales: { sold: '500000', returned: '20000', invoiceCount: 12, base: '480000', rate: '2', amount: '9600' },
        recovery: { base: '200000', rate: '4', amount: '8000' },
        total: '17600',
      },
      commissionLines: [
        { id: 'commission-sales', kind: 'COMMISSION', title: 'Sales commission, 2% of 480,000', amount: '9600' },
        { id: 'commission-recovery', kind: 'COMMISSION', title: 'Recovery commission, 4% of 200,000', amount: '8000' },
      ],
    });

    it('is already on the payslip, sales and recovery apart, with how it was worked out', async () => {
      render({ [DRAFT]: dataResponse(earned), 'POST /api/payroll/payslips': dataResponse(created, 201) });

      expect(await screen.findByLabelText('Line 1 title')).toHaveValue('Sales commission, 2% of 480,000');
      expect(screen.getByLabelText('Line 2 amount')).toHaveValue('8000');
      expect(screen.getByLabelText('Line 3 title')).toHaveValue('Advance recovery');
      // 30,000 + 9,600 + 8,000 − 2,000
      expect(net()).toHaveTextContent('45,600.00');
      const note = screen.getByRole('status');
      expect(note).toHaveTextContent(/500,000\.00 sold on 12 invoices, less .*20,000\.00 returned/i);
      expect(note).toHaveTextContent(/recovery: .*200,000\.00/i);
      expect(note).not.toHaveTextContent(/up to today/i);

      await userEvent.click(screen.getByRole('button', { name: /create payslip/i }));
      await waitFor(() => expect(postBody()).toBeDefined());
      expect(postBody().lines).toHaveLength(3);
    });

    it('can be taken off, like any other line', async () => {
      render({ [DRAFT]: dataResponse(earned) });
      await screen.findByLabelText('Line 1 title');

      await userEvent.click(screen.getByRole('button', { name: /remove line 2/i }));

      expect(net()).toHaveTextContent('37,600.00');
    });

    it('says it counts only up to today while the month is running', async () => {
      render({ [DRAFT]: dataResponse({ ...earned, monthOpen: true }) });

      expect(await screen.findByText(/this month is not over, so the commission counts up to today/i)).toBeInTheDocument();
    });

    it('says so when nothing was sold or recovered', async () => {
      render({
        [DRAFT]: dataResponse(
          draft({
            ...earned,
            standingLines: [],
            commissionLines: [],
            monthOpen: true,
            commission: {
              sales: { sold: '0', returned: '0', invoiceCount: 0, base: '0', rate: '2', amount: '0' },
              recovery: { base: '0', rate: '4', amount: '0' },
              total: '0',
            },
          }),
        ),
      });

      expect(await screen.findByText(/no commission so far/i)).toBeInTheDocument();
      expect(screen.queryByLabelText('Line 1 title')).not.toBeInTheDocument();
    });

    it('is not mentioned to someone paid a salary alone', async () => {
      render();
      await screen.findByDisplayValue('Advance recovery');

      expect(screen.queryByRole('status')).not.toBeInTheDocument();
    });
  });

  it('warns, and offers nothing to create, when the month already has a payslip', async () => {
    render({
      [DRAFT]: dataResponse(
        draft({
          existing: {
            id: 'p9',
            number: 'PS-000009',
            userId: 'u-ali',
            periodMonth: MONTH,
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
            createdAt: '2026-10-01T05:00:00.000Z',
          },
        }),
      ),
    });

    expect(await screen.findByText(/already has a payslip for october 2026 \(PS-000009\)/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /create payslip/i })).not.toBeInTheDocument();
  });
});

describe('PayslipFormDialog — editing', () => {
  const existing: Payslip = {
    ...created,
    lines: [
      { id: 'l1', kind: 'BONUS', title: 'Eid bonus', amount: '5000' },
      { id: 'l2', kind: 'DEDUCTION', title: 'Advance recovery', amount: '2000' },
    ],
    notes: 'First draft',
  };

  function renderEdit(routes: RouteMap = {}) {
    stub = stubFetch({ 'GET /api/auth/me': dataResponse(admin), ...routes });
    const onClose = vi.fn();
    const onSaved = vi.fn();
    renderWithProviders(<PayslipFormDialog open payslip={existing} currency="PKR" onClose={onClose} onSaved={onSaved} />, { user: admin });
    return { onClose, onSaved };
  }

  it('starts from the payslip itself, without asking the server for a draft', async () => {
    renderEdit();

    expect(await screen.findByText('Edit PS-000001')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Eid bonus')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Advance recovery')).toBeInTheDocument();
    expect(screen.getByLabelText(/^notes$/i)).toHaveValue('First draft');
    expect(net()).toHaveTextContent('53,000.00');
    expect(stub?.calls.some((call) => call.key.includes('/draft'))).toBe(false);
  });

  it('saves the changed lines with a PATCH', async () => {
    const { onClose } = renderEdit({ 'PATCH /api/payroll/payslips/p1': dataResponse({ ...existing, netSalary: '51000' }) });
    await screen.findByDisplayValue('Eid bonus');

    await userEvent.click(screen.getByRole('button', { name: /remove line 2/i }));
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(stub?.calls.find((call) => call.key === 'PATCH /api/payroll/payslips/p1')?.body).toEqual({
      lines: [{ kind: 'BONUS', title: 'Eid bonus', amount: '5000' }],
      notes: 'First draft',
    }));
    expect(onClose).toHaveBeenCalled();
  });

  it('shows the server’s refusal, such as a payslip that has since been paid', async () => {
    renderEdit({ 'PATCH /api/payroll/payslips/p1': errorResponse(409, 'CONFLICT', 'A paid payslip cannot be edited. Mark it unpaid first.') });
    await screen.findByDisplayValue('Eid bonus');

    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));

    expect(await screen.findByText(/a paid payslip cannot be edited/i)).toBeInTheDocument();
  });

  it('labels each adjustment, so a screen reader can tell them apart', async () => {
    renderEdit();
    await screen.findByDisplayValue('Eid bonus');

    const first = screen.getByRole('group', { name: 'Adjustment 1' });
    expect(within(first).getByLabelText('Line 1 type')).toHaveValue('BONUS');
  });
});
