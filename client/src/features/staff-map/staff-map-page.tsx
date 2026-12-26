import { Component, Suspense, lazy, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { Callout } from '@/components/ui/callout';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { cn } from '@/lib/cn';
import { fromIsoDate, toIsoDate } from '@/lib/date-ranges';
import { initials } from '@/lib/format';
import { useTheme } from '@/lib/theme';
import { useMediaQuery } from '@/lib/use-media-query';
import type { MapPin } from './map-canvas';
import { StaffDayView } from './staff-day-view';
import { StaffFigures } from './staff-figures';
import { StaffList } from './staff-list';
import { fetchStaffBoard, fetchStaffDay, staffBoardQueryKey, staffDayQueryKey } from './staff-map.api';
import type { StaffBoard, StaffDay } from './staff-map.api';
import { STATE_TONE, routeLines, stateText } from './staff-words';

const MapCanvas = lazy(() => import('./map-canvas'));

/** The map's files are fetched only here. When they cannot be, the list must stay. */
class MapGuard extends Component<{ onFail: () => void; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch() {
    this.props.onFail();
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

const REFRESH_MS = 30_000;
const NO_LINES: [number, number][][] = [];
/** On a phone the figures float over the top of the map and the list over its foot. */
const PADDING = {
  wide: { top: 56, bottom: 56, left: 56, right: 56 },
  phone: { top: 110, bottom: 250, left: 44, right: 44 },
};

function shiftDay(date: string, days: number): string {
  const day = fromIsoDate(date) ?? new Date();
  return toIsoDate(new Date(day.getFullYear(), day.getMonth(), day.getDate() + days));
}

function pinsOf(board: StaffBoard, timeZone: string | undefined, onPick: (userId: string) => void): MapPin[] {
  return board.staff.flatMap((person) => {
    const { userId, name, state, last } = person;
    const title = `${name}, ${stateText(person, board.serverTime, timeZone)}`;
    return last
      ? [{ id: userId, latitude: last.latitude, longitude: last.longitude, label: initials(name), title, tone: STATE_TONE[state], large: true, onPick: () => onPick(userId) }]
      : [];
  });
}

function pinsOfDay(day: StaffDay): MapPin[] {
  return [
    ...day.visits.flatMap(({ id, customer, position }, index) =>
      position ? [{ id, ...position, label: String(index + 1), title: customer.name, tone: 'violet' as const }] : [],
    ),
    ...day.orders.flatMap(({ id, number, customerName, position }) =>
      position ? [{ id, ...position, label: 'O', title: `${number}, ${customerName}`, tone: 'info' as const, beside: true }] : [],
    ),
  ];
}

/**
 * Where every order booker is, on one map.
 *
 * The person and the day being looked at live in the address, so a reload or a
 * shared link opens the same view. The list says everything the map does: with
 * no internet for the map, or a browser that cannot draw it, nothing is lost but
 * the picture.
 */
export function StaffMapPage() {
  const [params, setParams] = useSearchParams();
  const wide = useMediaQuery('(min-width: 1024px)');
  const { resolved: theme } = useTheme();
  const [noMap, setNoMap] = useState(false);
  const [raised, setRaised] = useState(false);

  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    staleTime: 5 * 60_000,
  });
  const board = useQuery({
    queryKey: staffBoardQueryKey,
    queryFn: ({ signal }) => fetchStaffBoard(signal),
    refetchInterval: REFRESH_MS,
  });
  const currency = business.data?.currency ?? 'PKR';
  const timeZone = business.data?.timezone;

  const today = board.data?.date;
  const chosen = params.get('staff');
  const date = params.get('date') ?? today;
  const isToday = date === today;
  const day = useQuery({
    queryKey: staffDayQueryKey(chosen ?? '', date ?? ''),
    queryFn: ({ signal }) => fetchStaffDay(chosen ?? '', date ?? '', signal),
    enabled: Boolean(chosen && date),
    refetchInterval: isToday ? REFRESH_MS : false,
  });

  const { pins, lines } = useMemo(() => {
    const pick = (userId: string) => {
      setParams({ staff: userId });
      setRaised(false);
    };
    const everybody = board.data ? pinsOf(board.data, timeZone, pick) : [];
    if (!chosen) return { pins: everybody, lines: NO_LINES };
    return {
      pins: [...(isToday ? everybody.filter(({ id }) => id === chosen) : []), ...(day.data ? pinsOfDay(day.data) : [])],
      lines: day.data ? routeLines(day.data) : NO_LINES,
    };
  }, [board.data, chosen, day.data, isToday, setParams, timeZone]);

  if (board.isError && !board.data) {
    return <ErrorState message={board.error.message} onRetry={() => void board.refetch()} />;
  }
  if (!board.data || !date) return <LoadingState label="Finding your staff…" />;

  // What is on the map, but not where: a refresh moves the pins and leaves the map still.
  const view = `${chosen ?? 'all'}|${chosen ? date : ''}|${chosen && !day.data ? 'loading' : ''}|${pins.length > 0}|${wide}`;
  const person = board.data.staff.find(({ userId }) => userId === chosen);
  const step = (days: 1 | -1) => {
    const next = shiftDay(date, days);
    setParams(next === today ? { staff: chosen ?? '' } : { staff: chosen ?? '', date: next });
  };
  const { working } = board.data.totals;

  return (
    <div
      data-fill-screen
      className="relative -mx-4 -my-3 flex min-h-[28rem] flex-1 overflow-hidden md:-mx-8 lg:mx-0 lg:my-0 lg:gap-4"
    >
      <h1 className="sr-only">Staff map</h1>

      {/* `isolate`: the map's own layers stay under what floats over it. On a phone its
          buttons and its credit line sit above the list, not behind it. */}
      <div className="absolute inset-0 isolate bg-surface-sunken max-lg:[&_.maplibregl-ctrl-bottom-right]:bottom-56 lg:relative lg:inset-auto lg:order-2 lg:min-w-0 lg:flex-1 lg:overflow-hidden lg:rounded-panel lg:border lg:border-line">
        {noMap ? (
          <div className="px-4 pt-28 lg:pt-4">
            <Callout tone="warning" size="md">
              The map cannot be shown right now. The list still has everybody. Reload the page to try the map again.
            </Callout>
          </div>
        ) : (
          <MapGuard onFail={() => setNoMap(true)}>
            <Suspense fallback={<LoadingState label="Loading the map…" className="pt-28 lg:pt-10" />}>
              <MapCanvas
                pins={pins}
                lines={lines}
                view={view}
                theme={theme}
                padding={wide ? PADDING.wide : PADDING.phone}
                onFail={() => setNoMap(true)}
              />
            </Suspense>
          </MapGuard>
        )}
      </div>

      <div className="pointer-events-none absolute inset-0 flex flex-col justify-between lg:pointer-events-auto lg:static lg:order-1 lg:w-[23rem] lg:shrink-0 lg:justify-start lg:gap-3">
        <StaffFigures
          totals={board.data.totals}
          currency={currency}
          className={cn(
            'pointer-events-auto flex gap-2 overflow-x-auto px-4 py-3 [scrollbar-width:none] lg:grid lg:grid-cols-2 lg:overflow-visible lg:p-0',
            // On a phone, one person's day needs the room.
            chosen && 'max-lg:hidden',
          )}
        />
        <div
          className={cn(
            'pointer-events-auto mt-auto flex flex-col overflow-hidden rounded-t-2xl border-t border-line bg-surface shadow-2xl',
            'lg:mt-0 lg:max-h-none lg:min-h-0 lg:flex-1 lg:rounded-panel lg:border lg:shadow-panel',
            raised ? 'max-h-[78%]' : 'max-h-[14rem]',
          )}
        >
          <button
            type="button"
            aria-expanded={raised}
            onClick={() => setRaised(!raised)}
            className="flex min-h-[2.75rem] shrink-0 items-center justify-between gap-2 px-4 text-body font-semibold text-ink lg:hidden"
          >
            {working === 0 ? 'Nobody is at work now' : `${working} of ${board.data.staff.length} at work`}
            {raised ? <ChevronDown aria-hidden className="h-5 w-5" /> : <ChevronUp aria-hidden className="h-5 w-5" />}
          </button>
          {board.isError && (
            <Callout tone="warning" className="mx-4 mb-2">
              Not up to date: the POS is not answering.
            </Callout>
          )}
          <div className="slim-scroll min-h-0 flex-1 overflow-y-auto">
            {chosen ? (
              <StaffDayView
                name={person?.name}
                query={day}
                date={date}
                today={today ?? date}
                currency={currency}
                timeZone={timeZone}
                onBack={() => setParams({})}
                onStep={step}
              />
            ) : (
              <StaffList
                board={board.data}
                currency={currency}
                timeZone={timeZone}
                onPick={(userId) => {
                  setParams({ staff: userId });
                  setRaised(false);
                }}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
