import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  BookOpen,
  CircleCheck,
  HandCoins,
  MessageCircle,
  Pencil,
  PiggyBank,
  Plus,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { PageHeading } from '@/components/app-shell';
import { Badge, Card, CardHeader } from '@/components/ui/card';
import { FilterSelect } from '@/components/ui/toolbar';
import { Button, ButtonLink } from '@/components/ui/button';
import { ledgerPath } from '@/features/payments/ledger-page';

import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { ListToolbar } from '@/components/ui/list-toolbar';
import { KpiBand, KpiCard } from '@/components/ui/kpi-card';
import { MoneyText } from '@/components/ui/money-text';
import { useListFilters } from '@/lib/use-list-filters';
import { formatMoney, formatShare } from '@/lib/format';
import { activeCustomerTypesQueryKey, fetchActiveCustomerTypes } from '@/features/customer-types/customer-types.api';
import {
  ROUTE_DAY_LABELS,
  activeRecoveryAreasQueryKey,
  fetchActiveRecoveryAreas,
} from '@/features/recovery/recovery.api';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { useRouteLabel } from '@/features/recovery/use-route-label';
import { SendOnWhatsAppDialog } from '@/features/whatsapp/send-on-whatsapp-dialog';
import { useWhatsAppAvailable } from '@/features/whatsapp/use-whatsapp-available';
import { sendWhatsAppMessage } from '@/features/whatsapp/whatsapp.api';
import { customerStatsQueryKey, customersQueryKey, fetchCustomerStats, fetchCustomers } from './customers.api';
import type { Customer, CustomerScope, CustomersQuery } from './customers.api';
import { CustomerFormDialog } from './customer-form-dialog';
import { useSession } from '@/features/auth/session';
import { PERMISSIONS } from '@/features/auth/permissions';

const PAGE_SIZE = 15;

