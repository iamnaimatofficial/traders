import { describe, expect, it } from 'vitest';
import { judgeEdgeCache } from '../../src/modules/storage/edge-cache.js';

/**
 * What `storage:check` makes of the `cf-cache-status` header Cloudflare puts on each
 * answer. The same picture is asked for several times, in order; a cache that works
 * answers the later ones itself, and only a request that reaches R2 is counted there.
 */

describe('judgeEdgeCache', () => {
  it.each([
    [['MISS', 'HIT'], 2],
    [['HIT'], 1],
    [['MISS', 'MISS', 'HIT'], 3],
    [['miss', 'hit'], 2],
  ])('passes when a later answer came from the cache: %j', (statuses, answer) => {
    const verdict = judgeEdgeCache(statuses);

    expect(verdict.outcome).toBe('PASS');
    expect(verdict.detail).toContain(`request ${answer}`);
  });

  it('warns that nothing sits in front of the bucket when no answer carries the header', () => {
    const verdict = judgeEdgeCache([null, null, null]);

    expect(verdict.outcome).toBe('WARN');
    expect(verdict.detail).toMatch(/r2\.dev/);
    expect(verdict.detail).toMatch(/custom domain/i);
  });

  it('warns that Cloudflare did not treat the picture as cacheable when it says DYNAMIC', () => {
    const verdict = judgeEdgeCache(['DYNAMIC', 'DYNAMIC']);

    expect(verdict.outcome).toBe('WARN');
    expect(verdict.detail).toMatch(/DYNAMIC/);
    expect(verdict.detail).toMatch(/Cache Rule/);
  });

  it('warns that Cloudflare chose not to keep it when it says BYPASS', () => {
    const verdict = judgeEdgeCache(['BYPASS', 'BYPASS']);

    expect(verdict.outcome).toBe('WARN');
    expect(verdict.detail).toMatch(/BYPASS/);
  });

  it('warns that every request reaches R2 when it is never a hit', () => {
    const verdict = judgeEdgeCache(['MISS', 'MISS', 'MISS']);

    expect(verdict.outcome).toBe('WARN');
    expect(verdict.detail).toMatch(/every/i);
    expect(verdict.detail).toMatch(/counted/i);
  });

  it('judges by the last answer when the header is there only sometimes', () => {
    expect(judgeEdgeCache([null, 'MISS', 'MISS']).detail).toMatch(/every/i);
  });

  it('says it could not tell when there were no answers at all', () => {
    const verdict = judgeEdgeCache([]);

    expect(verdict.outcome).toBe('WARN');
    expect(verdict.detail).toMatch(/could not/i);
  });

  it('says what a pass does and does not show, so it is not read as covering every region', () => {
    expect(judgeEdgeCache(['MISS', 'HIT']).detail).toMatch(/location/i);
  });
});
