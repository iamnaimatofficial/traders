import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, Download, HandCoins, MapPin, Printer, Users } from 'lucide-react';
import { PageHeading } from '@/components/app-shell';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { DownloadButton } from '@/components/ui/download-button';
import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { StatGrid, StatTile } from '@/components/ui/stat-tile';
import { ToolbarField } from '@/components/ui/toolbar';
import { Select } from '@/components/ui/field';
import { formatDate, formatMoney } from '@/lib/format';
import { ledgerPath } from '@/features/payments/ledger-page';
import {
  ROUTE_DAYS,
  ROUTE_DAY_LABELS,
  activeRecoveryAreasQueryKey,
  fetchActiveRecoveryAreas,
  fetchRecoveryChallan,
  recoveryChallanQueryKey,
} from './recovery.api';
import type { RecoveryChallanLine, RouteDay } from './recovery.api';
import { RecoveryChallanDialog } from './recovery-challan-dialog';

/**
 * Recovery challan.
 *
 * Pick the round, see who on it still owes money, then print the sheet the
 * collector carries. The day filter narrows the area list rather than the
 * customers: a challan is always for one area, because that is what a person
 * can actually walk in a morning.
 *
 * Every figure comes from the server already calculated. Nothing here sums a
 * balance or works out who owes what — that has one derivation, and it is not
 * in the browser.
 */
