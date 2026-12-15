/**
 * What the `cf-cache-status` answers of the same picture say about Cloudflare's cache.
 *
 * Browsers fetch pictures straight from the media domain, so how many requests reach
 * R2 depends on whether Cloudflare answers them from its own cache first. R2 counts
 * only the requests that reach it. This reads the header the way Cloudflare documents
 * it (HIT: found in its cache; MISS: eligible but not there yet; DYNAMIC: not treated
 * as cacheable; BYPASS: told not to keep it), for `storage:check` to report.
 *
 * Cloudflare's pricing page does not say in so many words that a cache hit is not
 * billed; that follows from a billed operation being a request to R2. The check shows
 * the half that can be measured: that the later requests were answered by the cache.
 */

export interface EdgeCacheVerdict {
  outcome: 'PASS' | 'WARN';
  detail: string;
}

/** `statuses` holds one entry per request, in order: the header's value, or null when it was absent. */
export function judgeEdgeCache(statuses: readonly (string | null)[]): EdgeCacheVerdict {
  const seen = statuses.map((status) => status?.trim().toUpperCase() || null);

  const hit = seen.findIndex((status) => status === 'HIT');
  if (hit !== -1) {
    return {
      outcome: 'PASS',
      detail:
        `request ${hit + 1} was answered from Cloudflare's cache, so repeats like it do not reach R2. ` +
        'Each Cloudflare location keeps its own copy, so the first picture request from every new location still reaches R2 once.',
    };
  }

  const answered = seen.filter((status) => status !== null);
  if (seen.length === 0) {
    return { outcome: 'WARN', detail: 'no answers could be read, so the cache could not be checked.' };
  }
  if (answered.length === 0) {
    return {
      outcome: 'WARN',
      detail:
        'the answers carry no cf-cache-status header, so they do not pass through Cloudflare\'s cache. ' +
        'An r2.dev address is rate limited and never cached, and a domain that is not proxied through Cloudflare is not either: ' +
        'connect a custom domain to the bucket (Bucket > Settings > Custom Domains) and use it as R2_PUBLIC_URL. ' +
        'Until then every picture request reaches R2 and is counted.',
    };
  }

  const last = answered[answered.length - 1];
  if (last === 'DYNAMIC') {
    return {
      outcome: 'WARN',
      detail:
        'Cloudflare says DYNAMIC: it does not treat the picture as cacheable, so every request reaches R2 and is counted. ' +
        'Add a Cache Rule for the media hostname set to "Eligible for cache" with the edge TTL taken from the origin\'s Cache-Control.',
    };
  }
  if (last === 'BYPASS') {
    return {
      outcome: 'WARN',
      detail:
        'Cloudflare says BYPASS: it was told not to keep the picture (a Cache Rule set to bypass, a no-store or private Cache-Control, or a cookie), ' +
        'so every request reaches R2 and is counted.',
    };
  }
  return {
    outcome: 'WARN',
    detail:
      `the picture was never answered from the cache (${answered.join(', ')}), so every request reached R2 and was counted. ` +
      'Check the Cache Rules for the media hostname, and run the check again in a minute in case the first copy was still being stored.',
  };
}
