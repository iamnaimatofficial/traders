import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Ban, Download, Printer } from 'lucide-react';
import { PageHeading } from '@/components/app-shell';
import { Badge, Card, CardBody, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { DownloadButton } from '@/components/ui/download-button';
import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { Dialog } from '@/components/ui/dialog';
import { Field, FormAlert, Textarea } from '@/components/ui/field';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { formatDate, formatDateTime, formatMoney, formatQuantity } from '@/lib/format';
import { useSession } from '@/features/auth/session';
import { PERMISSIONS } from '@/features/auth/permissions';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { cancelInvoice, fetchInvoice,  invoiceQueryKey, updateInvoiceNotes } from './invoices.api';
import type { InvoiceItem } from './invoices.api';
import { InvoicePrintDialog } from './invoice-print-dialog';

/**
 * One invoice, as it was recorded.
 *
 * Item names and prices are the values snapshotted at sale time, not the
 * product's current catalogue entry, so this page always shows what was
 * actually sold.
 */
export function InvoiceDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { can } = useSession();
  const canCancel = can(PERMISSIONS.INVOICES_CANCEL);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);

  const invoice = useQuery({
    queryKey: invoiceQueryKey(id),
    queryFn: ({ signal }) => fetchInvoice(id, signal),
    enabled: id !== '',
  });

  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    staleTime: 5 * 60_000,
  });
  const currency = business.data?.currency ?? 'PKR';

  if (invoice.isPending) return <LoadingState label="Loading invoice…" />;
  if (invoice.isError) {
    return <ErrorState message={invoice.error.message} onRetry={() => void invoice.refetch()} />;
  }

  const data = invoice.data;
  const cancelled = data.status === 'CANCELLED';

  return (
    <>
      <PageHeading
        title={data.invoiceNumber}
        description={`${data.customerName} · ${formatDate(data.date)}`}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => navigate('/sales-invoices')}>
              <ArrowLeft aria-hidden className="h-4 w-4" />
              All invoices
            </Button>
            {/* Print opens the in-app preview of the server-rendered PDF, which
                prints the document itself. Download fetches the bytes in the
                page and saves them from a blob, so a download-manager extension
                has no remote URL to intercept and the session cookie still
                travels with the request. */}
            <Button size="sm" onClick={() => setPrintOpen(true)}>
              <Printer aria-hidden className="h-4 w-4" />
              Print
            </Button>
            <DownloadButton
              path={`/invoices/${data.id}/pdf`}
              // No download=true: that makes the server send an attachment, which is
              // exactly what a download manager hooks. Fetched inline and saved
              // under the name below.
              filename={`invoice-${data.invoiceNumber}.pdf`}
            >
              <Download aria-hidden className="h-4 w-4" />
              Download PDF
            </DownloadButton>
            {canCancel && !cancelled && (
              <Button size="sm" variant="destructive" onClick={() => setCancelOpen(true)}>
                <Ban aria-hidden className="h-4 w-4" />
                Cancel invoice
              </Button>
            )}
          </div>
        }
      />

      {cancelled && (
        <div className="mb-6">
          <FormAlert>
            This invoice was cancelled. Its stock and ledger effects have been reversed by opposing records; nothing was
            deleted.
          </FormAlert>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start">
        <Card>
          <CardHeader
            title="Items"
            description="Names and prices as recorded at the time of sale."
            actions={<Badge tone={cancelled ? 'danger' : 'success'}>{cancelled ? 'Cancelled' : 'Posted'}</Badge>}
          />
          <DataTable
            columns={itemColumns(currency)}
            rows={data.items}
            rowKey={(item) => item.id}
            scrollLabel="Invoice items, scrollable"
            empty={{
              title: 'No items',
              description: 'This invoice has no line items.',
            }}
          />
        </Card>

        <div className="grid gap-6">
          <Card>
            <CardHeader title="Totals" />
            <CardBody>
              <dl className="grid gap-2 text-sm">
                <Row label="Subtotal" value={formatMoney(data.subtotal, currency)} />
                <Row label="Product discounts" value={formatMoney(data.itemDiscount, currency)} />
                <Row label="Invoice discount" value={formatMoney(data.discount, currency)} />
                <div className="flex justify-between gap-4 border-t border-border pt-2 text-base font-semibold">
                  <dt>Total</dt>
                  <dd className="tabular">{formatMoney(data.total, currency)}</dd>
                </div>
                <Row label="Paid" value={formatMoney(data.paidAmount, currency)} />
                <div className="flex justify-between gap-4 border-t border-border pt-2 font-semibold">
                  <dt>On credit</dt>
                  <dd className="tabular">{formatMoney(data.creditAmount, currency)}</dd>
                </div>
              </dl>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Details" />
            <CardBody>
              <dl className="grid gap-2 text-sm">
                <Row
                  label="Customer"
                  value={
                    <Link to="/customers" className="underline-offset-2 hover:underline">
                      {data.customerName}
                    </Link>
                  }
                />
                <Row label="Customer type" value={data.customerTypeName} />
                {data.customerPhone && <Row label="Phone" value={data.customerPhone} />}
                <Row label="Recorded by" value={data.createdByName} />
                {/* Only when the sale was booked on a round. An unbooked sale
                    drops the row rather than showing it empty. */}
                {data.orderBookerName && <Row label="Order Booker" value={data.orderBookerName} />}
                <Row label="Recorded at" value={formatDateTime(data.createdAt)} />
              </dl>
            </CardBody>
          </Card>

          <NotesCard invoiceId={data.id} notes={data.notes} editable={!cancelled} />
        </div>
      </div>

      <InvoicePrintDialog
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        invoiceId={data.id}
        invoiceNumber={data.invoiceNumber}
      />

      <CancelInvoiceDialog
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        invoiceId={data.id}
        invoiceNumber={data.invoiceNumber}
      />
    </>
  );
}

