import { Suspense, lazy, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Callout } from '@/components/ui/callout';
import { Card, CardHeader } from '@/components/ui/card';
import { LoadingState } from '@/components/ui/states';
import { MapGuard } from '@/features/staff-map/map-guard';
import { fetchStaffDay, staffDayQueryKey } from '@/features/staff-map/staff-map.api';
import { StaffDayView } from '@/features/staff-map/staff-day-view';
import { dateIn, pinsOfDay, routeLines } from '@/features/staff-map/staff-words';
import { fromIsoDate, toIsoDate } from '@/lib/date-ranges';
import { useTheme } from '@/lib/theme';

const MapCanvas = lazy(() => import('@/features/staff-map/map-canvas'));

const PADDING = { top: 44, bottom: 44, left: 44, right: 44 };

function shiftDay(date: string, days: number): string {
  const day = fromIsoDate(date) ?? new Date();
  return toIsoDate(new Date(day.getFullYear(), day.getMonth(), day.getDate() + days));
}

/** One person's day on the map, as the staff map shows it, inside their profile. */
export function DayOnMap({
  userId,
  name,
  startDate,
  currency,
  timeZone,
}: {
  userId: string;
  name: string;
  /** The day shown first: the last day of the period the profile is read over. */
  startDate: string;
  currency: string;
  timeZone: string | undefined;
}) {
  const { resolved: theme } = useTheme();
  const [date, setDate] = useState(startDate);
  const [noMap, setNoMap] = useState(false);
  const today = dateIn(timeZone, new Date().toISOString());

  const day = useQuery({
    queryKey: staffDayQueryKey(userId, date),
    queryFn: ({ signal }) => fetchStaffDay(userId, date, signal),
  });
  const { pins, lines } = useMemo(
    () => (day.data ? { pins: pinsOfDay(day.data), lines: routeLines(day.data) } : { pins: [], lines: [] }),
    [day.data],
  );

  return (
    <Card className="overflow-hidden">
      <CardHeader title="On the map" description="Where they went, whom they called on and what they booked." />
      <div className="grid lg:grid-cols-[minmax(0,1fr)_23rem]">
        {/* `isolate`: the map's own layers stay under the rest of the page. */}
        <div className="relative isolate h-80 bg-surface-sunken lg:h-[30rem]">
          {noMap ? (
            <Callout tone="warning" size="md" className="m-4">
              The map cannot be shown right now. The list still has the whole day.
            </Callout>
          ) : (
            <MapGuard onFail={() => setNoMap(true)}>
              <Suspense fallback={<LoadingState label="Loading the map…" />}>
                <MapCanvas
                  pins={pins}
                  lines={lines}
                  view={`${userId}|${date}|${day.data ? '' : 'loading'}`}
                  theme={theme}
                  padding={PADDING}
                  onFail={() => setNoMap(true)}
                />
              </Suspense>
            </MapGuard>
          )}
        </div>
        <div className="max-h-[30rem] overflow-y-auto border-t border-line lg:border-l lg:border-t-0">
          <StaffDayView
            name={name}
            query={day}
            date={date}
            today={today}
            currency={currency}
            timeZone={timeZone}
            onStep={(days) => setDate(shiftDay(date, days))}
          />
        </div>
      </div>
    </Card>
  );
}
