import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  BadgeCheck,
  BellRing,
  CalendarClock,
  CircleDollarSign,
  Clock,
  MessageCircle,
  Pause,
  Play,
  Scale,
  ShieldAlert,
  SlidersHorizontal,
  Wallet,
} from 'lucide-react';
import { PageHeading } from '@/components/app-shell';
import { Badge, Card, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { ExportButtons } from '@/components/ui/export-buttons';
import { QuickRangeBar } from '@/components/ui/quick-range-bar';
import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { StatGrid, StatTile } from '@/components/ui/stat-tile';
import { MoneyText } from '@/components/ui/money-text';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { cn } from '@/lib/cn';
import { formatDateKey, formatDateTime, formatMoney } from '@/lib/format';
import { useSession } from '@/features/auth/session';
import { PERMISSIONS } from '@/features/auth/permissions';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { reminderAction, usePauseReminders } from '@/features/recovery/use-pause-reminders';
import { SendOnWhatsAppDialog } from '@/features/whatsapp/send-on-whatsapp-dialog';
import { useWhatsAppAvailable } from '@/features/whatsapp/use-whatsapp-available';
import { sendReminderOnWhatsApp, sendStatementOnWhatsApp } from '@/features/whatsapp/whatsapp.api';
import { LEDGER_ENTRY_LABELS, RECOVERY_STATUS_LABELS, fetchLedger, ledgerQueryKey } from './payments.api';
import type { LedgerEntry, OutstandingRow, PartyType, RecoveryDetail } from './payments.api';
import { PaymentDialog } from './payment-dialog';
import { AdjustmentDialog } from './adjustment-dialog';

const PAGE_SIZE = 15;

/**
 * A party's ledger, as a page of its own.
 *
 * This was a modal. A ledger is a document you read, compare and work from —
 * often for a while — and a modal is the wrong container for that: it caps the
 * table at a fraction of the viewport, scrolls in two axes at once, cannot be
 * linked to or opened in a second tab, and puts the actions you want to take
 * from it (record a payment, correct a balance) behind a second layer.
 *
 * As a route it is addressable, the history is the full width of the screen, and
 * the actions sit beside the figures that prompt them.
 *
 * The running balance against each entry is computed by the database over the
 * whole history, so it stays correct on page two — summing the visible rows
 * would not.
 */
export function LedgerPage() {
  const { partyType: partyTypeParam = 'customer', partyId = '' } = useParams<{
    partyType: string;
    partyId: string;
  }>();
  const navigate = useNavigate();
  const { can } = useSession();

  const partyType: PartyType = partyTypeParam === 'supplier' ? 'SUPPLIER' : 'CUSTOMER';
  const isCustomer = partyType === 'CUSTOMER';

  const [page, setPage] = useState(1);
  const [payOpen, setPayOpen] = useState(false);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [statementOpen, setStatementOpen] = useState(false);
  const [reminderOpen, setReminderOpen] = useState(false);
  const whatsappAvailable = useWhatsAppAvailable();
  const reminders = usePauseReminders();
  // The period a printed or downloaded statement covers. Empty means everything.
  const [period, setPeriod] = useState({ from: '', to: '' });

  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    staleTime: 5 * 60_000,
  });
  const currency = business.data?.currency ?? 'PKR';

  const ledger = useQuery({
    queryKey: ledgerQueryKey(partyType, partyId, page),
    queryFn: ({ signal }) => fetchLedger(partyType, partyId, page, signal),
    enabled: partyId !== '',
    placeholderData: keepPreviousData,
  });

  if (ledger.isPending) return <LoadingState label="Loading ledger…" />;
  if (ledger.isError) {
    return <ErrorState message={ledger.error.message} onRetry={() => void ledger.refetch()} />;
  }

  const data = ledger.data;
  const balance = Number(data.balance);
  const owesLabel = balance < 0 ? 'Advance held' : isCustomer ? 'Owes' : 'Owed';
  const reminderToggle = reminderAction(data.recovery);

  /** The shape the payment and adjustment dialogs expect. */
  const party: OutstandingRow = {
    partyId: data.partyId,
    name: data.name,
    // The dialogs read the id, the name and the balance; the rest of the row
    // is only there to satisfy the shape.
    contact: null,
    address: null,
    areaName: null,
    balance: data.balance,
    creditLimit: data.creditLimit,
    active: true,
    lastMovementAt: null,
    recovery: data.recovery,
  };

  const columns: Column<LedgerEntry>[] = [
    {
      key: 'entry',
      header: 'Entry',
      render: (row) => (
        <>
          <span className="block font-medium">
            {/* A purchase is the supplier's invoice to the shop and is stored as an
                INVOICE entry, but "Invoice" on a supplier's page reads as one of the
                shop's own sales. Said as what it is. */}
            {row.referenceType === 'PURCHASE' ? 'Purchase' : LEDGER_ENTRY_LABELS[row.type]}
            {row.invoiceNumber && (
              <Link
                to={`/sales-invoices/${row.referenceId ?? ''}`}
                className="ml-2 font-mono text-xs underline-offset-2 hover:underline"
              >
                {row.invoiceNumber}
              </Link>
            )}
          </span>
          {row.notes && <span className="block text-xs text-muted-foreground">{row.notes}</span>}
        </>
      ),
    },
    {
      key: 'amount',
      header: 'Change',
      align: 'right',
      // Positive increases what is owed; negative reduces it.
      render: (row) => (
        <span className={cn('font-medium', Number(row.amount) < 0 ? 'text-success' : 'text-ink')}>
          {Number(row.amount) > 0 ? '+' : ''}
          {formatMoney(row.amount, currency)}
        </span>
      ),
    },
    {
      key: 'runningBalance',
      header: 'Balance',
      align: 'right',
      className: 'font-medium',
      render: (row) => formatMoney(row.runningBalance, currency),
    },
    {
      key: 'createdAt',
      header: 'Recorded',
      align: 'right',
      priority: 2,
      render: (row) => (
        <>
          <span className="block whitespace-nowrap">{formatDateTime(row.createdAt)}</span>
          <span className="block text-xs text-muted-foreground">{row.createdByName}</span>
        </>
      ),
    },
  ];

  return (
    <>
      <PageHeading
        title={data.name}
        description={
          isCustomer
            ? 'Every entry that makes up this customer’s balance, newest first.'
            : 'Every entry that makes up this supplier’s balance, newest first.'
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => navigate('/payments')}>
              <ArrowLeft aria-hidden className="h-4 w-4" />
              Back
            </Button>
            {/* Receiving and paying are separate permissions on the server, as
                is adjusting a balance by hand. Each control asks its own. */}
            {can(isCustomer ? PERMISSIONS.PAYMENTS_RECEIVE : PERMISSIONS.PAYMENTS_PAY_SUPPLIER) && (
              <Button size="sm" onClick={() => setPayOpen(true)}>
                <CircleDollarSign aria-hidden className="h-4 w-4" />
                {isCustomer ? 'Receive' : 'Pay'}
              </Button>
            )}
            {/* A reminder is for someone who owes: with nothing owed there is nothing
                to say, and the server refuses it too. */}
            {isCustomer && whatsappAvailable && balance > 0 && (
              <Button size="sm" variant="secondary" onClick={() => setReminderOpen(true)}>
                <BellRing aria-hidden className="h-4 w-4" />
                Send reminder
              </Button>
            )}
            {isCustomer && reminderToggle && can(PERMISSIONS.CUSTOMERS_MANAGE) && (
              <Button
                size="sm"
                variant="secondary"
                disabled={reminders.isPending}
                onClick={() => (reminderToggle === 'resume' ? reminders.resume(partyId) : reminders.pause(partyId))}
              >
                {reminderToggle === 'resume' ? (
                  <Play aria-hidden className="h-4 w-4" />
                ) : (
                  <Pause aria-hidden className="h-4 w-4" />
                )}
                {reminderToggle === 'resume' ? 'Resume reminders' : 'Pause reminders'}
              </Button>
            )}
            {can(PERMISSIONS.CREDITS_ADJUST) && (
              <Button size="sm" variant="secondary" onClick={() => setAdjustOpen(true)}>
                <SlidersHorizontal aria-hidden className="h-4 w-4" />
                Adjust
              </Button>
            )}
          </div>
        }
      />

      <StatGrid>
        <StatTile
          icon={Wallet}
          tint="amber"
          label={owesLabel}
          value={formatMoney(String(Math.abs(balance)), currency)}
        />
        <StatTile
          icon={Scale}
          tint="indigo"
          label="Opening balance"
          value={<MoneyText value={data.storedOpeningBalance} currency={currency} />}
        />
        {data.creditLimit && (
          <StatTile icon={CircleDollarSign} tint="indigo" label="Credit limit" value={<MoneyText value={data.creditLimit} currency={currency} />} />
        )}
        <StatTile
          icon={BadgeCheck}
          tint="indigo"
          label="Entries"
          value={data.entryCount}
          detail={data.reconciles ? 'Reconciled with history' : 'Does not reconcile'}
          emphasis="secondary"
        />
      </StatGrid>

      {/* Where this customer stands against the agreed days, and what the reminders
          will do next. Left out when nothing is open, and for a supplier. */}
      {isCustomer && data.recovery && data.recovery.status !== 'CLEAR' && (
        <RecoveryBlock recovery={data.recovery} currency={currency} />
      )}

      {/* Surfaced, not hidden: the transactions are the record, so a stored
          opening balance that disagrees with them is worth reporting. */}
      {!data.reconciles && (
        <div className="mb-6">
          <Callout tone="danger" size="md">
            The stored opening balance does not match this history.
          </Callout>
        </div>
      )}

      {/* A statement is the document a shop hands over or files, so it gets a place
          of its own: choose what period it covers, then print or save it. The page
          below always shows the whole history; only the document follows the dates. */}
      <Card className="mb-6">
        <CardHeader
          title="Account statement"
          description={
            isCustomer
              ? 'A printable statement of this customer’s account: opening balance, every charge and payment, and what is owed now.'
              : 'A printable statement of this supplier’s account: opening balance, every charge and payment, and what is owed now.'
          }
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <ExportButtons
                path={`/credits/${isCustomer ? 'customers' : 'suppliers'}/${partyId}/ledger/export`}
                query={{ dateFrom: period.from, dateTo: period.to }}
                filename={`statement-${data.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}`}
              />
              {isCustomer && whatsappAvailable && (
                <Button size="sm" variant="secondary" onClick={() => setStatementOpen(true)}>
                  <MessageCircle aria-hidden className="h-4 w-4" />
                  Send on WhatsApp
                </Button>
              )}
            </div>
          }
        />
        <div className="px-5 py-4">
          <QuickRangeBar
            from={period.from}
            to={period.to}
            onChange={setPeriod}
            fromLabel="Statement from date"
            toLabel="Statement to date"
          />
          <p className="mt-2 text-caption text-ink-muted">
            {period.from || period.to ? 'The statement covers only the dates chosen.' : 'With no dates, the statement covers the whole history.'}
          </p>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="History"
          description="Newest first. The balance column is computed over the whole ledger, not just this page."
          actions={data.reconciles ? <Badge tone="success">Reconciled</Badge> : undefined}
        />
        <DataTable
          columns={columns}
          rows={data.entries}
          rowKey={(row) => row.id}
          unit="entries"
          stickyHeader
          scrollLabel="Ledger history, scrollable"
          meta={{
            total: data.entryCount,
            page,
            pageSize: PAGE_SIZE,
            pageCount: Math.max(1, Math.ceil(data.entryCount / PAGE_SIZE)),
          }}
          onPageChange={setPage}
          empty={{
            title: 'No ledger entries yet',
            description: isCustomer
              ? 'This customer has no opening balance, invoices or payments recorded.'
              : 'This supplier has no opening balance, charges or payments recorded.',
          }}
        />
      </Card>

      {isCustomer && whatsappAvailable && (
        <>
          <SendOnWhatsAppDialog
            open={statementOpen}
            onClose={() => setStatementOpen(false)}
            title="Send statement"
            description={
              period.from || period.to
                ? 'The statement for the dates chosen is sent as a PDF.'
                : 'The full statement is sent as a PDF.'
            }
            recipientName={data.name}
            defaultPhone={data.phone}
            confirmLabel="Send statement"
            send={(values) =>
              sendStatementOnWhatsApp(partyId, {
                phone: values.phone || undefined,
                dateFrom: period.from || undefined,
                dateTo: period.to || undefined,
              })
            }
          />
          <SendOnWhatsAppDialog
            open={reminderOpen}
            onClose={() => setReminderOpen(false)}
            title="Send a balance reminder"
            description="A short message with what this customer owes today."
            recipientName={data.name}
            defaultPhone={data.phone}
            confirmLabel="Send reminder"
            send={(values) => sendReminderOnWhatsApp(partyId, { phone: values.phone || undefined })}
          />
        </>
      )}
      {payOpen && <PaymentDialog open onClose={() => setPayOpen(false)} partyType={partyType} party={party} />}
      {adjustOpen && (
        <AdjustmentDialog open onClose={() => setAdjustOpen(false)} partyType={partyType} party={party} />
      )}
    </>
  );
}

