import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Logger } from '../../src/config/logger.js';
import { REFRESH_EVERY_MS, RecoveryCacheRefresher } from '../../src/modules/recovery/status-cache.js';

/** A refresh that finishes only when the test says so. */
function controlledRefresh() {
  const pending: Array<{ resolve: () => void; reject: (error: Error) => void }> = [];
  const refresh = vi.fn(
    () =>
      new Promise<void>((resolve, reject) => {
        pending.push({ resolve, reject });
      }),
  );
  return { refresh, pending };
}

const silentLogger = () => ({ error: vi.fn() }) as unknown as Logger & { error: ReturnType<typeof vi.fn> };

describe('RecoveryCacheRefresher', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('never overlaps itself: asks made during a rebuild share one follow-up', async () => {
    const { refresh, pending } = controlledRefresh();
    const refresher = new RecoveryCacheRefresher({ refresh, logger: silentLogger() });

    const first = refresher.tick();
    const second = refresher.tick();
    const third = refresher.tick();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(third).toBe(second);

    pending[0]!.resolve();
    await first;
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));

    pending[1]!.resolve();
    await Promise.all([second, third]);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('logs a failed rebuild instead of throwing, and runs again next time', async () => {
    const { refresh, pending } = controlledRefresh();
    const logger = silentLogger();
    const refresher = new RecoveryCacheRefresher({ refresh, logger });

    const failed = refresher.tick();
    pending[0]!.reject(new Error('database down'));
    await expect(failed).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalledOnce();

    const next = refresher.tick();
    pending[1]!.resolve();
    await next;
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('rebuilds at start-up and then every 5 minutes, and stop waits for the rebuild under way', async () => {
    vi.useFakeTimers();
    const { refresh, pending } = controlledRefresh();
    const refresher = new RecoveryCacheRefresher({ refresh, logger: silentLogger() });

    refresher.start();
    refresher.start();
    expect(refresh).toHaveBeenCalledTimes(1);
    pending[0]!.resolve();
    await vi.advanceTimersByTimeAsync(REFRESH_EVERY_MS);
    expect(refresh).toHaveBeenCalledTimes(2);

    let stopped = false;
    const stopping = refresher.stop().then(() => {
      stopped = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(stopped).toBe(false);
    pending[1]!.resolve();
    await stopping;

    await vi.advanceTimersByTimeAsync(REFRESH_EVERY_MS * 2);
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});
