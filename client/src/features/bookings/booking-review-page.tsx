import { useCallback, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeading } from '@/components/app-shell';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Badge, Card } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { SidePanelLayout } from '@/components/ui/layout';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { ApiError } from '@/lib/api';
import { formatDateTime, formatMoney, formatQuantity } from '@/lib/format';
import { toast } from '@/lib/toast';
import { PERMISSIONS } from '@/features/auth/permissions';
import { useSession } from '@/features/auth/session';
import { BankAccountSelect } from '@/features/bank-accounts/bank-account-select';
import { useBankAccountPicker } from '@/features/bank-accounts/use-bank-account-picker';
import { refreshBankAccountsAfterRefusal } from '@/features/bank-accounts/use-bank-accounts';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { customerCreditQueryKey, fetchCustomerCredit } from '@/features/invoices/invoices.api';
import { PaymentMethodSelect } from '@/features/payment-methods/payment-method-select';
import { activeProductOptionsQueryKey, fetchActiveProductOptions } from '@/features/stock/product-options';
import { fetchUsers, usersQueryKey } from '@/features/users/users.api';
import { bookingStatusOf, timeLeft } from './booking-status';
import { approveBooking, bookingQueryKey, fetchBooking, rejectBooking, updateBooking } from './bookings.api';
import type { ApproveBookingPayload, BookingDetail, UpdateBookingPayload } from './bookings.api';
import { OnlineOrderDetails, OnlineOrderSteps } from './online-order-panel';
import { ReviewCustomer } from './review-customer';
import { changesOf, hasChanges, reviewFormOf, reviewProblem, reviewTotals, shortStock } from './review-form';
import type { ReviewForm } from './review-form';
import { ReviewLines } from './review-lines';

/**
 * One booked order, as the office checks it: change what is wrong, open the
 * customer if the shop is new, then make it a sale, keep it as a draft, or turn
 * it down.
 */
export function BookingReviewPage() {
  const { id = '' } = useParams();
  const booking = useQuery({
    queryKey: bookingQueryKey(id),
    queryFn: ({ signal }) => fetchBooking(id, signal),
    // Being edited: a background refetch must not move things under the reviewer.
    refetchOnWindowFocus: false,
    // Each visit reads the order afresh: an earlier visit's copy may be out of date.
    gcTime: 0,
  });
  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    staleTime: 5 * 60_000,
  });

  if (booking.isPending) return <LoadingState label="Loading the order…" />;
  if (!booking.data) {
    return (
      <ErrorState
        message={booking.error?.message ?? 'The order could not be loaded.'}
        onRetry={() => void booking.refetch()}
      />
    );
  }

  const data = booking.data;
  const currency = business.data?.currency ?? 'PKR';
  const status = bookingStatusOf(data);

  return (
    <>
      <PageHeading
        title={`Order ${data.number}`}
        description={`${data.source === 'ONLINE' ? 'Placed online' : `Taken by ${data.bookerName}`} on ${formatDateTime(data.bookedAt)}.`}
        actions={
          <div className="flex items-center gap-3">
            {data.state === 'PENDING' && <span className="text-body-sm text-ink-muted">{timeLeft(data.expiresAt)}</span>}
            <Badge tone={status.tone}>{status.label}</Badge>
          </div>
        }
      />
      {data.state === 'PENDING' ? (
        <ReviewEditor
          key={data.id}
          booking={data}
          currency={currency}
          slipAfterSale={business.data?.slipAfterSale === true && business.data.slipPaper !== 'OFF'}
        />
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {data.source === 'ONLINE' && data.state === 'APPROVED' && data.invoiceStatus !== 'DRAFT' && data.invoiceStatus !== 'CANCELLED' && (
            <OnlineOrderSteps booking={data} />
          )}
          <OnlineOrderDetails booking={data} />
          <ClosedBooking booking={data} currency={currency} />
        </div>
      )}
    </>
  );
}

