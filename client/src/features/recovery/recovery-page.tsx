import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, Download, HandCoins, Printer, Route } from 'lucide-react';
import { PageHeading } from '@/components/app-shell';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { DownloadButton } from '@/components/ui/download-button';
import { WhatsAppShareButton } from '@/components/ui/whatsapp-share-button';
import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { KpiBand, KpiCard } from '@/components/ui/kpi-card';
import { MoneyText } from '@/components/ui/money-text';
import { cn } from '@/lib/cn';
import { formatDateNumeric, formatMoney } from '@/lib/format';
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
 * booker's whole week, or everything — because that is how they are handed
 * out. A manager prints Tuesday in one go and gives each collector their page.
 *
 * Selecting nothing means everything. That is the deliberate default: the
 * commonest job is "print them all", and it should not require seven clicks.
 *
 * A round with nobody owing is reported but not printed. It is named here in
 * one line so the operator knows it was looked at; the printer skips it,
 * because a sheet with no rows is paper nobody carries anywhere.
 *
 * Every figure comes from the server already calculated. Nothing here sums a
 * balance or works out who owes what — that has one derivation, and it is not
 * in the browser.
 */

/**
 * A toggle in a set. Used for the day row, the booker row and the round row.
 *
 * The pressed fill is the brand colour, and its text must be the brand *ink*
 * — the token defined to sit on that fill in both themes. An earlier version
 * named a token that did not exist, so the button inherited the page's text
 * colour: white on a near-white fill in the dark theme, and the pressed chips
 * read as blank pills.
 */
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
          ? 'border-transparent bg-brand text-brand-ink'
          : 'border-line bg-surface text-ink-muted hover:border-ink-subtle hover:text-ink',
      )}
    >
      {label}
      {detail && <span className={cn('text-caption', pressed ? 'text-brand-ink/70' : 'text-ink-subtle')}>{detail}</span>}
    </button>
  );
}