export function CustomersPage() {
  const { search, setSearch, debouncedSearch, filters, setFilter, page, setPage, isFiltered } = useListFilters({
    status: 'all' as CustomersQuery['status'],
    typeId: 'all',
    areaId: 'all',
  });

  // An order booker reads their customers; only the office adds and changes them.
  const { can } = useSession();
  const canManage = can(PERMISSIONS.CUSTOMERS_MANAGE);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [messaging, setMessaging] = useState<Customer | null>(null);
  const whatsappAvailable = useWhatsAppAvailable();
  const [dialogOpen, setDialogOpen] = useState(false);


  // Unlike the sales and payment bands, this one takes every filter the list has:
  // whether a customer is active is who is in the list, not a breakdown the band
  // reports side by side, so "12 customers" has to mean the 12 rows.
  const scope: CustomerScope = {
    search: debouncedSearch,
    status: filters.status,
    typeId: filters.typeId,
    areaId: filters.areaId,
  };

  const query: CustomersQuery = {
    ...scope,
    page,
    pageSize: PAGE_SIZE,
  };

  const customers = useQuery({
    queryKey: customersQueryKey(query),
    queryFn: ({ signal }) => fetchCustomers(query, signal),
    // Keeps the current page visible while the next one loads, so the table does
    // not collapse to a spinner on every filter change.
    placeholderData: keepPreviousData,
  });

  const stats = useQuery({
    queryKey: customerStatsQueryKey(scope),
    queryFn: ({ signal }) => fetchCustomerStats(scope, signal),
    // Keep the last answer up while a new filter's is on its way, so the band
    // dims rather than collapsing to bars on every keystroke in the search box.
    placeholderData: keepPreviousData,
  });

  const customerTypes = useQuery({
    queryKey: activeCustomerTypesQueryKey,
    queryFn: ({ signal }) => fetchActiveCustomerTypes(signal),
    staleTime: 5 * 60_000,
  });

  const areas = useQuery({
    queryKey: activeRecoveryAreasQueryKey,
    queryFn: ({ signal }) => fetchActiveRecoveryAreas(signal),
    staleTime: 5 * 60_000,
  });

  // Amounts are displayed in the configured business currency; the figures
  // themselves come from the server unchanged.
  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    staleTime: 5 * 60_000,
  });
  const currency = business.data?.currency ?? 'PKR';

  const routeLabel = useRouteLabel(filters.areaId);
  const typeLabel =
    filters.typeId === 'all' ? null : (customerTypes.data?.find((type) => type.id === filters.typeId)?.name ?? null);
  const scopeLabels = [
    filters.status === 'all' ? 'All customers' : filters.status === 'active' ? 'Active only' : 'Inactive only',
    routeLabel,
    typeLabel,
    debouncedSearch ? `“${debouncedSearch}”` : null,
  ].filter((part): part is string => part !== null);
  const totals = stats.data;
  // Nobody owes them and they owe nobody: the customers a collector can skip.
  const settled = totals ? totals.customers - totals.owing - totals.inAdvance : undefined;

  const openCreate = () => {
    setEditing(null);
    setDialogOpen(true);
  };

  const columns: Column<Customer>[] = [
    {
      key: 'name',
      header: 'Customer',
      render: (row) => (
        <>
          <span className="block font-medium">{row.name}</span>
          {/* The code is here because it is what a customer quotes off their
              invoice, and this box searches it. */}
          <span className="block text-xs text-muted-foreground">
            {/* Non-breaking spaces keep "0300 1234567" on one line without splitting the text. */}
            {row.code} &middot; {row.phone ? row.phone.replace(/ /g, ' ') : 'No phone number'}
          </span>
          {/* Only said where WhatsApp is on; the flag means nothing anywhere else. */}
          {whatsappAvailable && row.whatsappOptOut && (
            <span className="block text-xs font-medium text-muted-foreground">Don’t message</span>
          )}
        </>
      ),
    },
    {
      key: 'type',
      priority: 2,
      header: 'Type',
      render: (row) => row.type.name,
    },
    {
      key: 'area',
      priority: 2,
      header: 'Recovery area',
      render: (row) =>
        row.area ? (
          <>
            <span className="block">{row.area.name}</span>
            <span className="block text-xs text-muted-foreground">{ROUTE_DAY_LABELS[row.area.routeDay]}</span>
          </>
        ) : (
          <span className="text-muted-foreground">No area</span>
        ),
    },
    {
      key: 'openingBalance',
      priority: 3,
      header: 'Opening balance',
      align: 'right',
      className: 'tabular',
      render: (row) => formatMoney(row.openingBalance, currency),
    },
    {
      key: 'creditLimit',
      priority: 3,
      header: 'Credit limit',
      align: 'right',
      className: 'tabular',
      render: (row) =>
        row.creditLimit === null ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          formatMoney(row.creditLimit, currency)
        ),
    },
    {
      key: 'status', align: 'center',
      header: 'Status',
      render: (row) => <Badge tone={row.active ? 'success' : 'neutral'}>{row.active ? 'Active' : 'Inactive'}</Badge>,
    },
    {
      key: 'actions',
      header: 'Actions',
      srOnlyHeader: true,
      align: 'right',
      render: (row) => (
        <div className="flex justify-end gap-1">
          <ButtonLink variant="ghost" to={ledgerPath('CUSTOMER', row.id)}>
            <BookOpen aria-hidden className="h-3.5 w-3.5" />
            Ledger
          </ButtonLink>
          {whatsappAvailable && row.active && (
            <Button size="sm" variant="ghost" aria-label={`Message ${row.name} on WhatsApp`} onClick={() => setMessaging(row)}>
              <MessageCircle aria-hidden className="h-3.5 w-3.5" />
              Message
            </Button>
          )}
          {canManage && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setEditing(row);
                setDialogOpen(true);
              }}
            >
              <Pencil aria-hidden className="h-3.5 w-3.5" />
              Edit
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <>
      <PageHeading
        title="Customers"
        description="Customer records, classifications, opening balances and credit limits."
        actions={
          canManage ? (
            <Button size="sm" onClick={openCreate}>
              <Plus aria-hidden className="h-4 w-4" />
              Add customer
            </Button>
          ) : undefined
        }
      />

      <KpiBand
        label="Customer totals"
        scope={scopeLabels}
        isPending={stats.isPending}
        isRefreshing={stats.isPlaceholderData}
        isError={stats.isError}
        onRetry={() => void stats.refetch()}
      >
        <KpiCard
          icon={Users}
          tint="indigo"
          label="Customers"
          value={totals?.customers}
          detail={totals ? `${totals.active} active, ${totals.inactive} inactive` : undefined}
        />
        <KpiCard
          icon={HandCoins}
          tint="amber"
          label="Receivable"
          value={totals ? <MoneyText value={totals.receivable} currency={currency} /> : undefined}
          detail={totals ? `from ${totals.owing} customer${totals.owing === 1 ? '' : 's'} owing` : undefined}
        />
        <KpiCard
          icon={CircleCheck}
          tint="emerald"
          label="Settled"
          value={settled}
          detail={totals ? `${formatShare(settled ?? 0, totals.customers) ?? '—'} owe nothing` : undefined}
        />
        <KpiCard
          icon={ShieldAlert}
          tint="rose"
          label="Over credit limit"
          value={totals?.overLimit}
          detail={totals ? `of ${totals.withLimit} with a limit set` : undefined}
          tone={totals && totals.overLimit > 0 ? 'danger' : 'default'}
        />
        <KpiCard
          icon={PiggyBank}
          tint="indigo"
          label="Advance held"
          value={totals ? <MoneyText value={totals.advance} currency={currency} /> : undefined}
          detail={totals ? `${totals.inAdvance} customer${totals.inAdvance === 1 ? '' : 's'} paid ahead` : undefined}
        />
      </KpiBand>

      <Card>
        <CardHeader
          title="All customers"
          description="Open a ledger to see the invoices and payments behind a balance, or receive a payment against it."
        />

        <ListToolbar
          search={search}
          onSearchChange={setSearch}
          searchLabel="Search customers"
          placeholder="Search by code, name, phone or address…"
        >
          <FilterSelect
            label="Filter by customer type"
            value={filters.typeId}
            onChange={(event) => setFilter('typeId', event.target.value)}
          >
            <option value="all">All types</option>
            {(customerTypes.data ?? []).map((type) => (
              <option key={type.id} value={type.id}>
                {type.name}
              </option>
            ))}
          </FilterSelect>

          <FilterSelect
            label="Filter by recovery area"
            value={filters.areaId}
            onChange={(event) => setFilter('areaId', event.target.value)}
          >
            <option value="all">All areas</option>
            {/* The list an admin needs when setting rounds up. */}
            <option value="none">No area assigned</option>
            {(areas.data ?? []).map((area) => (
              <option key={area.id} value={area.id}>
                {area.name} · {ROUTE_DAY_LABELS[area.routeDay]}
              </option>
            ))}
          </FilterSelect>

          <FilterSelect
            label="Filter by status"
            value={filters.status}
            onChange={(event) => setFilter('status', event.target.value as CustomersQuery['status'])}
          >
            <option value="all">All statuses</option>
            <option value="active">Active only</option>
            <option value="inactive">Inactive only</option>
          </FilterSelect>
        </ListToolbar>

        <DataTable
          columns={columns}
          rows={customers.data?.data}
          rowKey={(row) => row.id}
          isPending={customers.isPending}
          isError={customers.isError}
          error={customers.error}
          onRetry={() => void customers.refetch()}
          loadingLabel="Loading customers…"
          skeletonRows={8}
          stickyHeader
          scrollLabel="Customers, scrollable"
          unit="customers"
          meta={customers.data?.meta}
          onPageChange={setPage}
          empty={{
            title: isFiltered ? 'No matching customers' : 'No customers yet',
            description: isFiltered
              ? 'Try a different search term or filter.'
              : 'Add your first customer to start recording sales against them.',
            action: isFiltered || !canManage ? undefined : (
              <Button size="sm" onClick={openCreate}>
                <Plus aria-hidden className="h-4 w-4" />
                Add customer
              </Button>
            ),
          }}
        />
      </Card>

      {/* Mounted only while open, so each session starts from clean state.
          Resetting it afterwards in an effect writes state after a render has
          already committed, which is what the React Compiler lint rules flag. */}
      {dialogOpen && <CustomerFormDialog open={dialogOpen} onClose={() => setDialogOpen(false)} customer={editing} />}

      {whatsappAvailable && messaging && (
        <SendOnWhatsAppDialog
          open
          onClose={() => setMessaging(null)}
          title="Send a message"
          description="A plain message from the shop's WhatsApp number."
          recipientName={messaging.name}
          defaultPhone={messaging.phone}
          confirmLabel="Send message"
          textLabel="Message"
          send={(values) =>
            sendWhatsAppMessage({
              phone: values.phone,
              body: values.body,
              customerId: messaging.id,
            }).then((message) => ({ ...message, alreadyQueued: false }))
          }
        />
      )}

    </>
  );
}
