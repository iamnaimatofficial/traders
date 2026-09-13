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
import { cn } from '@/lib/cn';
import { formatDate, formatMoney } from '@/lib/format';
import { ledgerPath } from '@/features/payments/ledger-page';
import {
  ROUTE_DAYS,
  ROUTE_DAY_LABELS,
  activeRecoveryAreasQueryKey,
  challanParams,
  fetchActiveRecoveryAreas,
  fetchRecoveryChallan,
  recoveryChallanQueryKey,
} from './recovery.api';
import type { RecoveryArea, RecoveryChallanLine, RecoveryChallanSheet, RouteDay } from './recovery.api';
import { RecoveryChallanDialog } from './recovery-challan-dialog';

/**
 * Recovery challan.
 *
 * Pick the rounds, see who on them still owes money, then print the sheets the
 * collectors carry. Any number of rounds at once: one, every round on a day, a
 * few days, or the whole week — because that is how they are handed out. A
 * manager prints Tuesday in one go and gives each collector their page.
 *
 * Selecting nothing means everything. That is the deliberate default: the
 * commonest job is "print them all", and it should not require seven clicks.
 *
 * Every figure comes from the server already calculated. Nothing here sums a
 * balance or works out who owes what — that has one derivation, and it is not
 * in the browser.
 */

/** A toggle in a set. Used for both the day row and the area row. */
function Chip({
  label,
  detail,
  pressed,
  onClick,
}: {
  label: string;
  detail?: string;
  pressed: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-body-sm transition',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1',
        pressed
          ? 'border-transparent bg-brand text-brand-foreground'
          : 'border-line bg-surface text-ink-muted hover:border-ink-subtle hover:text-ink',
      )}
    >
      {label}
      {detail && <span className={cn('text-caption', pressed ? 'opacity-80' : 'text-ink-subtle')}>{detail}</span>}
    </button>
  );
}

/** One round's table, with its own heading and totals. */
function SheetCard({ sheet, currency, generatedAt }: { sheet: RecoveryChallanSheet; currency: string; generatedAt: string }) {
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

  const description = [
    ROUTE_DAY_LABELS[sheet.area.routeDay],
    // Plural when the round is shared, which is ordinary — a split street is
    // one area with two bookers. Omitted entirely when nobody is assigned.
    sheet.orderBookerNames.length > 0 ? sheet.orderBookerNames.join(', ') : null,
    `${sheet.customerCount} to visit`,
    `${formatMoney(sheet.totalOutstanding, currency)} outstanding`,
    `prepared ${formatDate(generatedAt)}`,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <Card className="mb-6">
      <CardHeader
        title={sheet.area.name}
        description={description}
        actions={
          <span className="inline-flex items-center gap-1.5 text-caption text-ink-muted">
            <CalendarDays aria-hidden className="h-3.5 w-3.5" />
            Balances as of now
          </span>
        }
      />
      <DataTable
        columns={columns}
        rows={sheet.lines}
        rowKey={(line) => line.customerId}
        density="compact"
        scrollLabel={`${sheet.area.name} recovery list, scrollable`}
        empty={{
          title: 'Nothing to collect',
          description: 'No customer on this round has an outstanding balance.',
        }}
      />
    </Card>
  );
}