export function RecoveryPage() {
  const [day, setDay] = useState<RouteDay | 'all'>('all');
  const [areaId, setAreaId] = useState('');
  const [printOpen, setPrintOpen] = useState(false);

  const areas = useQuery({
    queryKey: activeRecoveryAreasQueryKey,
    queryFn: ({ signal }) => fetchActiveRecoveryAreas(signal),
    staleTime: 5 * 60_000,
  });

  const allAreas = useMemo(() => areas.data ?? [], [areas.data]);
  const visibleAreas = useMemo(
    () => (day === 'all' ? allAreas : allAreas.filter((area) => area.routeDay === day)),
    [allAreas, day],
  );

  // The day filter can strip out whatever was selected, and a challan for an
  // area that is no longer on screen would be confusing.
  const selectedArea = visibleAreas.find((area) => area.id === areaId);
  const effectiveAreaId = selectedArea?.id ?? '';

  const challan = useQuery({
    queryKey: recoveryChallanQueryKey(effectiveAreaId),
    queryFn: ({ signal }) => fetchRecoveryChallan(effectiveAreaId, signal),
    enabled: effectiveAreaId !== '',
  });

  const currency = challan.data?.business.currency ?? 'PKR';

  const columns: Column<RecoveryChallanLine>[] = [
    {
      key: 'index',
      header: 'S.No',
      align: 'right',
      className: 'tabular text-ink-muted',
      render: (line) => line.index,
    },
    {
      key: 'customer',
      header: 'Customer',
      render: (line) => (
        <>
          <Link to={ledgerPath('CUSTOMER', line.customerId)} className="font-medium underline-offset-2 hover:underline">
            {line.name}
          </Link>
          {line.phone && <span className="block text-caption text-ink-muted">{line.phone}</span>}
        </>
      ),
    },
    {
      key: 'address',
      header: 'Address',
      priority: 2,
      render: (line) => line.address ?? <span className="text-ink-muted">—</span>,
    },
    {
      key: 'lastPayment',
      header: 'Last payment',
      priority: 2,
      className: 'whitespace-nowrap',
      // "Never" rather than a dash: it is the most useful thing on the row for
      // deciding how hard to press, and a blank reads as missing data.
      render: (line) =>
        line.lastPaymentAt ? formatDate(line.lastPaymentAt) : <span className="text-warning">Never</span>,
    },
    {
      key: 'balance',
      header: 'Outstanding',
      align: 'right',
      className: 'tabular',
      render: (line) => <span className="font-semibold">{formatMoney(line.balance, currency)}</span>,
    },
  ];

  const hasAreas = areas.isSuccess && allAreas.length === 0;

  return (
    <>
      <PageHeading
        title="Recovery challan"
        description="The round sheet a collector carries: everyone on an area who still owes money, and a blank column for what they collect."
        actions={
          effectiveAreaId !== '' && (
            <div className="flex flex-wrap gap-2">
              <DownloadButton
                path="/recovery/challan/pdf"
                query={{ areaId: effectiveAreaId, download: 'true' }}
                filename="recovery-challan.pdf"
              >
                <Download aria-hidden className="h-4 w-4" />
                Download PDF
              </DownloadButton>
              <Button size="sm" onClick={() => setPrintOpen(true)}>
                <Printer aria-hidden className="h-4 w-4" />
                View &amp; print
              </Button>
            </div>
          )
        }
      />

      <Card className="mb-6">
        <CardHeader
          title="Choose a round"
          description="Pick the day to narrow the list, then the area. Only customers with an outstanding balance appear on the challan."
        />
        <CardBody>
          {areas.isPending ? (
            <LoadingState label="Loading areas…" />
          ) : areas.isError ? (
            <ErrorState message={areas.error.message} onRetry={() => void areas.refetch()} />
          ) : hasAreas ? (
            <EmptyState
              title="No recovery areas yet"
              description="An administrator can add areas under Settings → Reference data, then assign customers to them."
            />
          ) : (
            <div className="flex flex-wrap items-end gap-3">
              <ToolbarField label="Route day">
                {(control) => (
                  <Select
                    {...control}
                    className="h-10 w-48 text-body-sm sm:h-9"
                    value={day}
                    onChange={(event) => setDay(event.target.value as RouteDay | 'all')}
                  >
                    <option value="all">Every day</option>
                    {ROUTE_DAYS.map((value) => (
                      <option key={value} value={value}>
                        {ROUTE_DAY_LABELS[value]}
                      </option>
                    ))}
                  </Select>
                )}
              </ToolbarField>

              <ToolbarField label="Area">
                {(control) => (
                  <Select
                    {...control}
                    className="h-10 w-64 text-body-sm sm:h-9"
                    value={effectiveAreaId}
                    onChange={(event) => setAreaId(event.target.value)}
                  >
                    <option value="">Select an area</option>
                    {visibleAreas.map((area) => (
                      <option key={area.id} value={area.id}>
                        {area.name} · {ROUTE_DAY_LABELS[area.routeDay]}
                      </option>
                    ))}
                  </Select>
                )}
              </ToolbarField>

              {visibleAreas.length === 0 && (
                <p className="pb-2 text-body-sm text-ink-muted">
                  No area is walked on {day === 'all' ? 'any day' : ROUTE_DAY_LABELS[day as RouteDay]}.
                </p>
              )}
            </div>
          )}
        </CardBody>
      </Card>

      {effectiveAreaId === '' ? null : challan.isPending ? (
        <LoadingState label="Building the challan…" />
      ) : challan.isError ? (
        <ErrorState message={challan.error.message} onRetry={() => void challan.refetch()} />
      ) : (
        <>
          <StatGrid className="lg:grid-cols-3">
            <StatTile
              icon={MapPin}
              accent="blue"
              label="Area"
              value={challan.data.area.name}
              /* The booker's name replaces the day when a round has one: the day
                 is already in the card heading below, and who walks the round is
                 the fact this tile has room to add. Unassigned rounds show the
                 day, never an empty or placeholder name. */
              detail={
                challan.data.orderBookerName
                  ? ` · `
                  : ROUTE_DAY_LABELS[challan.data.area.routeDay]
              }
            />
            <StatTile
              icon={Users}
              accent="teal"
              label="Customers to visit"
              value={challan.data.customerCount}
              detail="With an outstanding balance"
              emphasis="secondary"
            />
            <StatTile
              icon={HandCoins}
              accent="rose"
              label="Total outstanding"
              value={formatMoney(challan.data.totalOutstanding, currency)}
              detail="Before this round"
            />
          </StatGrid>

          <Card>
            <CardHeader
              title="Recovery list"
              description={`${challan.data.area.name} · ${ROUTE_DAY_LABELS[challan.data.area.routeDay]} · prepared ${formatDate(challan.data.generatedAt)}`}
              actions={
                <span className="inline-flex items-center gap-1.5 text-caption text-ink-muted">
                  <CalendarDays aria-hidden className="h-3.5 w-3.5" />
                  Balances as of now
                </span>
              }
            />
            <DataTable
              columns={columns}
              rows={challan.data.lines}
              rowKey={(line) => line.customerId}
              density="compact"
              scrollLabel="Recovery list, scrollable"
              empty={{
                title: 'Nothing to collect',
                description: 'No customer on this round has an outstanding balance.',
              }}
            />
          </Card>
        </>
      )}

      {selectedArea && (
        <RecoveryChallanDialog
          open={printOpen}
          onClose={() => setPrintOpen(false)}
          areaId={selectedArea.id}
          areaName={selectedArea.name}
        />
      )}
    </>
  );
}
