import { useQuery } from '@tanstack/react-query';
import { FilterSelect } from '@/components/ui/toolbar';
import { ROUTE_DAY_LABELS, activeRecoveryAreasQueryKey, fetchActiveRecoveryAreas } from './recovery.api';

/**
 * Narrow a list to one recovery route.
 *
 * `all` leaves it alone and `none` finds what no route covers — the bucket a
 * collector reconciles once the rounds are done. Anything else is a route id.
 *
 * One component rather than a select hand-written on each screen: the sales
 * list, the payment log and the credits list all offer exactly this, the labels
 * have to read the same on all of them, and the options come from one cached
 * query rather than one per screen.
 *
 * If the routes cannot be loaded the control hides itself. A filter offering only
 * "All routes" and "No route assigned" would be a filter that quietly lies about
 * what routes exist, and an absent one is more honest.
 */
export function RouteFilter({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  const areas = useQuery({
    queryKey: activeRecoveryAreasQueryKey,
    queryFn: ({ signal }) => fetchActiveRecoveryAreas(signal),
    staleTime: 5 * 60_000,
  });

  if (areas.isError) return null;

  return (
    <FilterSelect label="Filter by route" value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="all">All routes</option>
      {/* The bucket a collector reconciles once the rounds are done. */}
      <option value="none">No route assigned</option>
      {(areas.data ?? []).map((area) => (
        <option key={area.id} value={area.id}>
          {area.name} · {ROUTE_DAY_LABELS[area.routeDay]}
        </option>
      ))}
    </FilterSelect>
  );
}