export function RecoveryPage() {
  const [days, setDays] = useState<RouteDay[]>([]);
  const [areaIds, setAreaIds] = useState<string[]>([]);
  const [printOpen, setPrintOpen] = useState(false);

  const areas = useQuery({
    queryKey: activeRecoveryAreasQueryKey,
    queryFn: ({ signal }) => fetchActiveRecoveryAreas(signal),
    staleTime: 5 * 60_000,
  });

  const allAreas = useMemo(() => areas.data ?? [], [areas.data]);

  // The day row narrows which areas can be picked at all, so the two filters
  // can never contradict each other on screen — choose Tuesday and only
  // Tuesday's rounds are offered.
  const eligible = useMemo(
    () => (days.length === 0 ? allAreas : allAreas.filter((area) => days.includes(area.routeDay))),
    [allAreas, days],
  );

  // An area picked before the day row changed under it must not stay in the
  // request, or the server would be asked for a round the screen no longer
  // offers and answer with nothing.
  const selectedAreaIds = useMemo(
    () => areaIds.filter((id) => eligible.some((area) => area.id === id)),
    [areaIds, eligible],
  );

  const selection = useMemo(
    () => ({ routeDays: days, areaIds: selectedAreaIds }),
    [days, selectedAreaIds],
  );

  const challan = useQuery({
    queryKey: recoveryChallanQueryKey(selection),
    queryFn: ({ signal }) => fetchRecoveryChallan(selection, signal),
    enabled: areas.isSuccess,
  });

  const currency = challan.data?.business.currency ?? 'PKR';
  const sheets = challan.data?.sheets ?? [];

  const toggleDay = (day: RouteDay) =>
    setDays((current) => (current.includes(day) ? current.filter((value) => value !== day) : [...current, day]));

  const toggleArea = (area: RecoveryArea) =>
    setAreaIds((current) =>
      current.includes(area.id) ? current.filter((value) => value !== area.id) : [...current, area.id],
    );

  const noAreasAtAll = areas.isSuccess && allAreas.length === 0;
  const canPrint = challan.isSuccess && sheets.length > 0;

  // What the selection amounts to, in the words someone would use for it.
  const scopeLabel =
    selectedAreaIds.length > 0
      ? `${selectedAreaIds.length} round${selectedAreaIds.length === 1 ? '' : 's'}`
      : days.length === 0
        ? 'Every round'
        : days.length === 1
          ? `Every round on ${ROUTE_DAY_LABELS[days[0] as RouteDay]}`
          : `Every round on ${days.length} days`;

  return (
    <>
      <PageHeading
        title="Recovery challan"
        description="The round sheets collectors carry: everyone who still owes money, and blank columns for what is collected and signed for."
        actions={
          canPrint && (
            <div className="flex flex-wrap gap-2">
              <DownloadButton
                path="/recovery/challan/pdf"
                query={challanParams(selection)}
                filename={challan.data?.filename ?? 'recovery-challan.pdf'}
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
          title="Choose the rounds"
          description="Pick nothing to get every round. Pick days to narrow to those days, and rounds to pick exactly which ones."
        />
        <CardBody>
          {areas.isPending ? (
            <LoadingState label="Loading areas…" />
          ) : areas.isError ? (
            <ErrorState message={areas.error.message} onRetry={() => void areas.refetch()} />
          ) : noAreasAtAll ? (
            <EmptyState
              title="No recovery areas yet"
              description="An administrator can add areas under Settings → Reference data, then assign customers to them."
            />
          ) : (
            <div className="grid gap-4">
              <fieldset className="grid gap-2">
                <legend className="text-caption font-medium text-ink-muted">Route days</legend>
                <div className="flex flex-wrap gap-2">
                  <Chip label="Every day" pressed={days.length === 0} onClick={() => setDays([])} />
                  {ROUTE_DAYS.map((day) => (
                    <Chip
                      key={day}
                      label={ROUTE_DAY_LABELS[day]}
                      pressed={days.includes(day)}
                      onClick={() => toggleDay(day)}
                    />
                  ))}
                </div>
              </fieldset>

              <fieldset className="grid gap-2">
                <legend className="text-caption font-medium text-ink-muted">Rounds</legend>
                {eligible.length === 0 ? (
                  <p className="text-body-sm text-ink-muted">No round is walked on the days chosen.</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <Chip
                      label={days.length === 0 ? 'All rounds' : 'All rounds on these days'}
                      pressed={selectedAreaIds.length === 0}
                      onClick={() => setAreaIds([])}
                    />
                    {eligible.map((area) => (
                      <Chip
                        key={area.id}
                        label={area.name}
                        detail={ROUTE_DAY_LABELS[area.routeDay]}
                        pressed={selectedAreaIds.includes(area.id)}
                        onClick={() => toggleArea(area)}
                      />
                    ))}
                  </div>
                )}
              </fieldset>
            </div>
          )}
        </CardBody>
      </Card>

      {noAreasAtAll ? null : challan.isPending ? (
        <LoadingState label="Building the challan…" />
      ) : challan.isError ? (
        <ErrorState message={challan.error.message} onRetry={() => void challan.refetch()} />
      ) : (
        <>
          <StatGrid className="lg:grid-cols-3">
            <StatTile icon={MapPin} accent="blue" label="Rounds" value={sheets.length} detail={scopeLabel} />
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
              detail="Across every round selected"
            />
          </StatGrid>

          {sheets.length === 0 ? (
            <EmptyState
              title="No round matches this selection"
              description="Every round on the days chosen has been retired, or the rounds picked are not walked on those days."
            />
          ) : (
            sheets.map((sheet) => (
              <SheetCard
                key={sheet.area.id}
                sheet={sheet}
                currency={currency}
                generatedAt={challan.data.generatedAt}
              />
            ))
          )}
        </>
      )}

      <RecoveryChallanDialog
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        selection={selection}
        scopeLabel={scopeLabel}
      />
    </>
  );
}
