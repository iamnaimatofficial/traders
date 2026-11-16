import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';
import { Phone, UserCheck, UserPlus, Users, UserX, Wallet } from 'lucide-react';
import { ButtonLink } from '@/components/ui/button';
import { Badge } from '@/components/ui/card';
import { InitialsAvatar } from '@/components/ui/initials-avatar';
import { MoneyText } from '@/components/ui/money-text';
import { StatBandSkeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/ui/states';
import { StatGrid, StatTile } from '@/components/ui/stat-tile';
import { WhatsAppIcon } from '@/components/ui/whatsapp-share-button';
import { cn } from '@/lib/cn';
import { countOf, formatDate, formatDayMonthKey, formatMoney } from '@/lib/format';
import { ledgerPath } from '@/features/payments/ledger-page';
import { telHref, whatsappHref } from './contact-links';
import { dashboardInsightQueryKey, dashboardSummaryQuery, fetchCustomersInsight } from './dashboard.api';
import type { ChartWindow, CustomersInsight } from './dashboard.api';
import { Amount, ChartCard, PanelRow } from './dashboard-parts';

type Lapsed = CustomersInsight['stoppedBuying']['items'][number];

/**
 * Who is buying: how many customers bought in the period and how many are new,
 * the regulars who have gone quiet (with a call and a WhatsApp a tap away), and
 * the customers added this month.
 */
export function CustomersTab({ days }: { days: ChartWindow }) {
  const customers = useQuery({
    queryKey: dashboardInsightQueryKey('customers', days),
    queryFn: ({ signal }) => fetchCustomersInsight(days, signal),
    placeholderData: keepPreviousData,
  });
  // For how much of what is owed is old, and the shop's own month.
  const summary = useQuery(dashboardSummaryQuery);
  const monthStart = summary.data ? `${summary.data.today.slice(0, 8)}01` : null;

  return (
    <>
      <CustomerFigures query={customers} over90={summary.data?.receivables.over90} />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] xl:items-start">
        <ChartCard
          title="Stopped buying"
          description="Regular customers with no sale in the last 30 days, biggest first. Worth a call."
          icon={UserX}
          tint="amber"
          query={customers}
          loadingLabel="Loading customers…"
          isEmpty={(data) => data.stoppedBuying.items.length === 0}
          empty={{
            title: 'No regular has stopped buying',
            description: 'Everyone who bought regularly has bought again in the last 30 days.',
          }}
          flush
        >
          {(data) => <StoppedBuyingList customers={data.stoppedBuying.items} currency={data.currency} />}
        </ChartCard>

        <ChartCard
          title="New this month"
          description={monthStart ? `Customers added since ${formatDayMonthKey(monthStart)}.` : 'Customers added this month.'}
          icon={UserPlus}
          tint="emerald"
          query={customers}
          loadingLabel="Loading new customers…"
          isEmpty={(data) => data.newThisMonth.items.length === 0}
          empty={{ title: 'No new customers this month', description: 'Customers you add this month will appear here.' }}
          flush
        >
          {(data) => (
            <div>
              {data.newThisMonth.items.map((customer) => (
                <PanelRow
                  key={customer.customerId}
                  avatar={<InitialsAvatar name={customer.name} />}
                  label={customer.name}
                  note={`Added ${formatDate(customer.createdAt)}`}
                  value={
                    Number(customer.sales) > 0 ? (
                      <Amount value={customer.sales} currency={data.currency} />
                    ) : (
                      <span className="text-caption text-ink-muted">No sale yet</span>
                    )
                  }
                  to={ledgerPath('CUSTOMER', customer.customerId)}
                />
              ))}
            </div>
          )}
        </ChartCard>
      </div>
    </>
  );
}

function CustomerFigures({ query, over90 }: { query: UseQueryResult<CustomersInsight>; over90: number | undefined }) {
  if (query.isPending) return <StatBandSkeleton titled label="Loading customer figures…" />;
  if (query.isError) {
    return (
      <div className="mb-6">
        <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
      </div>
    );
  }

  const data = query.data;
  return (
    <StatGrid title="Customers" className={cn('transition-opacity duration-200', query.isPlaceholderData && 'opacity-60')}>
      <StatTile
        icon={UserCheck}
        label={`Bought in the last ${data.days} days`}
        value={data.boughtInPeriod}
        detail={`of ${countOf(data.totalCustomers, 'customer')}`}
      />
      <StatTile icon={UserPlus} tint="emerald" label="New customers" value={data.newThisMonth.count} detail="Added this month" />
      <StatTile
        icon={Users}
        tint="amber"
        label="Stopped buying"
        value={data.stoppedBuying.count}
        detail="Regulars with no sale in 30 days"
      />
      <StatTile
        icon={Wallet}
        label="Customers owe you"
        value={<MoneyText value={data.receivables} currency={data.currency} />}
        detail={
          over90 === undefined
            ? 'What customers owe now'
            : over90 > 0
              ? `${countOf(over90, 'customer')} over 90 days`
              : 'None over 90 days'
        }
        to="/payments"
      />
    </StatGrid>
  );
}

function StoppedBuyingList({ customers, currency }: { customers: Lapsed[]; currency: string }) {
  return (
    <ol aria-label="Customers who stopped buying, biggest first">
      {customers.map((customer) => (
        <LapsedRow key={customer.customerId} customer={customer} currency={currency} />
      ))}
    </ol>
  );
}

function LapsedRow({ customer, currency }: { customer: Lapsed; currency: string }) {
  const call = telHref(customer.phone);
  // Opted out means no WhatsApp from the shop, by any route.
  const chat = customer.whatsappOptOut ? null : whatsappHref(customer.phone);
  const usually = `usually ${formatMoney(customer.usualMonthly, currency)} a month`;

  // One line from `sm` up. On a phone the tag and the buttons drop to a second
  // line under the name, so the name is never cut to a few letters.
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 border-t border-line-subtle px-5 py-3 first:border-t-0 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
      <InitialsAvatar name={customer.name} />
      <span className="min-w-0">
        <Link
          to={ledgerPath('CUSTOMER', customer.customerId)}
          className="block truncate rounded-sm text-body-sm font-semibold text-ink hover:underline"
        >
          {customer.name}
        </Link>
        <span className="block truncate text-caption text-ink-muted">
          {customer.area ? `${customer.area}, ${usually}` : usually}
        </span>
      </span>
      <span className="col-start-2 flex items-center justify-between gap-3 sm:col-start-3 sm:justify-end">
        <Badge tone="warning">
          {countOf(customer.daysSince, 'day')}
          <span className="sr-only"> since they last bought</span>
        </Badge>
        {(call || chat) && (
          <span className="flex shrink-0 gap-1.5">
            {call && (
              <ButtonLink href={call} size="sm" className="w-10 px-0 sm:w-9" aria-label={`Call ${customer.name}`}>
                <Phone aria-hidden className="h-4 w-4" />
              </ButtonLink>
            )}
            {chat && (
              <ButtonLink
                href={chat}
                target="_blank"
                rel="noreferrer"
                size="sm"
                className="w-10 px-0 text-success sm:w-9"
                aria-label={`WhatsApp ${customer.name}`}
              >
                <WhatsAppIcon className="h-4 w-4" />
              </ButtonLink>
            )}
          </span>
        )}
      </span>
    </li>
  );
}