/**
 * Line-item columns.
 *
 * The unit stays inside its own <span> beside the quantity rather than being
 * folded into the same text node: it is a separate fact from the number, and it
 * is asserted as its own element.
 */
function itemColumns(currency: string): Column<InvoiceItem>[] {
  return [
    {
      key: 'product',
      header: 'Product',
      render: (item) => (
        <>
          <span className="block font-medium">{item.productName}</span>
          <span className="block font-mono text-caption text-ink-muted">{item.sku}</span>
        </>
      ),
    },
    {
      key: 'quantity',
      header: 'Quantity',
      align: 'right',
      render: (item) => (
        <>
          {formatQuantity(item.quantity)} <span className="text-caption text-ink-muted">{item.unit}</span>
        </>
      ),
    },
    {
      key: 'price',
      header: 'Unit price',
      align: 'right',
      render: (item) => formatMoney(item.unitPrice, currency),
    },
    {
      key: 'subtotal',
      header: 'Subtotal',
      align: 'right',
      priority: 2,
      render: (item) => formatMoney(item.lineSubtotal, currency),
    },
    {
      key: 'discount',
      header: 'Discount',
      align: 'right',
      priority: 2,
      render: (item) =>
        Number(item.discount) > 0 ? (
          <>
            {formatMoney(item.discount, currency)}
            {item.discountType === 'PERCENT' && (
              <span className="block text-caption text-ink-muted">{formatQuantity(item.discountValue)}%</span>
            )}
          </>
        ) : (
          <span className="text-ink-muted">—</span>
        ),
    },
    {
      key: 'total',
      header: 'Total',
      align: 'right',
      className: 'font-medium',
      render: (item) => formatMoney(item.lineTotal, currency),
    },
  ];
}
function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular text-right">{value}</dd>
    </div>
  );
}

/** Notes are the only editable field: everything else would move money or stock. */
function NotesCard({ invoiceId, notes, editable }: { invoiceId: string; notes: string | null; editable: boolean }) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState(notes ?? '');
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () => updateInvoiceNotes(invoiceId, value.trim() === '' ? null : value.trim()),
    onSuccess: (updated) => {
      queryClient.setQueryData(invoiceQueryKey(invoiceId), updated);
      setValue(updated.notes ?? '');
    },
    onError: (mutationError: Error) => setError(mutationError.message),
  });

  return (
    <Card>
      <CardHeader
        title="Notes"
        description={
          editable
            ? 'Items, prices and payment cannot be edited — cancel and re-issue instead.'
            : 'A cancelled invoice cannot be edited.'
        }
      />
      <CardBody className="grid gap-3">
        <Field label="Notes">
          {(controlProps) => (
            <Textarea
              {...controlProps}
              rows={3}
              value={value}
              disabled={!editable}
              onChange={(event) => {
                setValue(event.target.value);
                setError(null);
              }}
            />
          )}
        </Field>

        {error && <FormAlert>{error}</FormAlert>}

        {editable && (
          <Button
            size="sm"
            className="justify-self-end"
            loading={mutation.isPending}
            disabled={value === (notes ?? '')}
            onClick={() => mutation.mutate()}
          >
            Save notes
          </Button>
        )}
      </CardBody>
    </Card>
  );
}

function CancelInvoiceDialog({
  open,
  onClose,
  invoiceId,
  invoiceNumber,
}: {
  open: boolean;
  onClose: () => void;
  invoiceId: string;
  invoiceNumber: string;
}) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () => cancelInvoice(invoiceId, reason.trim() === '' ? null : reason.trim()),
    onSuccess: async (updated) => {
      queryClient.setQueryData(invoiceQueryKey(invoiceId), updated);
      // Cancelling returns stock and reverses the ledger, so both are refetched.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['invoices'] }),
        queryClient.invalidateQueries({ queryKey: ['stock'] }),
        queryClient.invalidateQueries({ queryKey: ['products'] }),
      ]);
      onClose();
    },
    onError: (mutationError: Error) => setError(mutationError.message),
  });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Cancel ${invoiceNumber}?`}
      description="Stock returns to the shelf and the customer's balance is reversed. The invoice itself is kept, along with everything it recorded."
    >
      <div className="grid gap-4 p-5">
        <Field label="Reason" description="Recorded against the reversal so the history explains itself.">
          {(controlProps) => (
            <Textarea
              {...controlProps}
              rows={3}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Customer changed their mind"
            />
          )}
        </Field>

        {error && <FormAlert>{error}</FormAlert>}
      </div>

      <div className="flex justify-end gap-3 border-t border-border bg-card px-5 py-4">
        <Button variant="secondary" onClick={onClose} disabled={mutation.isPending}>
          Keep invoice
        </Button>
        <Button variant="destructive" loading={mutation.isPending} onClick={() => mutation.mutate()}>
          {mutation.isPending ? 'Cancelling…' : 'Cancel invoice'}
        </Button>
      </div>
    </Dialog>
  );
}
