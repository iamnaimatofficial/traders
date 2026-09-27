import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { BookOpen, FileSpreadsheet, FileText, HandCoins, SlidersHorizontal } from 'lucide-react';
import { PageHeading } from '@/components/app-shell';
import { Badge, Card, CardHeader } from '@/components/ui/card';
import { FilterSelect } from '@/components/ui/toolbar';
import { Tabs } from '@/components/ui/tabs';
import { Button, ButtonLink } from '@/components/ui/button';
import { DownloadButton } from '@/components/ui/download-button';
import { ledgerPath } from './ledger-page';

import { DataTable } from '@/components/ui/data-table';
import { StatGrid, StatTile } from '@/components/ui/stat-tile';
import type { Column } from '@/components/ui/data-table';
import { ListToolbar } from '@/components/ui/list-toolbar';
import { useListFilters } from '@/lib/use-list-filters';
import {
  ROUTE_DAY_LABELS,
  activeRecoveryAreasQueryKey,
  fetchActiveRecoveryAreas,
} from '@/features/recovery/recovery.api';
import { formatDate, formatMoney } from '@/lib/format';
import { useSession } from '@/features/auth/session';
import { PERMISSIONS } from '@/features/auth/permissions';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { fetchOutstanding, fetchPayments, outstandingQueryKey, paymentsQueryKey } from './payments.api';
import type { OutstandingQuery, OutstandingRow, Payment, PartyType, PaymentsQuery } from './payments.api';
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

  const { search, setSearch, debouncedSearch, filters, setFilter, page, setPage, isFiltered } = useListFilters({
    balance: 'owing' as OutstandingQuery['balance'],
    status: 'active' as OutstandingQuery['status'],
    areaId: 'all',
  });

  const [paymentFor, setPaymentFor] = useState<OutstandingRow | null>(null);
  const [adjustFor, setAdjustFor] = useState<OutstandingRow | null>(null);

  const query: OutstandingQuery = {
    search: debouncedSearch,
    balance: filters.balance,
    status: filters.status,
    // Suppliers have no rounds. Pinned to `all` rather than left at whatever
    // the customer tab was on, so switching tabs cannot hide half the book.
    areaId: isCustomer ? filters.areaId : 'all',
    page,
    pageSize: PAGE_SIZE,
  };

  // Only the customer list offers the round filter, so only it loads the list.
  const areas = useQuery({
    queryKey: activeRecoveryAreasQueryKey,
    queryFn: ({ signal }) => fetchActiveRecoveryAreas(signal),
    staleTime: 5 * 60_000,
    enabled: isCustomer,
  });

  const outstanding = useQuery({
    queryKey: outstandingQueryKey(partyType, query),
    queryFn: ({ signal }) => fetchOutstanding(partyType, query, signal),
    placeholderData: keepPreviousData,
  });

  // Two different permissions on the API, so two different questions here.
  const canPay = can(isCustomer ? PERMISSIONS.PAYMENTS_RECEIVE : PERMISSIONS.PAYMENTS_PAY_SUPPLIER);

  const columns: Column<OutstandingRow>[] = [
    {
      key: 'name',
      header: isCustomer ? 'Customer' : 'Supplier',
      // A floor, not a fixed width: the cell holds a name above a contact and
      // an address, and without one the address wraps a word at a time and the
      // row grows to three lines.
      className: 'min-w-[15rem]',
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
          <ButtonLink variant="ghost" to={ledgerPath(partyType, row.partyId)}>
            <BookOpen aria-hidden className="h-3.5 w-3.5" />
            Ledger
          </ButtonLink>
          {canAdjust && row.active && (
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
      <StatGrid>
        <StatTile
          label={isCustomer ? 'Total receivable' : 'Total payable'}
          value={summary ? formatMoney(summary.totalOutstanding, currency) : undefined}
        />
        <StatTile
          label={isCustomer ? 'Customers owing' : 'Suppliers owed'}
          value={summary ? String(summary.partiesOwing) : undefined}
          emphasis="secondary"
        />
        <StatTile label="Advances held" value={summary ? formatMoney(summary.totalAdvance, currency) : undefined} />
        <StatTile
          label={isCustomer ? 'Customers in advance' : 'Suppliers in advance'}
          value={summary ? String(summary.partiesInAdvance) : undefined}
          emphasis="secondary"
        />
      </StatGrid>

      <Card>
        <CardHeader
          title={isCustomer ? 'Customer credits' : 'Supplier credits'}
          description={
            isCustomer
              ? 'Balances summed from each customer’s ledger — there is no cached figure to drift.'
              : 'Balances summed from each supplier’s ledger. Record goods received on credit with an adjustment.'
          }
          actions={
            <CreditExports
              partyType={partyType}
              search={debouncedSearch}
              balance={filters.balance}
              status={filters.status}
              areaId={query.areaId}
            />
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
          {isCustomer && (
            <FilterSelect
              label="Filter by route"
              value={filters.areaId}
              onChange={(event) => setFilter('areaId', event.target.value)}
            >
              <option value="all">All routes</option>
              {/* The bucket a collector reconciles once the rounds are done. */}
              <option value="none">No route assigned</option>
              {(areas.data ?? []).map((area) => (
                <option key={area.id} value={area.id}>
                  {area.name} · {ROUTE_DAY_LABELS[area.routeDay]}
                </option>
              ))}
            </FilterSelect>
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
    {
      key: 'paymentMethod',
      header: 'Method',
      render: (row) => row.paymentMethod,
    },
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
        <FilterSelect
          label="Filter by party kind"
          value={filters.partyType}
          onChange={(event) => setFilter('partyType', event.target.value as PaymentsQuery['partyType'])}
        >
          <option value="all">Customers and suppliers</option>
          <option value="CUSTOMER">From customers</option>
          <option value="SUPPLIER">To suppliers</option>
        </FilterSelect>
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