/** A labelled row of chips. */
function ChipRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <fieldset className="grid grid-cols-1 gap-2">
      <legend className="text-caption font-medium text-ink-muted">{label}</legend>
      <div className="flex flex-wrap gap-2">{children}</div>
    </fieldset>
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
      // Wraps freely: a long address is the thing the collector most needs to
      // read in full, and clipping it would send them to the wrong door.
      className: 'whitespace-normal break-words',
      render: (line) => line.address ?? <span className="text-ink-muted">—</span>,
    },
    {
      key: 'lastSale',
      header: 'Last sale',
      priority: 2,
      className: 'whitespace-nowrap tabular',
      // A dash, not "Never": a customer can owe a balance carried in from older
      // books and have no sale here, and "Never" would claim they never bought.
      render: (line) =>
        line.lastSaleAt ? formatDateNumeric(line.lastSaleAt) : <span className="text-ink-muted">—</span>,
    },
    {
      key: 'lastPayment',
      header: 'Last payment',
      priority: 2,
      className: 'whitespace-nowrap tabular',
      // "Never" rather than a dash: it is the most useful thing on the row for
      // deciding how hard to press, and a blank reads as missing data.
      render: (line) =>
        line.lastPaymentAt ? formatDateNumeric(line.lastPaymentAt) : <span className="text-warning">Never</span>,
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
    `prepared ${formatDateNumeric(generatedAt)}`,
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

const listNames = (sheets: RecoveryChallanSheet[]) => sheets.map((sheet) => sheet.area.name).join(', ');

export function RecoveryPage() {
  const [days, setDays] = useState<RouteDay[]>([]);
  const [bookerId, setBookerId] = useState<string | null>(null);
  const [areaIds, setAreaIds] = useState<string[]>([]);
  const [printOpen, setPrintOpen] = useState(false);

  const areas = useQuery({
    queryKey: activeRecoveryAreasQueryKey,
    queryFn: ({ signal }) => fetchActiveRecoveryAreas(signal),
    staleTime: 5 * 60_000,
  });

  const allAreas = useMemo(() => areas.data ?? [], [areas.data]);

  // The bookers on offer are read off the rounds themselves rather than from
  // the users list. That list needs a permission most people who print
  // challans do not hold, and the rounds already say who works them.
  const bookers = useMemo(() => {
    const byId = new Map<string, string>();
    for (const area of allAreas) for (const booker of area.bookers) byId.set(booker.id, booker.name);
    return [...byId]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [allAreas]);
  const bookerName = bookers.find((booker) => booker.id === bookerId)?.name ?? null;

  // The day and booker rows narrow which rounds can be picked at all, so the
  // filters can never contradict each other on screen — choose Tuesday and
  // Imran, and only Imran's Tuesday rounds are offered.
  const eligible = useMemo(
    () =>
      allAreas.filter(
        (area) =>
          (days.length === 0 || days.includes(area.routeDay)) &&
          (bookerId === null || area.bookers.some((booker) => booker.id === bookerId)),
      ),
    [allAreas, days, bookerId],
  );

  // A round picked before the rows above changed under it must not stay in the
  // request, or the server would be asked for a round the screen no longer
  // offers and answer with nothing.
  const selectedAreaIds = useMemo(
    () => areaIds.filter((id) => eligible.some((area) => area.id === id)),
    [areaIds, eligible],
  );

  const selection = useMemo(
    () => ({ routeDays: days, areaIds: selectedAreaIds, orderBookerId: bookerId }),
    [days, selectedAreaIds, bookerId],
  );

  const challan = useQuery({
    queryKey: recoveryChallanQueryKey(selection),
    queryFn: ({ signal }) => fetchRecoveryChallan(selection, signal),
    enabled: areas.isSuccess,
  });

  const currency = challan.data?.business.currency ?? 'PKR';
  const sheets = useMemo(() => challan.data?.sheets ?? [], [challan.data]);
  // What gets printed, and what is only mentioned.
  const printable = useMemo(() => sheets.filter((sheet) => sheet.lines.length > 0), [sheets]);
  const empty = useMemo(() => sheets.filter((sheet) => sheet.lines.length === 0), [sheets]);

  const toggleDay = (day: RouteDay) =>
    setDays((current) => (current.includes(day) ? current.filter((value) => value !== day) : [...current, day]));

  const toggleArea = (area: RecoveryArea) =>
    setAreaIds((current) =>
      current.includes(area.id) ? current.filter((value) => value !== area.id) : [...current, area.id],
    );

  const noAreasAtAll = areas.isSuccess && allAreas.length === 0;
  const canPrint = challan.isSuccess && printable.length > 0;

  // What the selection amounts to, in the words someone would use for it.
  const scopeLabel =
    selectedAreaIds.length > 0
      ? `${selectedAreaIds.length} round${selectedAreaIds.length === 1 ? '' : 's'}`
      : [
          bookerName ? `${bookerName}’s rounds` : 'Every round',
          days.length === 1 ? `on ${ROUTE_DAY_LABELS[days[0] as RouteDay]}` : days.length > 1 ? `on ${days.length} days` : null,
        ]
          .filter(Boolean)
          .join(' ');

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
              <WhatsAppShareButton
                path="/recovery/challan/pdf"
                query={challanParams(selection)}
                filename={challan.data?.filename ?? 'recovery-challan.pdf'}
                title="Recovery challan"
                text={`Recovery challan — ${scopeLabel}`}
              />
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
          description="Pick nothing to get every round. Pick days or a booker to narrow, and rounds to choose exactly which ones."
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
            <div className="grid grid-cols-1 gap-4">
              <ChipRow label="Route days">
                <Chip label="Every day" pressed={days.length === 0} onClick={() => setDays([])} />
                {ROUTE_DAYS.map((day) => (
                  <Chip
                    key={day}
                    label={ROUTE_DAY_LABELS[day]}
                    pressed={days.includes(day)}
                    onClick={() => toggleDay(day)}
                  />
                ))}
              </ChipRow>

              {/* Only when somebody has been assigned a round. A row with one
                  "Any booker" chip and nothing else is a question with no
                  answers, and it is not worth the space. */}
              {bookers.length > 0 && (
                <ChipRow label="Order booker">
                  <Chip label="Any booker" pressed={bookerId === null} onClick={() => setBookerId(null)} />
                  {bookers.map((booker) => (
                    <Chip
                      key={booker.id}
                      label={booker.name}
                      pressed={bookerId === booker.id}
                      onClick={() => setBookerId((current) => (current === booker.id ? null : booker.id))}
                    />
                  ))}
                </ChipRow>
              )}

              <ChipRow label="Rounds">
                {eligible.length === 0 ? (
                  <p className="text-body-sm text-ink-muted">No round matches the days and booker chosen.</p>
                ) : (
                  <>
                    <Chip
                      label={days.length === 0 && bookerId === null ? 'All rounds' : 'All of these'}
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
                  </>
                )}
              </ChipRow>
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
          <KpiBand label="Challan totals">
            <KpiCard
              icon={Printer}
              tint="indigo"
              label="Rounds to print"
              value={printable.length}
              detail={empty.length > 0 ? `${scopeLabel}, ${empty.length} with nothing to collect` : scopeLabel}
            />
            <KpiCard
              icon={Route}
              tint="indigo"
              label="Customers to visit"
              value={challan.data.customerCount}
              detail="With an outstanding balance"
            />
            <KpiCard
              icon={HandCoins}
              tint="amber"
              label="Total outstanding"
              value={<MoneyText value={challan.data.totalOutstanding} currency={currency} />}
              detail="Across every round selected"
            />
          </KpiBand>

          {sheets.length === 0 ? (
            <EmptyState
              title="No round matches this selection"
              description="Every round on the days chosen has been retired, or the rounds picked are not walked on those days."
            />
          ) : printable.length === 0 ? (
            <EmptyState
              title="Nothing to collect"
              description={`No customer on ${listNames(empty)} has an outstanding balance, so there is no challan to print.`}
            />
          ) : (
            <>
              {empty.length > 0 && (
                <p className="mb-4 text-body-sm text-ink-muted" role="note">
                  Nothing to collect on {listNames(empty)} — {empty.length === 1 ? 'it is' : 'they are'} left out of
                  the challan.
                </p>
              )}
              {printable.map((sheet) => (
                <SheetCard
                  key={sheet.area.id}
                  sheet={sheet}
                  currency={currency}
                  generatedAt={challan.data.generatedAt}
                />
              ))}
            </>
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
