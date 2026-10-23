import { afterEach, describe, expect, it } from 'vitest';
import { Route, Routes } from 'react-router-dom';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { administrator, staffUser } from '@/test/session';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, RouteMap } from '@/test/api-mock';
import { PERMISSIONS } from '@/features/auth/permissions';
import { PayslipDetailPage } from './payslip-detail-page';
import type { Payslip } from './payroll.api';

let stub: FetchStub | undefined;

afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const manager = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });
const viewer = staffUser({ id: 'u2', name: 'Accountant', permissions: [PERMISSIONS.PAYROLL_VIEW] });

const ID = '11111111-1111-4111-8111-111111111111';

const payslip = (overrides: Partial<Payslip> = {}): Payslip => ({
  id: ID,
  number: 'PS-000007',
  userId: 'u-ali',
  periodMonth: '2026-10',
  employeeName: 'Ali Raza',
  employeeRole: 'Staff',
  employeeCnic: '35202-1234567-1',
  salaryType: 'FIXED',
  baseSalary: '50000',
  additions: '6500.5',
  deductions: '2250.25',
  netSalary: '54250.25',
  status: 'UNPAID',
  notes: 'Paid with the Eid bonus',
  paidAt: null,
  paidMethod: null,
  paidReference: null,
  cancelledAt: null,
  cancelReason: null,
  createdByName: 'Owner',
  createdAt: '2026-10-20T05:00:00.000Z',
  lines: [
    { id: 'l1', kind: 'BONUS', title: 'Eid bonus', amount: '5000' },
    { id: 'l2', kind: 'COMMISSION', title: 'Sales', amount: '1500.50' },
    { id: 'l3', kind: 'DEDUCTION', title: 'Advance recovery', amount: '2000' },
    { id: 'l4', kind: 'DEDUCTION', title: 'Late arrivals', amount: '250.25' },
  ],
  ...overrides,
});

const business = dataResponse({ id: 'b1', name: 'Naimat Traders', currency: 'PKR', defaultPaymentMethod: 'Cash' });

function render(data: Payslip = payslip(), user = manager, routes: RouteMap = {}) {
  stub = stubFetch({
    'GET /api/auth/me': dataResponse(user),
    'GET /api/business': business,
    [`GET /api/payroll/payslips/${ID}`]: dataResponse(data),
    ...routes,
  });
  return renderWithProviders(
    <Routes>
      <Route path="/payroll/payslips/:id" element={<PayslipDetailPage />} />
      <Route path="/payroll" element={<div>payroll list</div>} />
    </Routes>,
    { user, route: `/payroll/payslips/${ID}` },
  );
}

const callsTo = (key: string) => stub?.calls.filter((call) => call.key === key) ?? [];

