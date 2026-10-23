import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Ban, Download, HandCoins, Pencil, Printer, Undo2 } from 'lucide-react';
import { PageHeading } from '@/components/app-shell';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Card, CardBody } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { DownloadButton } from '@/components/ui/download-button';
import { Field, FormAlert, Input } from '@/components/ui/field';
import { PdfPreviewDialog } from '@/components/ui/pdf-preview-dialog';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { formatDate, formatDateTime, formatMoney } from '@/lib/format';
import { PERMISSIONS } from '@/features/auth/permissions';
import { useSession } from '@/features/auth/session';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { PayDialog } from './pay-dialog';
import { PayslipFormDialog } from './payslip-form-dialog';
import { PayslipStatusBadge } from './payslip-status-badge';
import {
  LINE_KIND_LABELS,
  cancelPayslip,
  fetchPayslip,
  fetchPayslipPdf,
  monthLabel,
  payslipPdfQueryKey,
  payslipQueryKey,
  unpayPayslip,
} from './payroll.api';
import type { Payslip, PayslipLine } from './payroll.api';

/**
 * One payslip, laid out the way it prints: earnings on the left, deductions on the
 * right, the net salary, whether it has been paid, and the signature block at the foot.
 *
 * What is on screen is what is stored. The totals were worked out by the server when
 * the payslip was made, and the PDF is rendered from the same record, so the screen,
 * the printout and the expense recorded when it was paid cannot disagree.
 */