/** The cash an order booker took, as the amount paid to start from; empty when none was taken. */
const cashOf = (booking: Pick<BookingDetail, 'cashReceived'>): string =>
  Number(booking.cashReceived) > 0 ? booking.cashReceived : '';

function ReviewEditor({
  booking,
  currency,
  slipAfterSale,
}: {
  booking: BookingDetail;
  currency: string;
  slipAfterSale: boolean;
}) {
  const { can } = useSession();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<ReviewForm>(() => reviewFormOf(booking));
  // The version of the order the form was filled from.
  const [version, setVersion] = useState(booking.updatedAt);
  // What the order booker took at the shop, ready to be confirmed or changed.
  const [paid, setPaid] = useState(() => cashOf(booking));
  const [method, setMethod] = useState('');
  const [bankAccountId, setBankAccountId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');

  const update = (patch: Partial<ReviewForm>) => {
    setError(null);
    setForm((current) => ({ ...current, ...patch }));
  };

  /** Fills the form from the order as saved. */
  const takeSaved = (saved: BookingDetail) => {
    setError(null);
    setForm(reviewFormOf(saved));
    setVersion(saved.updatedAt);
    setPaid(cashOf(saved));
  };
  // Somebody else has saved since: these figures are no longer the order's.
  const stale = booking.updatedAt > version;

  const products = useQuery({
    queryKey: activeProductOptionsQueryKey,
    queryFn: ({ signal }) => fetchActiveProductOptions(signal),
  });
  const productMap = useMemo(
    () => new Map((products.data ?? []).map((product) => [product.id, product])),
    [products.data],
  );

  const canApprove = can(PERMISSIONS.INVOICES_CREATE);
  const canNameBooker = can(PERMISSIONS.USERS_MANAGE);
  const bookers = useQuery({
    queryKey: usersQueryKey({ status: 'active', pageSize: 100 }),
    queryFn: ({ signal }) => fetchUsers({ search: '', status: 'active', roleId: 'all', page: 1, pageSize: 100 }, signal),
    enabled: canNameBooker,
    select: (page) => page.data.filter((user) => user.canBookOrders),
  });

  const credit = useQuery({
    queryKey: customerCreditQueryKey(form.customerId),
    queryFn: ({ signal }) => fetchCustomerCredit(form.customerId, signal),
    enabled: form.customerId !== '',
  });

  const takesPayment = Number(paid.trim() || '0') > 0;
  const clearBankAccount = useCallback(() => setBankAccountId(''), []);
  const methodAsksForAccount = useBankAccountPicker({ method, bankAccountId, onClear: clearBankAccount });

  const totals = reviewTotals(form, paid);
  const changes = changesOf(booking, form);
  const short = shortStock(form, productMap);
  const overLimit =
    credit.data?.creditLimit != null &&
    Number(credit.data.currentBalance) + Number(totals.creditAmount) > Number(credit.data.creditLimit);
  const bookerGone =
    !booking.creditedBookerCanBook && form.bookerId !== null && form.bookerId === booking.creditedBookerId;

  /** The order as saved, on screen and in the cache. */
  const adopt = (saved: BookingDetail) => {
    queryClient.setQueryData(bookingQueryKey(saved.id), saved);
    void queryClient.invalidateQueries({ queryKey: ['bookings', 'list'] });
  };

  const fail = (failure: Error) => {
    refreshBankAccountsAfterRefusal(queryClient, failure);
    const details = failure instanceof ApiError ? Object.values(failure.fieldErrors).flat() : [];
    setError([...new Set([failure.message, ...details])].join(' '));
    // The order may have moved on: read it again, so the screen can say so.
    if (failure instanceof ApiError && failure.status === 409) {
      void queryClient.invalidateQueries({ queryKey: bookingQueryKey(booking.id) });
    }
  };

  const save = useMutation({
    mutationFn: (payload: UpdateBookingPayload) =>
      updateBooking(booking.id, { ...payload, expectedUpdatedAt: version }),
    onSuccess: (saved) => {
      adopt(saved);
      takeSaved(saved);
      toast({ tone: 'success', title: 'Order saved' });
    },
    onError: fail,
  });

  // Only the customer is written: other edits stay on screen, still unsaved.
  const attach = useMutation({
    mutationFn: (customerId: string) => updateBooking(booking.id, { customerId, expectedUpdatedAt: version }),
    onSuccess: (saved) => {
      adopt(saved);
      setVersion(saved.updatedAt);
      update({ customerId: saved.customerId ?? '' });
      toast({ tone: 'success', title: 'Customer registered' });
    },
    onError: fail,
  });

  const approve = useMutation({
    mutationFn: async (mode: ApproveBookingPayload['mode']) => {
      // What is on screen is what is approved.
      let expectedUpdatedAt = version;
      if (hasChanges(changes)) {
        const saved = await updateBooking(booking.id, { ...changes, expectedUpdatedAt });
        adopt(saved);
        takeSaved(saved);
        expectedUpdatedAt = saved.updatedAt;
      }
      const payload: ApproveBookingPayload =
        mode === 'draft'
          ? { mode, expectedUpdatedAt }
          : {
              mode,
              expectedUpdatedAt,
              paidAmount: paid.trim() || '0',
              ...(method.trim() ? { paymentMethod: method.trim() } : {}),
              ...(methodAsksForAccount && takesPayment && bankAccountId ? { bankAccountId } : {}),
            };
      return approveBooking(booking.id, payload);
    },
    onSuccess: (result, mode) => {
      toast({
        tone: 'success',
        title: mode === 'draft' ? `Draft ${result.invoiceNumber} saved` : `Sale ${result.invoiceNumber} confirmed`,
      });
      // Stock, balances, money and the lists all moved.
      void queryClient.invalidateQueries();
      navigate(`/sales-invoices/${result.invoiceId}`, {
        replace: true,
        ...(mode === 'confirm' && slipAfterSale ? { state: { printSlip: true } } : {}),
      });
    },
    onError: fail,
  });

  const reject = useMutation({
    mutationFn: () => rejectBooking(booking.id, reason.trim()),
    onSuccess: () => {
      toast({ tone: 'success', title: `Order ${booking.number} rejected` });
      void queryClient.invalidateQueries({ queryKey: ['bookings'] });
      navigate('/bookings', { replace: true });
    },
    onError: (failure) => {
      setRejecting(false);
      fail(failure);
    },
  });

  const busy = save.isPending || approve.isPending || reject.isPending || attach.isPending;

  const submit = (mode: ApproveBookingPayload['mode']) => {
    const problem =
      reviewProblem(form) ??
      (mode === 'draft' && takesPayment ? 'A draft takes no payment. Clear the amount paid, or confirm the sale.' : null);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    approve.mutate(mode);
  };

  const saveOnly = () => {
    const problem = reviewProblem(form);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    save.mutate(changes);
  };

  return (
    <>
      <SidePanelLayout
        side={
          <Card className="grid grid-cols-1 gap-3 p-4">
            <h2 className="text-h3">Sale</h2>
            <dl className="tabular grid grid-cols-[1fr_auto] gap-y-1 text-body-sm">
              <dt className="text-ink-muted">Subtotal</dt>
              <dd className="text-right">{formatMoney(totals.subtotal, currency)}</dd>
              <dt className="text-ink-muted">Product discounts</dt>
              <dd className="text-right">{formatMoney(totals.itemDiscount, currency)}</dd>
            </dl>
            <Field label="Order discount">
              {(control) => (
                <Input
                  {...control}
                  inputMode="decimal"
                  placeholder="0"
                  value={form.discount}
                  onChange={(event) => update({ discount: event.target.value })}
                />
              )}
            </Field>
            <div className="flex justify-between gap-4 border-t border-line pt-2">
              <span className="font-semibold">Total</span>
              <span className="tabular font-semibold">{formatMoney(totals.total, currency)}</span>
            </div>
            <Field label="Amount paid">
              {(control) => (
                <Input
                  {...control}
                  inputMode="decimal"
                  placeholder="0"
                  value={paid}
                  onChange={(event) => {
                    setError(null);
                    setPaid(event.target.value);
                  }}
                />
              )}
            </Field>
            {Number(booking.cashReceived) > 0 && (
              <p className="text-caption text-ink-muted">
                The order booker took {formatMoney(booking.cashReceived, currency)} in cash. It is recorded as paid when you
                confirm the sale.
              </p>
            )}
            <Field label="Payment method">
              {(control) => <PaymentMethodSelect {...control} value={method} onChange={setMethod} />}
            </Field>
            {methodAsksForAccount && takesPayment && (
              <Field label="Bank account">
                {(control) => (
                  <BankAccountSelect {...control} methodName={method} value={bankAccountId} onChange={setBankAccountId} />
                )}
              </Field>
            )}
            <div className="flex justify-between gap-4 text-body-sm">
              <span className="text-ink-muted">On credit</span>
              <span className="tabular">{formatMoney(totals.creditAmount, currency)}</span>
            </div>

            {canNameBooker ? (
              <Field label="Order booker">
                {(control) => (
                  <Select
                    {...control}
                    value={form.bookerId ?? ''}
                    onChange={(event) => update({ bookerId: event.target.value || null })}
                  >
                    <option value="">No order booker</option>
                    {form.bookerId && !bookers.data?.some((user) => user.id === form.bookerId) && (
                      <option value={form.bookerId}>{booking.creditedBookerName ?? 'Unknown'}</option>
                    )}
                    {(bookers.data ?? []).map((user) => (
                      <option key={user.id} value={user.id}>
                        {user.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            ) : (
              <p className="text-body-sm text-ink-muted">
                Order booker: {form.bookerId ? (booking.creditedBookerName ?? booking.bookerName) : 'none'}
              </p>
            )}
            <Field label="Notes" description={booking.source === 'ONLINE' ? 'The customer can read this.' : undefined}>
              {(control) => (
                <Textarea {...control} dir="auto" rows={2} value={form.notes} onChange={(event) => update({ notes: event.target.value })} />
              )}
            </Field>

            {stale && (
              <Callout tone="warning">
                {booking.bookerEditedAt ? 'The order booker edited this order' : 'Someone else changed this order'} while you had
                it open.{' '}
                <button type="button" className="font-semibold underline" onClick={() => takeSaved(booking)}>
                  Load their changes
                </button>
              </Callout>
            )}
            {bookerGone && (
              <Callout tone="warning">
                {booking.creditedBookerName} can no longer book orders.{' '}
                <button type="button" className="font-semibold underline" onClick={() => update({ bookerId: null })}>
                  Sell without an order booker
                </button>
              </Callout>
            )}
            {short.map((message) => (
              <Callout key={message} tone="warning">
                Not enough stock. {message}
              </Callout>
            ))}
            {overLimit && (
              <Callout tone="warning">
                This takes the customer past their credit limit of {formatMoney(credit.data?.creditLimit, currency)}.
              </Callout>
            )}
            {form.customerId === '' && <Callout tone="info">Register the customer, or choose one, before confirming.</Callout>}
            {/* The warning above already says it when the order has moved on. */}
            {error && !stale && (
              <Callout tone="danger" role="alert">
                {error}
              </Callout>
            )}

            {/* Held at the foot of the window while the card runs past it. */}
            <div className="sticky bottom-0 z-10 -mx-4 -mb-4 grid grid-cols-1 gap-2 rounded-b-[inherit] border-t border-line bg-surface px-4 py-3">
              {canApprove && (
                <Button
                  variant="success"
                  onClick={() => submit('confirm')}
                  loading={approve.isPending && approve.variables === 'confirm'}
                  disabled={busy || stale || form.customerId === ''}
                >
                  Confirm sale
                </Button>
              )}
              <div className="flex flex-wrap gap-2 [&>*]:flex-1">
                {canApprove && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => submit('draft')}
                    loading={approve.isPending && approve.variables === 'draft'}
                    disabled={busy || stale || form.customerId === ''}
                  >
                    Save as draft
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="info"
                  onClick={saveOnly}
                  loading={save.isPending}
                  disabled={busy || stale || !hasChanges(changes)}
                >
                  Save changes
                </Button>
                <Button size="sm" variant="danger-soft" onClick={() => setRejecting(true)} disabled={busy}>
                  Reject order
                </Button>
              </div>
            </div>
          </Card>
        }
      >
        <OnlineOrderDetails booking={booking} />
        <ReviewCustomer
          booking={booking}
          customerId={form.customerId}
          onChoose={(customerId) => update({ customerId })}
          onRegistered={(customerId) => attach.mutate(customerId)}
        />
        <ReviewLines
          lines={form.lines}
          totals={totals}
          bookingLines={booking.items}
          products={productMap}
          currency={currency}
          onChange={(lines) => update({ lines })}
        />
      </SidePanelLayout>

      <Dialog
        open={rejecting}
        onClose={() => setRejecting(false)}
        title={`Reject order ${booking.number}`}
        description={booking.source === 'ONLINE' ? 'The customer will see this reason.' : 'The order booker sees this reason.'}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRejecting(false)}>
              Keep order
            </Button>
            <Button
              variant="destructive"
              loading={reject.isPending}
              disabled={reason.trim().length < 2}
              onClick={() => reject.mutate()}
            >
              Reject
            </Button>
          </div>
        }
      >
        <div className="px-5 py-3">
          <Field label="Reason" required>
            {(control) => (
              <Textarea {...control} rows={3} maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} />
            )}
          </Field>
        </div>
      </Dialog>
    </>
  );
}

/** An order already dealt with, or left too long: there to be read. */
function ClosedBooking({ booking, currency }: { booking: BookingDetail; currency: string }) {
  return (
    <Card className="grid grid-cols-1 gap-3 p-4">
      <p className="font-semibold">{booking.customerName}</p>
      {booking.state === 'EXPIRED' && (
        <p className="text-body-sm text-ink-muted">Nobody dealt with this order in time, so it can no longer become a sale.</p>
      )}
      {booking.online?.cancelledByCustomer && booking.closedAt && (
        <p className="text-body-sm text-ink-muted">Cancelled by the customer on {formatDateTime(booking.closedAt)}.</p>
      )}
      {booking.online && booking.invoiceStatus === 'DRAFT' && (
        <p className="text-body-sm text-ink-muted">The customer still sees Pending until you confirm the sale.</p>
      )}
      {booking.closedByName && booking.closedAt && (
        <p className="text-body-sm text-ink-muted">
          {booking.state === 'REJECTED' ? 'Rejected' : 'Approved'} by {booking.closedByName} on{' '}
          {formatDateTime(booking.closedAt)}.
        </p>
      )}
      {booking.rejectReason && <p className="text-body-sm text-danger">Reason: {booking.rejectReason}</p>}
      {booking.invoiceId && (
        <Link to={`/sales-invoices/${booking.invoiceId}`} className="font-semibold text-brand hover:underline">
          Open {booking.invoiceNumber}
        </Link>
      )}
      <ul className="grid grid-cols-1 divide-y divide-line text-body-sm">
        {booking.items.map((item) => (
          <li key={`${item.productId}:${item.unitId}`} className="flex justify-between gap-4 py-2">
            <span>
              {item.productName}
              <span className="block text-ink-muted">
                {formatQuantity(item.quantity)} {item.unitName} × {formatMoney(item.unitPrice, currency)}
              </span>
            </span>
            <span className="tabular">{formatMoney(item.lineTotal, currency)}</span>
          </li>
        ))}
      </ul>
      <div className="flex justify-between gap-4 border-t border-line pt-2 font-semibold">
        <span>Total</span>
        <span className="tabular">{formatMoney(booking.total, currency)}</span>
      </div>
    </Card>
  );
}