describe('PayslipDetailPage — what it shows', () => {
  it('lays it out like the printed payslip: earnings, deductions, totals and the net salary', async () => {
    render();

    expect(await screen.findByRole('heading', { name: 'PS-000007' })).toBeInTheDocument();
    const earnings = screen.getByRole('table', { name: 'Earnings' });
    expect(within(earnings).getByText('Basic salary')).toBeInTheDocument();
    expect(within(earnings).getByText(/50,000\.00/)).toBeInTheDocument();
    expect(within(earnings).getByText('Eid bonus')).toBeInTheDocument();
    // "Sales" does not say it is commission, so the kind is added.
    expect(within(earnings).getByText('Sales (commission)')).toBeInTheDocument();
    expect(within(earnings).getByText('Total earnings').closest('tr')).toHaveTextContent('56,500.50');

    const deductions = screen.getByRole('table', { name: 'Deductions' });
    expect(within(deductions).getByText('Advance recovery (deduction)')).toBeInTheDocument();
    expect(within(deductions).getByText('Late arrivals (deduction)')).toBeInTheDocument();
    expect(within(deductions).getByText('Total deductions').closest('tr')).toHaveTextContent('2,250.25');

    expect(screen.getByTestId('payslip-net')).toHaveTextContent('54,250.25');
  });

  it('names the employee, role, CNIC, month and who prepared it', async () => {
    render();

    await screen.findByRole('heading', { name: 'PS-000007' });
    expect(screen.getAllByText('Ali Raza').length).toBeGreaterThan(0);
    expect(screen.getByText('35202-1234567-1')).toBeInTheDocument();
    expect(screen.getByText('Staff')).toBeInTheDocument();
    expect(screen.getAllByText(/october 2026/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/owner ·/i)).toBeInTheDocument();
    expect(screen.getByText('Paid with the Eid bonus')).toBeInTheDocument();
  });

  it('leaves out the basic salary line for someone paid by commission alone', async () => {
    render(
      payslip({
        salaryType: 'COMMISSION',
        baseSalary: '0',
        additions: '37500',
        deductions: '0',
        netSalary: '37500',
        lines: [{ id: 'l1', kind: 'COMMISSION', title: 'October commission', amount: '37500' }],
      }),
    );

    const earnings = await screen.findByRole('table', { name: 'Earnings' });
    expect(within(earnings).queryByText('Basic salary')).not.toBeInTheDocument();
    expect(within(earnings).getByText('October commission')).toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: 'Deductions' })).getByText('None')).toBeInTheDocument();
  });

  it('shows where the signatures go: the employee, who prepared it, and whoever authorises it', async () => {
    render();

    const signatures = await screen.findByRole('region', { name: 'Signatures' });
    expect(within(signatures).getByText(/received the net salary stated above, in full/i)).toBeInTheDocument();
    expect(within(signatures).getByText('Employee signature')).toBeInTheDocument();
    expect(within(signatures).getByText('Prepared by')).toBeInTheDocument();
    expect(within(signatures).getByText('Authorised signature')).toBeInTheDocument();
    // The preparer is named above their own line.
    expect(within(signatures).getByText('Owner')).toBeInTheDocument();
    expect(within(signatures).getAllByText(/date:/i)).toHaveLength(3);
  });

  it('says it has not been paid, when it has not', async () => {
    render();

    expect(await screen.findByText('Unpaid')).toBeInTheDocument();
    expect(screen.getByText('Not yet paid.')).toBeInTheDocument();
  });

  it('says when, how and with what reference it was paid', async () => {
    render(payslip({ status: 'PAID', paidAt: '2026-10-25T07:30:00.000Z', paidMethod: 'Bank', paidReference: 'CHQ-77' }));

    expect(await screen.findByText(/paid on .* by bank \(ref\. CHQ-77\)/i)).toBeInTheDocument();
    expect(screen.getByText(/salaries expense was recorded/i)).toBeInTheDocument();
  });

  it('says it was cancelled, and that it no longer counts', async () => {
    render(payslip({ status: 'CANCELLED', cancelledAt: '2026-10-21T05:00:00.000Z', cancelReason: 'Made in error' }));

    expect(await screen.findByText(/this payslip was cancelled/i)).toBeInTheDocument();
    expect(screen.getByText(/made in error/i)).toBeInTheDocument();
    expect(screen.getByText(/does not count for october 2026/i)).toBeInTheDocument();
  });

  it('says so when the payslip cannot be found', async () => {
    stub = stubFetch({
      'GET /api/auth/me': dataResponse(manager),
      'GET /api/business': business,
      [`GET /api/payroll/payslips/${ID}`]: errorResponse(404, 'NOT_FOUND', 'That payslip was not found.'),
    });
    renderWithProviders(
      <Routes>
        <Route path="/payroll/payslips/:id" element={<PayslipDetailPage />} />
      </Routes>,
      { user: manager, route: `/payroll/payslips/${ID}` },
    );

    expect(await screen.findByText('Payslip not found')).toBeInTheDocument();
    expect(screen.getByText(/that payslip was not found/i)).toBeInTheDocument();
  });
});

