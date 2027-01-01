import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Ban, Check, Download, FileText, MessageCircle, Printer, Trash2, Undo2 } from 'lucide-react';
import { PageHeading } from '@/components/app-shell';
import { Badge, Card, CardBody, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { DownloadButton } from '@/components/ui/download-button';
import { WhatsAppShareButton } from '@/components/ui/whatsapp-share-button';
import { SendOnWhatsAppDialog } from '@/features/whatsapp/send-on-whatsapp-dialog';
import { useWhatsAppAvailable } from '@/features/whatsapp/use-whatsapp-available';
import { sendInvoiceOnWhatsApp } from '@/features/whatsapp/whatsapp.api';
import { DataTable } from '@/components/ui/data-table';
import { ProductImage } from '@/components/ui/product-image';
import type { Column } from '@/components/ui/data-table';
import { Dialog } from '@/components/ui/dialog';
import { Field, FormAlert, Textarea } from '@/components/ui/field';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { formatDate, formatDateTime, formatMoney, formatQuantity } from '@/lib/format';
import { useSession } from '@/features/auth/session';
import { PERMISSIONS } from '@/features/auth/permissions';
import { bankAccountActivityQueryKey } from '@/features/bank-accounts/bank-accounts.api';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import {
  cancelInvoice,
  discardDraft,
  fetchInvoice,
  invoiceQueryKey,
  postDraft,
  updateInvoiceNotes,
} from './invoices.api';
import { INVOICE_STATUS } from './invoice-status';
import { ReturnNoteDialog } from '@/features/returns/return-note-dialog';
import { reasonLabel } from '@/features/returns/returns.api';
import { customerQueriesExceptPicker } from './customer-options';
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
  // Posting a draft takes stock off the shelf and writes the ledger, which is
  // exactly what INVOICES_CREATE grants — so the draft actions follow it, not
  // the cancel permission.
  const canCreate = can(PERMISSIONS.INVOICES_CREATE);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [postOpen, setPostOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [whatsappOpen, setWhatsappOpen] = useState(false);
  const [openReturn, setOpenReturn] = useState<string | null>(null);
  const whatsappAvailable = useWhatsAppAvailable();

  // A sale saved with "open the slip after each sale" arrives asking for its slip. The request
  // is taken off the history entry once read, so a reload does not open it again.
  const location = useLocation();
  const arrivedToPrint = (location.state as { printSlip?: boolean } | null)?.printSlip === true;
  const [printing, setPrinting] = useState<'a4' | 'slip' | null>(arrivedToPrint ? 'slip' : null);
  useEffect(() => {
    if (arrivedToPrint) navigate(location.pathname, { replace: true, state: null });
  }, [arrivedToPrint, location.pathname, navigate]);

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
  // With a thermal printer set, the slip is the everyday print and the A4 the other choice.
  const slipPrinter = (business.data?.slipPaper ?? 'OFF') !== 'OFF';

  if (invoice.isPending) return <LoadingState label="Loading invoice…" />;
  if (invoice.isError) {
    return <ErrorState message={invoice.error.message} onRetry={() => void invoice.refetch()} />;
  }

  const data = invoice.data;
  const cancelled = data.status === 'CANCELLED';
  const isDraft = data.status === 'DRAFT';
  const returns = data.returns ?? [];
  const returned = returns.reduce((sum, entry) => sum + Math.round(Number(entry.amount) * 100), 0) / 100;
  const allBack = returns.length > 0 && data.items.every((item) => Number(item.returnedQuantity ?? 0) >= Number(item.baseQuantity));
  const badge =
    returns.length === 0
      ? INVOICE_STATUS[data.status]
      : allBack
        ? ({ label: 'Returned', tone: 'danger' } as const)
        : ({ label: 'Part returned', tone: 'warning' } as const);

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
            {slipPrinter ? (
              <>
                <Button size="sm" onClick={() => setPrinting('slip')}>
                  <Printer aria-hidden className="h-4 w-4" />
                  Print slip
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setPrinting('a4')}>
                  <Printer aria-hidden className="h-4 w-4" />
                  Print A4
                </Button>
              </>
            ) : (
              <Button size="sm" onClick={() => setPrinting('a4')}>
                <Printer aria-hidden className="h-4 w-4" />
                Print
              </Button>
            )}
            <DownloadButton
              path={`/invoices/${data.id}/pdf`}
              // No download=true: the bytes come back as base64 in a JSON
              // envelope, which a download manager has no file type to match.
              filename={`invoice-${data.invoiceNumber}.pdf`}
            >
              <Download aria-hidden className="h-4 w-4" />
              Download PDF
            </DownloadButton>
            <WhatsAppShareButton
              path={`/invoices/${data.id}/pdf`}
              filename={`invoice-${data.invoiceNumber}.pdf`}
              title={`Invoice ${data.invoiceNumber}`}
              text={`Invoice ${data.invoiceNumber} — ${data.customerName}`}
            />
            {/* Sharing hands the PDF to this device's own share sheet; this queues it
                to be sent from the shop's linked number. Both stay: they do different
                jobs. Only a posted sale goes to a customer. */}
            {whatsappAvailable && !isDraft && !cancelled && (
              <Button size="sm" variant="secondary" onClick={() => setWhatsappOpen(true)}>
                <MessageCircle aria-hidden className="h-4 w-4" />
                Send on WhatsApp
              </Button>
            )}
            {/* A draft is the only state with its own actions, and they replace
                cancelling rather than sit beside it: nothing has been committed,
                so there is nothing to reverse. */}
            {isDraft && canCreate && (
              <>
                <Button size="sm" onClick={() => setPostOpen(true)}>
                  <Check aria-hidden className="h-4 w-4" />
                  Post sale
                </Button>
                <Button size="sm" variant="destructive" onClick={() => setDiscardOpen(true)}>
                  <Trash2 aria-hidden className="h-4 w-4" />
                  Discard
                </Button>
              </>
            )}
            {can(PERMISSIONS.RETURNS_CREATE) && !cancelled && !isDraft && (
              <Button size="sm" variant="secondary" disabled={allBack} onClick={() => navigate(`/sales-returns/new?bill=${data.id}`)}>
                <Undo2 aria-hidden className="h-4 w-4" />
                Return items
              </Button>
            )}
            {canCancel && !cancelled && !isDraft && (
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

      {/* Stated plainly, because the page otherwise looks exactly like a real
          invoice: the number reads like one and the totals are all filled in.
          The one thing that distinguishes it is that none of it has happened. */}
      {isDraft && (
        <div className="mb-6">
          <FormAlert>
            This is a draft. No stock has left the shelf and nothing has been added to {data.customerName}’s account.
            It will be given a real invoice number when you post it.
          </FormAlert>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start">
        <div className="grid min-w-0 grid-cols-1 gap-6">
          <Card>
            <CardHeader
              title="Items"
              description="Names and prices as recorded at the time of sale."
              actions={<Badge tone={badge.tone}>{badge.label}</Badge>}
            />
            <DataTable
              columns={itemColumns(currency, returns.length > 0)}
              rows={data.items}
              rowKey={(item) => item.id}
              scrollLabel="Invoice items, scrollable"
              empty={{
                title: 'No items',
                description: 'This invoice has no line items.',
              }}
            />
          </Card>

          {returns.length > 0 && (
            <Card>
              <CardHeader title="Returns on this bill" />
              <ul className="divide-y divide-line-subtle">
                {returns.map((entry) => (
                  <li key={entry.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5">
                    <div className="min-w-40 flex-1">
                      <p className="font-semibold tabular text-ink">{entry.returnNumber}</p>
                      <p className="text-caption text-ink-muted">
                        {formatDate(entry.date)}. {entry.reasons.map(reasonLabel).join(', ')}
                      </p>
                    </div>
                    <p className="font-semibold tabular text-ink">{formatMoney(entry.amount, currency)}</p>
                    {(can(PERMISSIONS.RETURNS_VIEW) || can(PERMISSIONS.RETURNS_CREATE)) && (
                      <Button size="sm" variant="secondary" aria-label={`View note ${entry.returnNumber}`} onClick={() => setOpenReturn(entry.id)}>
                        <FileText aria-hidden className="h-4 w-4" />
                        View note
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>

        <div className="grid grid-cols-1 gap-6">
          <Card>
            <CardHeader title="Totals" />
            <CardBody>
              <dl className="grid grid-cols-1 gap-2 text-sm">
                <Row label="Subtotal" value={formatMoney(data.subtotal, currency)} />
                <Row label="Product discounts" value={formatMoney(data.itemDiscount, currency)} />
                <Row label="Invoice discount" value={formatMoney(data.discount, currency)} />
                <div className="flex justify-between gap-4 border-t border-border pt-2 text-base font-semibold">
                  <dt>Total</dt>
                  <dd className="tabular">{formatMoney(data.total, currency)}</dd>
                </div>
                {returns.length > 0 && (
                  <>
                    <div className="flex justify-between gap-4 text-warning">
                      <dt>Returned</dt>
                      <dd className="tabular">-{formatMoney(returned, currency)}</dd>
                    </div>
                    <div className="flex justify-between gap-4 font-semibold">
                      <dt>Sale after returns</dt>
                      <dd className="tabular">{formatMoney(Number(data.total) - returned, currency)}</dd>
                    </div>
                  </>
                )}
                <Row label="Paid" value={formatMoney(data.paidAmount, currency)} />
                <div className="flex justify-between gap-4 border-t border-border pt-2 font-semibold">
                  {/* What came back since is taken off the customer's balance, not off this bill. */}
                  <dt>{returns.length > 0 ? 'Put on credit at sale' : 'On credit'}</dt>
                  <dd className="tabular">{formatMoney(data.creditAmount, currency)}</dd>
                </div>
              </dl>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Details" />
            <CardBody>
              <dl className="grid grid-cols-1 gap-2 text-sm">
                <Row
                  label="Customer"
                  value={
                    <Link to="/customers" className="underline-offset-2 hover:underline">
                      {data.customerName}
                    </Link>
                  }
                />
                {/* The same code the printed invoice carries, so a customer
                    quoting it can be matched against this screen. */}
                <Row label="Customer ID" value={data.customerCode} />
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

          <NotesCard invoiceId={data.id} notes={data.notes} editable={!cancelled && canCreate} />
        </div>
      </div>

      <InvoicePrintDialog
        open={printing !== null}
        onClose={() => setPrinting(null)}
        invoiceId={data.id}
        invoiceNumber={data.invoiceNumber}
        format={printing ?? 'a4'}
      />

      {whatsappAvailable && (
        <SendOnWhatsAppDialog
          open={whatsappOpen}
          onClose={() => setWhatsappOpen(false)}
          title={`Send invoice ${data.invoiceNumber}`}
          description="The invoice is sent as a PDF from the shop's WhatsApp number."
          recipientName={data.customerName}
          defaultPhone={data.customerPhone}
          confirmLabel="Send invoice"
          send={(values) => sendInvoiceOnWhatsApp(data.id, { phone: values.phone || undefined })}
        />
      )}

      {openReturn && <ReturnNoteDialog id={openReturn} onClose={() => setOpenReturn(null)} />}

      <CancelInvoiceDialog
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        invoiceId={data.id}
        invoiceNumber={data.invoiceNumber}
      />

      <PostDraftDialog
        open={postOpen}
        onClose={() => setPostOpen(false)}
        invoiceId={data.id}
        customerName={data.customerName}
        itemCount={data.items.length}
      />

      <DiscardDraftDialog
        open={discardOpen}
        onClose={() => setDiscardOpen(false)}
        invoiceId={data.id}
        invoiceNumber={data.invoiceNumber}
        onDiscarded={() => navigate('/sales-invoices')}
      />
    </>
  );
}

/**
 * Confirms posting a draft.
 *
 * Worth a confirmation step rather than a bare button: this is the moment the
 * sale becomes real — stock leaves the shelf, the customer's balance moves and
 * an invoice number is spent — and none of it can be undone afterwards except
 * by a cancellation, which leaves a permanent reversal trail.
 */
function PostDraftDialog({
  open,
  onClose,
  invoiceId,
  customerName,
  itemCount,
}: {
  open: boolean;
  onClose: () => void;
  invoiceId: string;
  customerName: string;
  itemCount: number;
}) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () => postDraft(invoiceId),
    onSuccess: async (result) => {
      queryClient.setQueryData(invoiceQueryKey(invoiceId), result.invoice);
      // Posting moves stock and the ledger, so the same caches a sale touches
      // have to be refetched.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['invoices'] }),
        queryClient.invalidateQueries({ queryKey: ['stock'] }),
        queryClient.invalidateQueries({ queryKey: ['products'] }),
        queryClient.invalidateQueries({ queryKey: ['credits'] }),
        // Posting writes the payment taken at the counter and the customer's ledger.
        queryClient.invalidateQueries({ queryKey: ['payments'] }),
        // ...and the totals per bank account, when the money went through one.
        queryClient.invalidateQueries({ queryKey: bankAccountActivityQueryKey }),
        queryClient.invalidateQueries(customerQueriesExceptPicker),
      ]);
      onClose();
    },
    onError: (mutationError: Error) => setError(mutationError.message),
  });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Post this sale?"
      description="The draft is given a real invoice number, stock leaves the shelf and the customer's balance is updated."
    >
      <div className="grid grid-cols-1 gap-4 p-5">
        <p className="text-sm text-muted-foreground">
          {itemCount === 0
            ? 'This draft has no items yet, so it cannot be posted.'
            : `${itemCount} item${itemCount === 1 ? '' : 's'} will be sold to ${customerName}.`}
        </p>

        {/* The server re-checks stock at this moment — a draft reserves nothing
            — so this is where "sold out since you parked it" surfaces. */}
        {error && <FormAlert>{error}</FormAlert>}
      </div>

      <div className="flex justify-end gap-3 border-t border-border bg-card px-5 py-4">
        <Button variant="secondary" onClick={onClose} disabled={mutation.isPending}>
          Keep as draft
        </Button>
        <Button loading={mutation.isPending} disabled={itemCount === 0} onClick={() => mutation.mutate()}>
          {mutation.isPending ? 'Posting…' : 'Post sale'}
        </Button>
      </div>
    </Dialog>
  );
}

/** Confirms discarding a draft. Unlike cancelling, this leaves no record. */
function DiscardDraftDialog({
  open,
  onClose,
  invoiceId,
  invoiceNumber,
  onDiscarded,
}: {
  open: boolean;
  onClose: () => void;
  invoiceId: string;
  invoiceNumber: string;
  onDiscarded: () => void;
}) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () => discardDraft(invoiceId),
    onSuccess: async () => {
      // Removed rather than updated: there is no invoice left to show, so the
      // cached detail is dropped and the page returns to the list.
      queryClient.removeQueries({ queryKey: invoiceQueryKey(invoiceId) });
      // A draft made from a booked order puts that order back to waiting.
      void queryClient.invalidateQueries({ queryKey: ['bookings'] });
      await queryClient.invalidateQueries({ queryKey: ['invoices'] });
      onClose();
      onDiscarded();
    },
    onError: (mutationError: Error) => setError(mutationError.message),
  });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Discard ${invoiceNumber}?`}
      description="The draft is deleted. Nothing is reversed because nothing was posted — no stock moved and no balance changed."
    >
      <div className="grid grid-cols-1 gap-4 p-5">
        <p className="text-sm text-muted-foreground">This cannot be undone, and the draft will not appear anywhere.</p>
        {error && <FormAlert>{error}</FormAlert>}
      </div>

      <div className="flex justify-end gap-3 border-t border-border bg-card px-5 py-4">
        <Button variant="secondary" onClick={onClose} disabled={mutation.isPending}>
          Keep draft
        </Button>
        <Button variant="destructive" loading={mutation.isPending} onClick={() => mutation.mutate()}>
          {mutation.isPending ? 'Discarding…' : 'Discard draft'}
        </Button>
      </div>
    </Dialog>
  );
}

/**
 * Line-item columns.
 *
 * The unit stays inside its own <span> beside the quantity rather than being
 * folded into the same text node: it is a separate fact from the number, and it
 * is asserted as its own element.
 */
function itemColumns(currency: string, showReturned: boolean): Column<InvoiceItem>[] {
  return [
    {
      key: 'product',
      header: 'Product',
      render: (item) => (
        <div className="flex flex-col items-start gap-1.5">
          {/* Above the name, not beside it: a wide picture beside a name widens the
              whole table past its card. Decorative — the name is printed under it. */}
          <ProductImage src={item.imagePath} size="lg" />
          <div className="min-w-0">
            <span className="block font-medium">{item.productName}</span>
            <span className="block font-mono text-caption text-ink-muted">{item.sku}</span>
          </div>
        </div>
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
    ...(showReturned
      ? [
          {
            key: 'returned',
            header: 'Returned',
            align: 'right' as const,
            render: (item: InvoiceItem) => {
              const back = Number(item.returnedQuantity ?? 0) / Number(item.conversion);
              if (back === 0) return <span className="text-ink-muted">None</span>;
              return (
                <span className="font-semibold text-warning">
                  {formatQuantity(back)} <span className="text-caption font-normal text-ink-muted">{item.unit}</span>
                </span>
              );
            },
          },
        ]
      : []),
    {
      key: 'price',
      header: 'Unit price',
      align: 'right',
      render: (item) => formatMoney(item.unitPrice, currency),
    },
    // Gives its room to "Returned": it is only the quantity times the price beside it.
    ...(showReturned
      ? []
      : [
          {
            key: 'subtotal',
            header: 'Subtotal',
            align: 'right' as const,
            priority: 2 as const,
            render: (item: InvoiceItem) => formatMoney(item.lineSubtotal, currency),
          },
        ]),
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
      <CardBody className="grid grid-cols-1 gap-3">
        <Field label="Notes">
          {(controlProps) => (
            <Textarea
              {...controlProps}
              dir="auto"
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
      // Cancelling returns stock, reverses the ledger and deletes the payment taken
      // with the sale, so everything that reads any of those is refetched: stock,
      // what customers owe, the payment log, the per-account bank totals, and the
      // reports and dashboard (the cash book among them).
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['invoices'] }),
        queryClient.invalidateQueries({ queryKey: ['stock'] }),
        queryClient.invalidateQueries({ queryKey: ['products'] }),
        queryClient.invalidateQueries(customerQueriesExceptPicker),
        queryClient.invalidateQueries({ queryKey: ['credits'] }),
        queryClient.invalidateQueries({ queryKey: ['payments'] }),
        queryClient.invalidateQueries({ queryKey: bankAccountActivityQueryKey }),
        queryClient.invalidateQueries({ queryKey: ['reports'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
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
      description="Stock returns to the shelf and the customer's balance is reversed. Any payment taken with the sale is removed from the payment log and the cash book, as the money goes back to the customer. The invoice itself is kept as a cancelled record."
    >
      <div className="grid grid-cols-1 gap-4 p-5">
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
