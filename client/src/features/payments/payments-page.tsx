import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  BellRing,
  BookOpen,
  Calculator,
  FileSpreadsheet,
  FileText,
  HandCoins,
  Landmark,
  Pause,
  PiggyBank,
  Play,
  SlidersHorizontal,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { PageHeading } from '@/components/app-shell';
import { BalanceReminderDialog } from '@/features/whatsapp/balance-reminder-dialog';
import { BulkReminderDialog } from '@/features/whatsapp/bulk-reminder-dialog';
import { useWhatsAppAvailable } from '@/features/whatsapp/use-whatsapp-available';
import { Badge, Card, CardHeader } from '@/components/ui/card';
import { FilterSelect } from '@/components/ui/toolbar';
import { Tabs } from '@/components/ui/tabs';
import { Button, ButtonLink } from '@/components/ui/button';
import { DownloadButton } from '@/components/ui/download-button';
import { ledgerPath } from './ledger-page';

import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { ListToolbar } from '@/components/ui/list-toolbar';
import { useListFilters } from '@/lib/use-list-filters';
import { RouteFilter } from '@/features/recovery/route-filter';
import { RecoveryStatusBadge } from '@/features/recovery/recovery-status-badge';
import { reminderAction, usePauseReminders } from '@/features/recovery/use-pause-reminders';
import { useRouteLabel } from '@/features/recovery/use-route-label';
import { QuickRangeBar } from '@/components/ui/quick-range-bar';
import { KpiBand, KpiCard } from '@/components/ui/kpi-card';
import { MoneyText } from '@/components/ui/money-text';
import { ExportButtons } from '@/components/ui/export-buttons';
import { LIST_CHIPS, describeRange } from '@/lib/date-ranges';
import { formatDate, formatDateKey, formatMoney, formatShare } from '@/lib/format';
import { useSession } from '@/features/auth/session';
import { PERMISSIONS } from '@/features/auth/permissions';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import {
  fetchOutstanding,
  fetchPaymentStats,
  fetchPayments,
  outstandingQueryKey,
  paymentStatsQueryKey,
  paymentsQueryKey,
} from './payments.api';
import type {
  OutstandingQuery,
  OutstandingRow,
  PartyType,
  PaymentScope,
  PaymentsQuery,
} from './payments.api';
import { paymentLogColumns } from './payment-log-columns';
import { PaymentDialog } from './payment-dialog';
import { AdjustmentDialog } from './adjustment-dialog';

const PAGE_SIZE = 15;

type Tab = 'customers' | 'suppliers' | 'payments';

const TABS: { id: Tab; label: string }[] = [
  { id: 'customers', label: 'Customer credits' },
  { id: 'suppliers', label: 'Supplier credits' },
  { id: 'payments', label: 'Payment log' },
];

export function PaymentsPage() {
  const [tab, setTab] = useState<Tab>('customers');

  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    staleTime: 5 * 60_000,
  });
  const currency = business.data?.currency ?? 'PKR';

  return (
    <>
      <PageHeading
        title="Payments & credits"
        description="Receivables, payables and the payments that settle them — all derived from ledger history."
      />

      <Tabs label="Credit sections" tabs={TABS} value={tab} onChange={setTab}>
        {tab === 'customers' && <OutstandingPanel partyType="CUSTOMER" currency={currency} />}
        {tab === 'suppliers' && <OutstandingPanel partyType="SUPPLIER" currency={currency} />}
        {tab === 'payments' && <PaymentLogPanel currency={currency} />}
      </Tabs>
    </>
  );
}