describe('PayslipDetailPage — what can be done', () => {
  it('offers a manager everything for an unpaid payslip', async () => {
    render();

    await screen.findByRole('heading', { name: 'PS-000007' });
    for (const name of [/^print$/i, /download pdf/i, /^edit$/i, /mark paid/i, /cancel payslip/i]) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: /mark unpaid/i })).not.toBeInTheDocument();
  });

  it('offers only "mark unpaid" for one that has been paid', async () => {
    render(payslip({ status: 'PAID', paidAt: '2026-10-25T07:30:00.000Z', paidMethod: 'Cash' }));

    await screen.findByRole('heading', { name: 'PS-000007' });
    expect(screen.getByRole('button', { name: /mark unpaid/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^edit$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /mark paid/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /cancel payslip/i })).not.toBeInTheDocument();
  });

  it('offers a cancelled payslip only print and download', async () => {
    render(payslip({ status: 'CANCELLED' }));

    await screen.findByRole('heading', { name: 'PS-000007' });
    expect(screen.getByRole('button', { name: /^print$/i })).toBeInTheDocument();
    for (const name of [/^edit$/i, /mark paid/i, /mark unpaid/i, /cancel payslip/i]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('lets a viewer print and download, and change nothing', async () => {
    render(payslip(), viewer);

    await screen.findByRole('heading', { name: 'PS-000007' });
    expect(screen.getByRole('button', { name: /^print$/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /download pdf/i })).toBeInTheDocument();
    for (const name of [/^edit$/i, /mark paid/i, /cancel payslip/i, /mark unpaid/i]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('opens the print preview, fetching the payslip as a PDF', async () => {
    render(payslip(), manager, {
      [`GET /api/payroll/payslips/${ID}/pdf`]: dataResponse({ filename: 'payslip.pdf', contentType: 'application/pdf', data: btoa('%PDF-1.4 test') }),
    });
    await screen.findByRole('heading', { name: 'PS-000007' });

    await userEvent.click(screen.getByRole('button', { name: /^print$/i }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Print PS-000007')).toBeInTheDocument();
    await waitFor(() => expect(callsTo(`GET /api/payroll/payslips/${ID}/pdf`)).toHaveLength(1));
    expect(callsTo(`GET /api/payroll/payslips/${ID}/pdf`)[0]?.url).toContain('encoding=base64');
  });

  it('records it paid through the pay dialog', async () => {
    render(payslip(), manager, { [`POST /api/payroll/payslips/${ID}/pay`]: dataResponse(payslip({ status: 'PAID' })) });
    await screen.findByRole('heading', { name: 'PS-000007' });

    await userEvent.click(screen.getByRole('button', { name: /mark paid/i }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Pay Ali Raza')).toBeInTheDocument();
    expect(within(dialog).getAllByText(/54,250\.25/).length).toBeGreaterThan(0);
    await userEvent.click(within(dialog).getByRole('button', { name: /mark as paid/i }));

    await waitFor(() => expect(callsTo(`POST /api/payroll/payslips/${ID}/pay`)).toHaveLength(1));
  });

  it('asks before marking a paid payslip unpaid, and explains the expense is removed', async () => {
    render(payslip({ status: 'PAID', paidAt: '2026-10-25T07:30:00.000Z', paidMethod: 'Cash' }), manager, {
      [`POST /api/payroll/payslips/${ID}/unpay`]: dataResponse(payslip()),
    });
    await screen.findByRole('heading', { name: 'PS-000007' });

    await userEvent.click(screen.getByRole('button', { name: /mark unpaid/i }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/salaries expense it recorded is removed/i)).toBeInTheDocument();
    expect(callsTo(`POST /api/payroll/payslips/${ID}/unpay`)).toHaveLength(0);

    await userEvent.click(within(dialog).getByRole('button', { name: /^mark unpaid$/i }));

    await waitFor(() => expect(callsTo(`POST /api/payroll/payslips/${ID}/unpay`)).toHaveLength(1));
  });

  it('keeps it paid when the confirmation is declined', async () => {
    render(payslip({ status: 'PAID', paidAt: '2026-10-25T07:30:00.000Z', paidMethod: 'Cash' }));
    await screen.findByRole('heading', { name: 'PS-000007' });

    await userEvent.click(screen.getByRole('button', { name: /mark unpaid/i }));
    await userEvent.click(await screen.findByRole('button', { name: /keep it paid/i }));

    expect(callsTo(`POST /api/payroll/payslips/${ID}/unpay`)).toHaveLength(0);
  });

  it('cancels with an optional reason', async () => {
    render(payslip(), manager, { [`POST /api/payroll/payslips/${ID}/cancel`]: dataResponse(payslip({ status: 'CANCELLED' })) });
    await screen.findByRole('heading', { name: 'PS-000007' });

    await userEvent.click(screen.getByRole('button', { name: /cancel payslip/i }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/reason/i), 'Wrong month');
    await userEvent.click(within(dialog).getByRole('button', { name: /^cancel payslip$/i }));

    await waitFor(() => expect(callsTo(`POST /api/payroll/payslips/${ID}/cancel`)[0]?.body).toEqual({ reason: 'Wrong month' }));
  });

  it('shows the server’s reason when an action is refused', async () => {
    render(payslip({ status: 'PAID', paidAt: '2026-10-25T07:30:00.000Z', paidMethod: 'Cash' }), manager, {
      [`POST /api/payroll/payslips/${ID}/unpay`]: errorResponse(409, 'CONFLICT', 'Only a paid payslip can be marked unpaid.'),
    });
    await screen.findByRole('heading', { name: 'PS-000007' });

    await userEvent.click(screen.getByRole('button', { name: /mark unpaid/i }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /^mark unpaid$/i }));

    expect(await screen.findByText(/only a paid payslip can be marked unpaid/i)).toBeInTheDocument();
  });

  it('opens the editor from an unpaid payslip, starting from its own lines', async () => {
    render();
    await screen.findByRole('heading', { name: 'PS-000007' });

    await userEvent.click(screen.getByRole('button', { name: /^edit$/i }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Edit PS-000007')).toBeInTheDocument();
    expect(within(dialog).getByDisplayValue('Eid bonus')).toBeInTheDocument();
  });
});