export function PayslipDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { can } = useSession();
  const canManage = can(PERMISSIONS.PAYROLL_MANAGE);

  const [printOpen, setPrintOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [unpayOpen, setUnpayOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);

  const payslip = useQuery({
    queryKey: payslipQueryKey(id),
    queryFn: ({ signal }) => fetchPayslip(id, signal),
    enabled: id !== '',
  });
  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    staleTime: 5 * 60_000,
  });
  const currency = business.data?.currency ?? 'PKR';

  if (payslip.isPending) return <LoadingState label="Loading payslip…" />;
  if (payslip.isError) return <ErrorState title="Payslip not found" message={payslip.error.message} onRetry={() => void payslip.refetch()} />;

  const data = payslip.data;
  const earnings = [
    ...(Number(data.baseSalary) > 0 ? [{ id: 'base', title: 'Basic salary', amount: data.baseSalary }] : []),
    ...data.lines.filter((line) => line.kind !== 'DEDUCTION').map(describe),
  ];
  const deductions = data.lines.filter((line) => line.kind === 'DEDUCTION').map(describe);
  const rows = Math.max(earnings.length, deductions.length, 1);
  const unpaid = data.status === 'UNPAID';

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['payroll'] });
    await queryClient.invalidateQueries({ queryKey: ['expenses'] });
  };

  return (
    <>
      <PageHeading
        title={data.number}
        description={`${data.employeeName} · ${monthLabel(data.periodMonth)}`}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => navigate('/payroll')}>
              <ArrowLeft aria-hidden className="h-4 w-4" />
              Payroll
            </Button>
            <Button size="sm" onClick={() => setPrintOpen(true)}>
              <Printer aria-hidden className="h-4 w-4" />
              Print
            </Button>
            <DownloadButton path={`/payroll/payslips/${data.id}/pdf`} filename={`payslip-${data.number}.pdf`}>
              <Download aria-hidden className="h-4 w-4" />
              Download PDF
            </DownloadButton>
            {canManage && unpaid && (
              <>
                <Button size="sm" variant="secondary" onClick={() => setEditOpen(true)}>
                  <Pencil aria-hidden className="h-4 w-4" />
                  Edit
                </Button>
                <Button size="sm" onClick={() => setPayOpen(true)}>
                  <HandCoins aria-hidden className="h-4 w-4" />
                  Mark paid
                </Button>
                <Button size="sm" variant="destructive" onClick={() => setCancelOpen(true)}>
                  <Ban aria-hidden className="h-4 w-4" />
                  Cancel payslip
                </Button>
              </>
            )}
            {canManage && data.status === 'PAID' && (
              <Button size="sm" variant="secondary" onClick={() => setUnpayOpen(true)}>
                <Undo2 aria-hidden className="h-4 w-4" />
                Mark unpaid
              </Button>
            )}
          </div>
        }
      />

      {data.status === 'CANCELLED' && (
        <div className="mb-6">
          <Callout tone="danger" size="md" role="status">
            This payslip was cancelled{data.cancelledAt ? ` on ${formatDate(data.cancelledAt)}` : ''}
            {data.cancelReason ? ` — ${data.cancelReason}` : ''}. It is not payable and does not count for {monthLabel(data.periodMonth)}.
          </Callout>
        </div>
      )}

      <Card className="max-w-4xl">
        <CardBody className="grid gap-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
              <dt className="text-muted-foreground">Employee</dt>
              <dd className="font-semibold">{data.employeeName}</dd>
              {data.employeeRole && (
                <>
                  <dt className="text-muted-foreground">Role</dt>
                  <dd>{data.employeeRole}</dd>
                </>
              )}
              {data.employeeCnic && (
                <>
                  <dt className="text-muted-foreground">CNIC</dt>
                  <dd className="tabular-nums">{data.employeeCnic}</dd>
                </>
              )}
              <dt className="text-muted-foreground">Pay period</dt>
              <dd>{monthLabel(data.periodMonth)}</dd>
              <dt className="text-muted-foreground">Prepared by</dt>
              <dd>
                {data.createdByName} · {formatDate(data.createdAt)}
              </dd>
            </dl>
            <PayslipStatusBadge status={data.status} />
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <LineTable title="Earnings" lines={earnings} rows={rows} total={String(Number(data.baseSalary) + Number(data.additions))} totalLabel="Total earnings" currency={currency} />
            <LineTable title="Deductions" lines={deductions} rows={rows} total={data.deductions} totalLabel="Total deductions" currency={currency} />
          </div>

          <div className="flex flex-wrap items-baseline justify-between gap-3 rounded-lg border-2 border-foreground/80 px-5 py-4">
            <span className="text-sm font-bold uppercase tracking-wide">Net salary payable</span>
            <span className="text-2xl font-bold tabular-nums" data-testid="payslip-net">
              {formatMoney(data.netSalary, currency)}
            </span>
          </div>

          <PaymentStatus payslip={data} />

          {data.notes && (
            <div>
              <h3 className="text-sm font-semibold">Notes</h3>
              <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">{data.notes}</p>
            </div>
          )}

          {/* Where the signatures go, as they do on the printed copy. */}
          <section aria-label="Signatures" className="grid gap-6 pt-6">
            <p className="text-sm">I acknowledge that I have received the net salary stated above, in full.</p>
            <div className="grid gap-8 sm:grid-cols-3">
              <SignatureLine label="Employee signature" />
              <SignatureLine label="Prepared by" above={data.createdByName} />
              <SignatureLine label="Authorised signature" />
            </div>
          </section>
        </CardBody>
      </Card>

      <PdfPreviewDialog
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        title={`Print ${data.number}`}
        noun="payslip"
        queryKey={payslipPdfQueryKey(data.id)}
        load={(signal) => fetchPayslipPdf(data.id, signal)}
        fallbackFilename={`payslip-${data.number}.pdf`}
      />

      {editOpen && <PayslipFormDialog open payslip={data} currency={currency} onClose={() => setEditOpen(false)} />}
      {payOpen && <PayDialog open payslip={data} currency={currency} onClose={() => setPayOpen(false)} />}
      {unpayOpen && <UnpayDialog payslip={data} onClose={() => setUnpayOpen(false)} onDone={refresh} />}
      {cancelOpen && <CancelDialog payslip={data} onClose={() => setCancelOpen(false)} onDone={refresh} />}
    </>
  );
}

function describe(line: PayslipLine & { id: string }): { id: string; title: string; amount: string } {
  // "Eid bonus" already says Bonus; "Sales" under Commission needs it said.
  const label = LINE_KIND_LABELS[line.kind];
  return {
    id: line.id,
    title: line.title.toLowerCase().includes(label.toLowerCase()) ? line.title : `${line.title} (${label.toLowerCase()})`,
    amount: line.amount,
  };
}

