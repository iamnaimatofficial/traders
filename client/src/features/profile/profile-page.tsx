import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Card, CardBody } from '@/components/ui/card';
import { PersonAvatar } from '@/components/ui/person-avatar';
import { QuickRangeBar } from '@/components/ui/quick-range-bar';
import { StatGrid, StatTile } from '@/components/ui/stat-tile';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { useSession } from '@/features/auth/session';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { formatDate, formatMoney } from '@/lib/format';
import { DayOnMap } from './day-on-map';
import { PictureButtons } from './picture-buttons';
import { fetchProfile, profileQueryKey } from './profile.api';
import type { Profile, WorkTotal } from './profile.api';
import { RecentWork } from './recent-work';

const CHIPS = ['Today', 'Yesterday', 'This week', 'This month', 'Last month'];

/**
 * One person and what they have been working on: their own, or — for someone who
 * manages users — anybody's. The server decides what of it may be seen.
 */
export function ProfilePage() {
  const { user } = useSession();
  const { id = user?.id ?? '' } = useParams();
  const own = id === user?.id;
  // Null until a period is picked: the server then answers for the shop's today, which
  // a browser in another timezone would get wrong.
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const asked = range ?? { from: '', to: '' };

  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    staleTime: 5 * 60_000,
  });
  const profile = useQuery({
    queryKey: profileQueryKey(id, asked.from, asked.to),
    queryFn: ({ signal }) => fetchProfile(id, asked, signal),
    enabled: Boolean(id),
    placeholderData: keepPreviousData,
  });

  if (profile.isError && !profile.data) {
    return <ErrorState message={profile.error.message} onRetry={() => void profile.refetch()} />;
  }
  // The period's placeholder is kept while the next loads, but never another person's.
  if (!profile.data || profile.data.person.id !== id) return <LoadingState label="Loading the profile…" />;

  const { person, recent, map, from, to } = profile.data;
  const currency = business.data?.currency ?? 'PKR';
  // Your own comes from the session, which changes the moment you upload.
  const picturePath = own ? (user?.picturePath ?? null) : person.picturePath;

  return (
    <div className="space-y-6">
      <Card>
        <CardBody className="flex flex-wrap items-center gap-4">
          <PersonAvatar name={person.name} picturePath={picturePath} className="h-20 w-20 bg-info-surface text-h2 text-info" />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-h2 font-bold text-ink">{person.name}</h1>
            <p className="text-body font-medium text-ink-muted">{person.roleName}</p>
            <p className="truncate text-body-sm text-ink-muted">{[person.phone, person.email].filter(Boolean).join(' · ')}</p>
            <p className="text-caption text-ink-muted">Joined {formatDate(person.joiningDate)}</p>
          </div>
          {own && business.data?.uploadsEnabled && <PictureButtons hasPicture={Boolean(picturePath)} />}
        </CardBody>
      </Card>

      <QuickRangeBar
        from={range?.from ?? from}
        to={range?.to ?? to}
        chips={CHIPS}
        hideReset
        // Nothing chosen means today: a profile is never read over all time.
        onChange={(next) => setRange(next.from || next.to ? next : null)}
      />

      <Figures profile={profile.data} currency={currency} />

      <RecentWork entries={recent} currency={currency} timeZone={business.data?.timezone} />

      {map && (
        <DayOnMap key={`${person.id}-${from}-${to}`} userId={person.id} name={person.name} startDate={to} currency={currency} timeZone={business.data?.timezone} />
      )}
    </div>
  );
}

const counted = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

function Figures({ profile, currency }: { profile: Profile; currency: string }) {
  const { sales, received, orders, visits, expenses } = profile;
  const money = (label: string, figure: WorkTotal | null, one: string, many: string, besides = '') =>
    figure && <StatTile key={label} label={label} value={formatMoney(figure.total, currency)} detail={counted(figure.count, one, many) + besides} />;
  const shops = visits === null ? '' : counted(visits, 'shop visit', 'shop visits');

  const tiles = [
    money('Sales', sales, 'invoice', 'invoices'),
    money('Money received', received, 'receipt', 'receipts'),
    // Visits ride beside the orders: four figures make one row, five would not.
    money('Orders booked', orders, 'order', 'orders', shops && `, ${shops}`),
    !orders && visits !== null && <StatTile key="visits" label="Shop visits" value={String(visits)} />,
    money('Expenses', expenses, 'entry', 'entries'),
  ].filter(Boolean);

  if (tiles.length === 0) return <p className="text-body text-ink-muted">Your role does not open this person's work.</p>;
  return <StatGrid className="mb-0">{tiles}</StatGrid>;
}