function OutstandingPanel({ partyType, currency }: { partyType: PartyType; currency: string }) {
  const { can } = useSession();
  const isCustomer = partyType === 'CUSTOMER';
  const canAdjust = can(PERMISSIONS.CREDITS_ADJUST);
  const canPauseReminders = isCustomer && can(PERMISSIONS.CUSTOMERS_MANAGE, PERMISSIONS.ORDERS_BOOK);
  const reminders = usePauseReminders();

  const { search, setSearch, debouncedSearch, filters, setFilter, page, setPage, isFiltered } = useListFilters({
    balance: 'owing' as OutstandingQuery['balance'],
    status: 'active' as OutstandingQuery['status'],
    areaId: 'all',
    recovery: 'all' as OutstandingQuery['recovery'],
    sort: 'balance' as OutstandingQuery['sort'],
  });

  const [paymentFor, setPaymentFor] = useState<OutstandingRow | null>(null);
  const [adjustFor, setAdjustFor] = useState<OutstandingRow | null>(null);
  const [remindOpen, setRemindOpen] = useState(false);
  const [remindFor, setRemindFor] = useState<OutstandingRow | null>(null);
  const whatsappAvailable = useWhatsAppAvailable();

  const query: OutstandingQuery = {
    search: debouncedSearch,
    balance: filters.balance,
    status: filters.status,
    // Suppliers have no rounds. Pinned to `all` rather than left at whatever
    // the customer tab was on, so switching tabs cannot hide half the book.
    areaId: isCustomer ? filters.areaId : 'all',
    // Recovery is a customer's: pinned for suppliers, like the route, so a choice made
    // on the customer tab cannot follow the user across.
    recovery: isCustomer ? filters.recovery : 'all',
    sort: isCustomer ? filters.sort : 'balance',
    page,
    pageSize: PAGE_SIZE,
  };

  const outstanding = useQuery({
    queryKey: outstandingQueryKey(partyType, query),
    queryFn: ({ signal }) => fetchOutstanding(partyType, query, signal),
    placeholderData: keepPreviousData,
  });

  // Two different permissions on the API, so two different questions here.
  const canPay = can(isCustomer ? PERMISSIONS.PAYMENTS_RECEIVE : PERMISSIONS.PAYMENTS_PAY_SUPPLIER);
  const seesCosts = can(PERMISSIONS.COSTS_VIEW);

  const columns: Column<OutstandingRow>[] = [
    {
      key: 'name',
      header: isCustomer ? 'Customer' : 'Supplier',
      // A floor, not a fixed width: the cell holds a name above a contact and
      // an address, and without one the address wraps a word at a time and the
      // row grows to three lines.
      className: 'min-w-[10rem] xl:min-w-[15rem]',
      render: (row) => (
        <>
          <span className="block font-medium">
            {row.name}
            {row.areaName && (
              <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs font-normal text-muted-foreground">
                {row.areaName}
              </span>
            )}
            {!row.active && <span className="ml-2 text-xs text-muted-foreground">(inactive)</span>}
            {row.recovery && (
              <RecoveryStatusBadge status={row.recovery.status} paused={row.recovery.paused} className="ml-2" />
            )}
          </span>
          {/* Contact and address on one line beneath the name. A balance list is
              read to decide who to go and see, and the name alone does not say
              which of two shops with the same name is meant. */}
          <span className="block text-xs text-muted-foreground">
            {[row.contact, row.address].filter(Boolean).join(' · ') || '—'}
          </span>
        </>
      ),
    },
    {
      key: 'balance',
      header: isCustomer ? 'Owes' : 'Owed',
      align: 'right',
      className: 'tabular whitespace-nowrap',
      render: (row) => {
        const balance = Number(row.balance);
        if (balance === 0) return <span className="text-muted-foreground">Settled</span>;
        return balance > 0 ? (
          <span className="font-semibold">{formatMoney(row.balance, currency)}</span>
        ) : (
          <Badge tone="accent">{formatMoney(String(Math.abs(balance)), currency)} in advance</Badge>
        );
      },
    },
    ...(isCustomer
      ? [
          {
            key: 'overdue',
            header: 'Overdue',
            align: 'right' as const,
            className: 'tabular whitespace-nowrap',
            render: (row: OutstandingRow) =>
              row.recovery && Number(row.recovery.overdueAmount) > 0 ? (
                <span className="font-medium">{formatMoney(row.recovery.overdueAmount, currency)}</span>
              ) : (
                <span className="text-muted-foreground">—</span>
              ),
          },
          {
            key: 'dueDate',
            header: 'Due date',
            className: 'whitespace-nowrap text-muted-foreground',
            render: (row: OutstandingRow) => formatDateKey(row.recovery?.dueDate),
          },
          {
            key: 'daysLate',
            header: 'Days late',
            align: 'right' as const,
            className: 'tabular whitespace-nowrap',
            render: (row: OutstandingRow) =>
              row.recovery && row.recovery.daysLate > 0 ? (
                row.recovery.daysLate
              ) : (
                <span className="text-muted-foreground">—</span>
              ),
          },
          {
            key: 'creditLimit',
            header: 'Credit limit',
            align: 'right' as const,
            className: 'tabular whitespace-nowrap text-muted-foreground',
            render: (row: OutstandingRow) => (row.creditLimit === null ? '—' : formatMoney(row.creditLimit, currency)),
          },
        ]
      : []),
    {
      key: 'lastMovementAt',
      header: 'Last movement',
      className: 'whitespace-nowrap text-muted-foreground',
      render: (row) => formatDate(row.lastMovementAt),
    },
    {
      key: 'actions',
      header: 'Actions',
      srOnlyHeader: true,
      align: 'right',
      render: (row) => (
        <div className="flex justify-end gap-1">
          {/* A supplier's statement lists what each delivery cost. */}
          {(isCustomer || seesCosts) && (
            <ButtonLink variant="ghost" to={ledgerPath(partyType, row.partyId)}>
              <BookOpen aria-hidden className="h-3.5 w-3.5" />
              Ledger
            </ButtonLink>
          )}
          {canAdjust && row.active && (
            <Button size="sm" variant="ghost" onClick={() => setAdjustFor(row)}>
              <SlidersHorizontal aria-hidden className="h-3.5 w-3.5" />
              Adjust
            </Button>
          )}
          {/* A reminder is for someone who owes: with nothing owed there is nothing
              to say, and the server refuses it too. Beside pause and resume, so the
              reminder controls sit together. */}
          {isCustomer && whatsappAvailable && row.active && Number(row.balance) > 0 && (
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Remind ${row.name} on WhatsApp`}
              title="Send reminder"
              onClick={() => setRemindFor(row)}
            >
              <BellRing aria-hidden className="h-3.5 w-3.5" />
            </Button>
          )}
          {canPauseReminders && row.active && <ReminderToggle row={row} reminders={reminders} />}
          {canPay && row.active && (
            <Button size="sm" variant="ghost" onClick={() => setPaymentFor(row)}>
              <HandCoins aria-hidden className="h-3.5 w-3.5" />
              {isCustomer ? 'Receive' : 'Pay'}
            </Button>
          )}
        </div>
      ),
    },
  ];

  const summary = outstanding.data?.summary;

  const creditRouteLabel = useRouteLabel(isCustomer ? filters.areaId : 'all');
  const scopeLabels = [
    filters.status === 'all' ? 'All accounts' : filters.status === 'active' ? 'Active only' : 'Inactive only',
    creditRouteLabel,
    debouncedSearch ? `“${debouncedSearch}”` : null,
  ].filter((part): part is string => part !== null);

  return (
    <>
      {/* The cards follow the search, the status and (for customers) the route, but
          not the balance filter: owing and in advance are cards of their own, so
          narrowing by balance would blank the figures it chooses between. */}
      <KpiBand
        label={isCustomer ? 'Customer credit totals' : 'Supplier credit totals'}
        scope={scopeLabels}
        isPending={outstanding.isPending}
        isRefreshing={outstanding.isPlaceholderData}
        isError={outstanding.isError}
        onRetry={() => void outstanding.refetch()}
      >
        <KpiCard
          icon={Wallet}
          tint="amber"
          label={isCustomer ? 'Total receivable' : 'Total payable'}
          value={summary ? <MoneyText value={summary.totalOutstanding} currency={currency} /> : undefined}
          detail={isCustomer ? 'Across customers who owe' : 'Across suppliers who are owed'}
        />
        <KpiCard
          icon={Users}
          tint="indigo"
          label={isCustomer ? 'Customers owing' : 'Suppliers owed'}
          value={summary ? String(summary.partiesOwing) : undefined}
          detail={isCustomer ? 'With a balance to collect' : 'With a balance to pay'}
        />
        <KpiCard
          icon={PiggyBank}
          tint="indigo"
          label="Advances held"
          value={summary ? <MoneyText value={summary.totalAdvance} currency={currency} /> : undefined}
          detail={isCustomer ? 'Paid ahead of invoices' : 'Paid ahead of delivery'}
        />
        <KpiCard
          icon={UserCheck}
          tint="indigo"
          label={isCustomer ? 'Customers in advance' : 'Suppliers in advance'}
          value={summary ? String(summary.partiesInAdvance) : undefined}
          detail={isCustomer ? 'Holding a credit balance' : 'Holding a prepayment'}
        />
      </KpiBand>

      <Card>
        <CardHeader
          title={isCustomer ? 'Customer credits' : 'Supplier credits'}
          description={
            isCustomer
              ? 'Balances summed from each customer’s ledger — there is no cached figure to drift.'
              : 'Balances summed from each supplier’s ledger. Record goods received on credit with an adjustment.'
          }
          actions={
            <div className="flex flex-wrap items-center gap-2">
              {/* Money in from many customers at once. A supplier is paid, one at a time. */}
              {isCustomer && canPay && (
                <ButtonLink to="/payments/deposit" size="sm" variant="secondary">
                  <HandCoins aria-hidden className="h-4 w-4" />
                  Deposit
                </ButtonLink>
              )}
              {/* Customers only: a supplier is owed money, not owing it. */}
              {isCustomer && whatsappAvailable && (
                <Button size="sm" variant="secondary" onClick={() => setRemindOpen(true)}>
                  <BellRing aria-hidden className="h-4 w-4" />
                  Send reminders
                </Button>
              )}
              <CreditExports
                partyType={partyType}
                search={debouncedSearch}
                balance={filters.balance}
                status={filters.status}
                areaId={query.areaId}
              />
            </div>
          }
        />

        <ListToolbar
          search={search}
          onSearchChange={setSearch}
          searchLabel={isCustomer ? 'Search customers' : 'Search suppliers'}
          placeholder={
            isCustomer ? 'Search by name, phone or address…' : 'Search by company, contact or address…'
          }
        >
          {/* Only customers sit on a route. */}
          {isCustomer && <RouteFilter value={filters.areaId} onChange={(next) => setFilter('areaId', next)} />}

          {isCustomer && (
            <>
              <FilterSelect
                label="Recovery"
                value={filters.recovery}
                onChange={(event) => setFilter('recovery', event.target.value as OutstandingQuery['recovery'])}
              >
                <option value="all">All owing</option>
                <option value="late">Late</option>
                <option value="warning">Warning</option>
                <option value="needs_visit">Needs a visit</option>
                <option value="paused">Paused</option>
              </FilterSelect>

              <FilterSelect
                label="Sort"
                value={filters.sort}
                onChange={(event) => setFilter('sort', event.target.value as OutstandingQuery['sort'])}
              >
                <option value="balance">Biggest balance</option>
                <option value="daysLate">Most days late</option>
              </FilterSelect>
            </>
          )}

          <FilterSelect
            label="Filter by balance"
            value={filters.balance}
            onChange={(event) => setFilter('balance', event.target.value as OutstandingQuery['balance'])}
          >
            <option value="owing">Outstanding only</option>
            <option value="settled">Settled</option>
            <option value="advance">In advance</option>
            <option value="all">All balances</option>
          </FilterSelect>

          <FilterSelect
            label="Filter by status"
            value={filters.status}
            onChange={(event) => setFilter('status', event.target.value as OutstandingQuery['status'])}
          >
            <option value="active">Active only</option>
            <option value="inactive">Inactive only</option>
            <option value="all">All statuses</option>
          </FilterSelect>
        </ListToolbar>

        <DataTable
          columns={columns}
          rows={outstanding.data?.data}
          rowKey={(row) => row.partyId}
          isPending={outstanding.isPending}
          isError={outstanding.isError}
          error={outstanding.error}
          onRetry={() => void outstanding.refetch()}
          loadingLabel="Loading balances…"
          skeletonRows={8}
          stickyHeader
          scrollLabel="Balances, scrollable"
          unit={isCustomer ? 'customers' : 'suppliers'}
          meta={outstanding.data?.meta}
          onPageChange={setPage}
          empty={{
            title: isFiltered ? 'No matching accounts' : 'Nothing outstanding',
            description: isFiltered
              ? 'Try a different search term, route or balance filter.'
              : isCustomer
                ? 'No customer currently owes anything.'
                : 'You do not currently owe any supplier.',
          }}
        />
      </Card>

      {isCustomer && whatsappAvailable && (
        <BulkReminderDialog
          open={remindOpen}
          onClose={() => setRemindOpen(false)}
          // The same filters the list is showing: "everyone on this list" is literal.
          filter={{ search: debouncedSearch, status: filters.status, areaId: query.areaId }}
          scope={scopeLabels}
        />
      )}
      {remindFor && (
        <BalanceReminderDialog
          open
          onClose={() => setRemindFor(null)}
          customerId={remindFor.partyId}
          customerName={remindFor.name}
          // A customer's contact is their phone number.
          phone={remindFor.contact}
        />
      )}

      <PaymentDialog
        open={paymentFor !== null}
        onClose={() => setPaymentFor(null)}
        partyType={partyType}
        party={paymentFor}
      />
      {/* Mounted only while open, so each session starts from clean state.
          Resetting it afterwards in an effect writes state after a render has
          already committed, which is what the React Compiler lint rules flag. */}
      {adjustFor && (
        <AdjustmentDialog
          open={adjustFor !== null}
          onClose={() => setAdjustFor(null)}
          partyType={partyType}
          party={adjustFor}
        />
      )}
    </>
  );
}

/**
 * Pause or resume a customer's recovery reminders, as an icon beside the row's other actions.
 * Which of the two is offered, and whether either is, follows the customer's recovery status.
 */
function ReminderToggle({ row, reminders }: { row: OutstandingRow; reminders: ReturnType<typeof usePauseReminders> }) {
  const action = reminderAction(row.recovery);
  if (!action) return null;

  const resuming = action === 'resume';
  const label = `${resuming ? 'Resume' : 'Pause'} reminders for ${row.name}`;
  const Icon = resuming ? Play : Pause;

  return (
    <Button
      size="sm"
      variant="ghost"
      aria-label={label}
      title={resuming ? 'Resume reminders' : 'Pause reminders'}
      disabled={reminders.isPending}
      onClick={() => (resuming ? reminders.resume(row.partyId) : reminders.pause(row.partyId))}
    >
      <Icon aria-hidden className="h-3.5 w-3.5" />
    </Button>
  );
}

function PaymentLogPanel({ currency }: { currency: string }) {
  const { search, setSearch, debouncedSearch, filters, setFilter, page, setPage, isFiltered } = useListFilters({
    partyType: 'all' as PaymentsQuery['partyType'],
    areaId: 'all',
    dateFrom: '',
    dateTo: '',
  });

  // What the totals band is asked: every filter the log has except which way the
  // money went, which the band breaks down (collected, paid out) rather than
  // narrows by. One object feeds both the request and the caption, so what the
  // cards say they cover and what they were asked are the same thing.
  const scope: PaymentScope = {
    search: debouncedSearch,
    areaId: filters.areaId,
    ...(filters.dateFrom ? { dateFrom: filters.dateFrom } : {}),
    ...(filters.dateTo ? { dateTo: filters.dateTo } : {}),
  };

  const query: PaymentsQuery = {
    ...scope,
    partyType: filters.partyType,
    page,
    pageSize: PAGE_SIZE,
  };

  const payments = useQuery({
    queryKey: paymentsQueryKey(query),
    queryFn: ({ signal }) => fetchPayments(query, signal),
    placeholderData: keepPreviousData,
  });

  const stats = useQuery({
    queryKey: paymentStatsQueryKey(scope),
    queryFn: ({ signal }) => fetchPaymentStats(scope, signal),
    // Keep the last answer up while a new filter's is on its way, so the band
    // dims rather than collapsing to bars on every keystroke in the search box.
    placeholderData: keepPreviousData,
  });

  const routeLabel = useRouteLabel(filters.areaId);
  const scopeLabels = [
    describeRange(filters.dateFrom, filters.dateTo),
    routeLabel,
    debouncedSearch ? `“${debouncedSearch}”` : null,
  ].filter((part): part is string => part !== null);
  const totals = stats.data;
  const netValue = Number(totals?.net ?? 0);

  const columns = paymentLogColumns(currency);

  return (
    <>
      <KpiBand
        label="Payment totals"
        scope={scopeLabels}
        isPending={stats.isPending}
        isRefreshing={stats.isPlaceholderData}
        isError={stats.isError}
        onRetry={() => void stats.refetch()}
      >
        <KpiCard
          icon={ArrowDownToLine}
          tint="emerald"
          label="Collected"
          value={totals ? <MoneyText value={totals.collected} currency={currency} /> : undefined}
          detail={totals ? `${totals.receipts} receipt${totals.receipts === 1 ? '' : 's'} from customers` : undefined}
        />
        <KpiCard
          icon={ArrowUpFromLine}
          tint="amber"
          label="Paid to suppliers"
          value={totals ? <MoneyText value={totals.paidOut} currency={currency} /> : undefined}
          detail={
            totals
              ? filters.areaId !== 'all'
                ? // A route is a customer's. Saying so is better than a bare Rs 0.00
                  // that reads as "nothing was paid" when the filter ruled it out.
                  'Suppliers are on no route'
                : `${totals.payments} payment${totals.payments === 1 ? '' : 's'} out`
              : undefined
          }
        />
        <KpiCard
          icon={ArrowLeftRight}
          tint="indigo"
          label="Net cash flow"
          value={totals ? <MoneyText value={totals.net} currency={currency} /> : undefined}
          detail={totals ? 'Collected less paid out' : undefined}
          tone={totals && netValue < 0 ? 'danger' : 'default'}
        />
        <KpiCard
          icon={Calculator}
          tint="indigo"
          label="Average receipt"
          value={totals ? (totals.averageReceipt ? <MoneyText value={totals.averageReceipt} currency={currency} /> : '—') : undefined}
          detail={
            totals ? (totals.largestReceipt ? `Largest ${formatMoney(totals.largestReceipt, currency)}` : 'No receipts') : undefined
          }
        />
        <KpiCard
          icon={Landmark}
          tint="indigo"
          label="Top method"
          value={totals ? (totals.topMethod ? totals.topMethod.method : '—') : undefined}
          detail={
            totals
              ? totals.topMethod
                ? `${formatMoney(totals.topMethod.total, currency)} (${formatShare(totals.topMethod.total, totals.collected) ?? '—'} of collected)`
                : 'Nothing collected'
              : undefined
          }
        />
      </KpiBand>

      <Card>
        <CardHeader
          title="Payment log"
          description="Every payment recorded, including money taken at the counter with an invoice."
          // The export carries the filters on screen, so the file is the list the user is looking at.
          actions={<ExportButtons path="/payments/export" query={{ ...scope, partyType: filters.partyType }} filename="payment-log" />}
        />

        <ListToolbar
          search={search}
          onSearchChange={setSearch}
          searchLabel="Search payments"
          placeholder="Search by party, reference or method…"
        >
          <FilterSelect
            label="Filter by party kind"
            value={filters.partyType}
            onChange={(event) => setFilter('partyType', event.target.value as PaymentsQuery['partyType'])}
          >
            <option value="all">Customers and suppliers</option>
            <option value="CUSTOMER">From customers</option>
            <option value="SUPPLIER">To suppliers</option>
          </FilterSelect>

          <RouteFilter value={filters.areaId} onChange={(next) => setFilter('areaId', next)} />

          <QuickRangeBar
            chips={LIST_CHIPS}
            fromLabel="Payments from date"
            toLabel="Payments to date"
            from={filters.dateFrom}
            to={filters.dateTo}
            onChange={(next) => {
              setFilter('dateFrom', next.from);
              setFilter('dateTo', next.to);
            }}
          />
        </ListToolbar>

        <DataTable
          columns={columns}
          rows={payments.data?.data}
          rowKey={(row) => row.id}
          isPending={payments.isPending}
          isError={payments.isError}
          error={payments.error}
          onRetry={() => void payments.refetch()}
          loadingLabel="Loading payments…"
          skeletonRows={8}
          stickyHeader
          scrollLabel="Balances, scrollable"
          unit="payments"
          meta={payments.data?.meta}
          onPageChange={setPage}
          empty={{
            title: isFiltered ? 'No matching payments' : 'No payments yet',
            description: isFiltered
              ? 'Try a different search term or filter.'
              : 'Payments appear here as soon as one is received or made.',
          }}
        />
      </Card>
    </>
  );
}

/**
 * PDF and Excel exports of the outstanding list.
 *
 * These run through the existing `credit-customers` / `credit-suppliers`
 * reports rather than a second query written for the Credits screen. That is
 * the same rule the reports themselves follow: one derivation, so an exported
 * balance cannot disagree with the balance on screen.
 *
 * The screen's own filters are carried across — search, the round, which side
 * of the balance, and whether inactive parties are included — because an export
 * that silently widens the list hands the user a different document from the
 * one they asked for. Plain links, so the request carries the session cookie
 * and the server decides the disposition; nothing is assembled in the browser.
 */
function CreditExports({
  partyType,
  search,
  balance,
  status,
  areaId,
}: {
  partyType: PartyType;
  search: string;
  balance: OutstandingQuery['balance'];
  status: OutstandingQuery['status'];
  areaId: string;
}) {
  const key = partyType === 'CUSTOMER' ? 'credit-customers' : 'credit-suppliers';
  const query = { search, balance, partyStatus: status, areaId };

  return (
    <div className="flex -space-x-px">
      <DownloadButton path={`/reports/${key}/export`} query={{ ...query, format: 'pdf' }} filename={`${key}.pdf`} className="rounded-r-none">
        <FileText aria-hidden className="h-4 w-4" />
        Export PDF
      </DownloadButton>
      <DownloadButton path={`/reports/${key}/export`} query={{ ...query, format: 'xlsx' }} filename={`${key}.xlsx`} className="rounded-l-none">
        <FileSpreadsheet aria-hidden className="h-4 w-4" />
        Export Excel
      </DownloadButton>
    </div>
  );
}