function LineTable({
  title,
  lines,
  rows,
  total,
  totalLabel,
  currency,
}: {
  title: string;
  lines: { id: string; title: string; amount: string }[];
  rows: number;
  total: string;
  totalLabel: string;
  currency: string;
}) {
  // Padded to the taller side, so the two totals sit on the same line.
  const padding = Math.max(rows - lines.length, 0);
  return (
    <table className="w-full border border-border text-sm" aria-label={title}>
      <thead>
        <tr className="border-b border-border bg-surface-sunken text-left">
          <th scope="col" className="px-3 py-2 text-xs font-bold uppercase tracking-wide">
            {title}
          </th>
          <th scope="col" className="px-3 py-2 text-right text-xs font-bold uppercase tracking-wide">
            Amount
          </th>
        </tr>
      </thead>
      <tbody>
        {lines.map((line) => (
          <tr key={line.id} className="border-b border-border">
            <td className="px-3 py-2">{line.title}</td>
            <td className="px-3 py-2 text-right tabular-nums">{formatMoney(line.amount, currency)}</td>
          </tr>
        ))}
        {lines.length === 0 && (
          <tr className="border-b border-border">
            <td className="px-3 py-2 text-muted-foreground">None</td>
            <td />
          </tr>
        )}
        {Array.from({ length: lines.length === 0 ? Math.max(padding - 1, 0) : padding }, (_, index) => (
          <tr key={`pad-${index}`} className="border-b border-border" aria-hidden>
            <td className="px-3 py-2">&nbsp;</td>
            <td />
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr className="font-semibold">
          <td className="px-3 py-2">{totalLabel}</td>
          <td className="px-3 py-2 text-right tabular-nums">{formatMoney(total, currency)}</td>
        </tr>
      </tfoot>
    </table>
  );
}

function PaymentStatus({ payslip }: { payslip: Payslip }) {
  if (payslip.status === 'PAID') {
    return (
      <Callout tone="success" size="md" role="status">
        Paid{payslip.paidAt ? ` on ${formatDateTime(payslip.paidAt)}` : ''}
        {payslip.paidMethod ? ` by ${payslip.paidMethod}` : ''}
        {payslip.paidReference ? ` (ref. ${payslip.paidReference})` : ''}. A Salaries expense was recorded for the same amount.
      </Callout>
    );
  }
  if (payslip.status === 'UNPAID') {
    return (
      <Callout tone="warning" size="md" role="status">
        Not yet paid.
      </Callout>
    );
  }
  return null;
}

function SignatureLine({ label, above }: { label: string; above?: string }) {
  return (
    <div className="text-center">
      <p className="h-5 text-sm">{above ?? ''}</p>
      <div className="border-t border-foreground/70 pt-1 text-xs text-muted-foreground">{label}</div>
      <p className="mt-3 text-left text-xs text-muted-foreground">Date: ____________</p>
    </div>
  );
}

function UnpayDialog({ payslip, onClose, onDone }: { payslip: Payslip; onClose: () => void; onDone: () => Promise<void> }) {
  const mutation = useMutation({
    mutationFn: () => unpayPayslip(payslip.id),
    onSuccess: async () => {
      await onDone();
      onClose();
    },
  });
  return (
    <Dialog
      open
      onClose={onClose}
      size="sm"
      title={`Mark ${payslip.number} unpaid?`}
      description="The payslip goes back to unpaid and the Salaries expense it recorded is removed, so the cash book no longer shows the money leaving."
    >
      <div className="grid gap-4 p-5">
        <p className="text-sm text-muted-foreground">Use this if it was marked paid by mistake. You can pay it again afterwards.</p>
        {mutation.isError && <FormAlert>{mutation.error.message}</FormAlert>}
      </div>
      <div className="flex justify-end gap-3 border-t border-border bg-card px-5 py-4">
        <Button variant="secondary" onClick={onClose} disabled={mutation.isPending}>
          Keep it paid
        </Button>
        <Button loading={mutation.isPending} onClick={() => mutation.mutate()}>
          {mutation.isPending ? 'Updating…' : 'Mark unpaid'}
        </Button>
      </div>
    </Dialog>
  );
}

function CancelDialog({ payslip, onClose, onDone }: { payslip: Payslip; onClose: () => void; onDone: () => Promise<void> }) {
  const [reason, setReason] = useState('');
  const mutation = useMutation({
    mutationFn: () => cancelPayslip(payslip.id, reason.trim() || undefined),
    onSuccess: async () => {
      await onDone();
      onClose();
    },
  });
  return (
    <Dialog
      open
      onClose={onClose}
      size="sm"
      title={`Cancel ${payslip.number}?`}
      description="The payslip is withdrawn and no longer counts for its month, so a new one can be made for this employee."
    >
      <div className="grid gap-4 p-5">
        <Field label="Reason" description="Optional. Kept with the payslip.">
          {(controlProps) => <Input {...controlProps} value={reason} onChange={(event) => setReason(event.target.value)} />}
        </Field>
        {mutation.isError && <FormAlert>{mutation.error.message}</FormAlert>}
      </div>
      <div className="flex justify-end gap-3 border-t border-border bg-card px-5 py-4">
        <Button variant="secondary" onClick={onClose} disabled={mutation.isPending}>
          Keep payslip
        </Button>
        <Button variant="destructive" loading={mutation.isPending} onClick={() => mutation.mutate()}>
          {mutation.isPending ? 'Cancelling…' : 'Cancel payslip'}
        </Button>
      </div>
    </Dialog>
  );
}