const RECOVERY_TONES = { LATE: 'warning', WARNING: 'danger', NEEDS_VISIT: 'danger' } as const;

/** The customer's recovery status, what is overdue since when, and what the reminders do next. */
function RecoveryBlock({ recovery, currency }: { recovery: RecoveryDetail; currency: string }) {
  const { status, paused, nextReminder, maxReminders, daysLate } = recovery;

  let caption: string | null = null;
  if (paused) {
    caption = 'Reminders are paused.';
  } else if (nextReminder) {
    caption = `Next reminder: ${nextReminder.step} of ${maxReminders} on ${formatDateKey(nextReminder.date)}`;
  } else if (status === 'NEEDS_VISIT') {
    caption = `All ${maxReminders} reminders have gone out. Resume to send one more round.`;
  }

  return (
    <div className="mb-6">
      <StatGrid>
        <StatTile
          tone={status === 'LATE' || status === 'WARNING' || status === 'NEEDS_VISIT' ? RECOVERY_TONES[status] : 'default'}
          icon={ShieldAlert}
          tint="rose"
          label="Recovery"
          value={RECOVERY_STATUS_LABELS[status]}
          detail={paused ? 'Reminders paused' : undefined}
        />
        <StatTile icon={Clock} tint="amber" label="Overdue" value={<MoneyText value={recovery.overdueAmount} currency={currency} />} />
        <StatTile
          icon={CalendarClock}
          tint="indigo"
          label="Due date"
          value={formatDateKey(recovery.dueDate)}
          detail={daysLate > 0 ? `${daysLate} ${daysLate === 1 ? 'day' : 'days'} late` : undefined}
        />
      </StatGrid>
      {caption && <p className="mt-3 text-body-sm text-ink-muted">{caption}</p>}
    </div>
  );
}

/** The route a ledger link points at. */
export function ledgerPath(partyType: PartyType, partyId: string): string {
  return `/ledger/${partyType === 'SUPPLIER' ? 'supplier' : 'customer'}/${partyId}`;
}
