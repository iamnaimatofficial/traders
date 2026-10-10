import { useQuery } from '@tanstack/react-query';
import { activeRecoveryAreasQueryKey, fetchActiveRecoveryAreas } from './recovery.api';

/**
 * The words for a route filter, for a caption saying what a set of figures covers.
 *
 * Reads the same cached list `RouteFilter` does, so naming the route costs no
 * request. `null` for "all routes" — that is the absence of a scope, not a part
 * of it, and a caption full of "All …" reads as noise.
 */
export function useRouteLabel(areaId: string): string | null {
  const areas = useQuery({
    queryKey: activeRecoveryAreasQueryKey,
    queryFn: ({ signal }) => fetchActiveRecoveryAreas(signal),
    staleTime: 5 * 60_000,
  });

  if (areaId === 'all') return null;
  if (areaId === 'none') return 'No route assigned';
  return areas.data?.find((area) => area.id === areaId)?.name ?? null;
}
