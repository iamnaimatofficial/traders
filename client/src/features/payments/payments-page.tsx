import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { BookOpen, HandCoins, SlidersHorizontal } from 'lucide-react';
import { PageHeading } from '@/components/app-shell';
import { Badge, Card, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/field';
import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { ListToolbar } from '@/components/ui/list-toolbar';
import { useListFilters } from '@/lib/use-list-filters';
import { cn } from '@/lib/cn';
import { formatDate, formatMoney } from '@/lib/format';
import { useSession } from '@/features/auth/session';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import {
  fetchOutstanding,
  fetchPayments,
  outstandingQueryKey,
  paymentsQueryKey,
} from './payments.api';
import type { OutstandingQuery, OutstandingRow, Payment, PartyType, PaymentsQuery } from './payments.api';
import { PaymentDialog } from './payment-dialog';
import { LedgerDialog } from './ledger-dialog';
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

      <div role="tablist" aria-label="Credit sections" className="mb-6 flex gap-1 border-b border-border">
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`panel-${id}`}
            onClick={() => setTab(id)}
            className={cn(
              '-mb-px border-b-2 px-4 py-2.5 text-sm font-medium transition',
              tab === id ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'customers' && <OutstandingPanel partyType="CUSTOMER" currency={currency} />}
        {tab === 'suppliers' && <OutstandingPanel partyType="SUPPLIER" currency={currency} />}
        {tab === 'payments' && <PaymentLogPanel currency={currency} />}
      </div>
    </>
  );
}

function OutstandingPanel({ partyType, currency }: { partyType: PartyType; currency: string }) {
  const { isAdmin } = useSession();
  const isCustomer = partyType === 'CUSTOMER';

  const { search, setSearch, debouncedSearch, filters, setFilter, page, setPage, isFiltered } = useListFilters({
    balance: 'owing' as OutstandingQuery['balance'],
    status: 'active' as OutstandingQuery['status'],
  });

  const [paymentFor, setPaymentFor] = useState<OutstandingRow | null>(null);
  const [ledgerFor, setLedgerFor] = useState<OutstandingRow | null>(null);
  const [adjustFor, setAdjustFor] = useState<OutstandingRow | null>(null);

  const query: OutstandingQuery = {
    search: debouncedSearch,
    balance: filters.balance,
    status: filters.status,
    page,
    pageSize: PAGE_SIZE,
  };

  const outstanding = useQuery({
    queryKey: outstandingQueryKey(partyType, query),
    queryFn: ({ signal }) => fetchOutstanding(partyType, query, signal),
    placeholderData: keepPreviousData,
  });

  // Paying a supplier is administrator-only on the API, so the control is not
  // offered to Staff. Receiving from a customer is an explicit Staff capability.
  const canPay = isCustomer || isAdmin;

  const columns: Column<OutstandingRow>[] = [
    {
      key: 'name',
      header: isCustomer ? 'Customer' : 'Supplier',
      render: (row) => (
        <>
          <span className="block font-medium">
            {row.name}
            {!row.active && <span className="ml-2 text-xs text-muted-foreground">(inactive)</span>}
          </span>
          <span className="block text-xs text-muted-foreground">{row.contact ?? '—'}</span>
        </>
      ),
    },
    {
      key: 'balance',
      header: isCustomer ? 'Owes' : 'Owed',
      align: 'right',
      className: 'tabular',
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
            key: 'creditLimit',
            header: 'Credit limit',
            align: 'right' as const,
            className: 'tabular text-muted-foreground',
            render: (row: OutstandingRow) =>
              row.creditLimit === null ? '—' : formatMoney(row.creditLimit, currency),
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
          <Button size="sm" variant="ghost" onClick={() => setLedgerFor(row)}>
            <BookOpen aria-hidden className="h-3.5 w-3.5" />
            Ledger
          </Button>
          {isAdmin && row.active && (
            <Button size="sm" variant="ghost" onClick={() => setAdjustFor(row)}>
              <SlidersHorizontal aria-hidden className="h-3.5 w-3.5" />
              Adjust
            </Button>
          )}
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

  return (
    <>
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <SummaryTile
          label={isCustomer ? 'Total receivable' : 'Total payable'}
          value={summary ? formatMoney(summary.totalOutstanding, currency) : undefined}
        />
        <SummaryTile
          label={isCustomer ? 'Customers owing' : 'Suppliers owed'}
          value={summary ? String(summary.partiesOwing) : undefined}
        />
        <SummaryTile
          label="Advances held"
          value={summary ? formatMoney(summary.totalAdvance, currency) : undefined}
        />
        <SummaryTile
          label={isCustomer ? 'Customers in advance' : 'Suppliers in advance'}
          value={summary ? String(summary.partiesInAdvance) : undefined}
        />
      </div>

      <Card>
        <CardHeader
          title={isCustomer ? 'Customer credits' : 'Supplier credits'}
          description={
            isCustomer
              ? 'Balances summed from each customer’s ledger — there is no cached figure to drift.'
              : 'Balances summed from each supplier’s ledger. Record goods received on credit with an adjustment.'
          }
        />

        <ListToolbar
          search={search}
          onSearchChange={setSearch}
          searchLabel={isCustomer ? 'Search customers' : 'Search suppliers'}
          placeholder={isCustomer ? 'Search by name or phone…' : 'Search by company or contact…'}
        >
          <Select
            value={filters.balance}
            onChange={(event) => setFilter('balance', event.target.value as OutstandingQuery['balance'])}
            className="h-9 w-auto text-sm"
            aria-label="Filter by balance"
          >
            <option value="owing">Outstanding only</option>
            <option value="settled">Settled</option>
            <option value="advance">In advance</option>
            <option value="all">All balances</option>
          </Select>

          <Select
            value={filters.status}
            onChange={(event) => setFilter('status', event.target.value as OutstandingQuery['status'])}
            className="h-9 w-auto text-sm"
            aria-label="Filter by status"
          >
            <option value="active">Active only</option>
            <option value="inactive">Inactive only</option>
            <option value="all">All statuses</option>
          </Select>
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
          unit={isCustomer ? 'customers' : 'suppliers'}
          meta={outstanding.data?.meta}
          onPageChange={setPage}
          empty={{
            title: isFiltered ? 'No matching accounts' : 'Nothing outstanding',
            description: isFiltered
              ? 'Try a different search term or balance filter.'
              : isCustomer
                ? 'No customer currently owes anything.'
                : 'You do not currently owe any supplier.',
          }}
        />
      </Card>

      <PaymentDialog
        open={paymentFor !== null}
        onClose={() => setPaymentFor(null)}
        partyType={partyType}
        party={paymentFor}
      />
      <LedgerDialog
        open={ledgerFor !== null}
        onClose={() => setLedgerFor(null)}
        partyType={partyType}
        party={ledgerFor}
        currency={currency}
      />
      <AdjustmentDialog
        open={adjustFor !== null}
        onClose={() => setAdjustFor(null)}
        partyType={partyType}
        party={adjustFor}
      />
    </>
  );
}

function PaymentLogPanel({ currency }: { currency: string }) {
  const { search, setSearch, debouncedSearch, filters, setFilter, page, setPage, isFiltered } = useListFilters({
    partyType: 'all' as PaymentsQuery['partyType'],
  });

  const query: PaymentsQuery = {
    search: debouncedSearch,
    partyType: filters.partyType,
    page,
    pageSize: PAGE_SIZE,
  };

  const payments = useQuery({
    queryKey: paymentsQueryKey(query),
    queryFn: ({ signal }) => fetchPayments(query, signal),
    placeholderData: keepPreviousData,
  });

  const columns: Column<Payment>[] = [
    {
      key: 'party',
      header: 'Party',
      render: (row) => (
        <>
          <span className="block font-medium">{row.partyName}</span>
          <span className="block text-xs text-muted-foreground">
            {row.partyType === 'CUSTOMER' ? 'Received from customer' : 'Paid to supplier'}
          </span>
        </>
      ),
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'right',
      className: 'tabular',
      render: (row) => <span className="font-semibold">{formatMoney(row.amount, currency)}</span>,
    },
    { key: 'paymentMethod', header: 'Method', render: (row) => row.paymentMethod },
    {
      key: 'reference',
      header: 'Reference',
      render: (row) => row.reference ?? <span className="text-muted-foreground">—</span>,
    },
    {
      key: 'date',
      header: 'Date',
      className: 'whitespace-nowrap',
      render: (row) => (
        <>
          <span className="block">{formatDate(row.date)}</span>
          <span className="block text-xs text-muted-foreground">{row.createdByName}</span>
        </>
      ),
    },
  ];

  return (
    <Card>
      <CardHeader
        title="Payment log"
        description="Every payment recorded, including money taken at the counter with an invoice."
      />

      <ListToolbar
        search={search}
        onSearchChange={setSearch}
        searchLabel="Search payments"
        placeholder="Search by party, reference or method…"
      >
        <Select
          value={filters.partyType}
          onChange={(event) => setFilter('partyType', event.target.value as PaymentsQuery['partyType'])}
          className="h-9 w-auto text-sm"
          aria-label="Filter by party kind"
        >
          <option value="all">Customers and suppliers</option>
          <option value="CUSTOMER">From customers</option>
          <option value="SUPPLIER">To suppliers</option>
        </Select>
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
  );
}

function SummaryTile({ label, value }: { label: string; value: string | undefined }) {
  return (
    <Card className="px-5 py-4">
      <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className="tabular mt-1 text-2xl font-semibold" aria-live="polite">
        {value ?? <span className="text-base font-normal text-muted-foreground">—</span>}
      </p>
    </Card>
  );
}
