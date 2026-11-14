import type { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { logger as appLogger } from '../../config/logger.js';
import type { Logger } from '../../config/logger.js';
import { getRecoveryStatuses, type CustomerRecovery } from './status.store.js';

/**
 * The recovery status cache: one row per customer who owes, so lists can filter and
 * sort by status in SQL.
 *
 * Reading every ledger live takes over a second for a few thousand customers, too
 * slow for a list request. The rows here are always rebuilt from `getRecoveryStatuses`
 * and are never the truth: a reader that needs an exact figure computes it live. A
 * customer with no row is CLEAR.
 */

export const REFRESH_EVERY_MS = 5 * 60_000;
/** Rows per INSERT, well under Postgres's limit on bind parameters. */
const INSERT_CHUNK = 1_000;

function cacheRow(status: CustomerRecovery, refreshedAt: Date): Prisma.CustomerRecoveryCacheCreateManyInput {
  // Only an owing customer is stored, and an owing customer always has a clock.
  const clockDate = status.clockDate!;
  const dueDate = status.dueDate!;
  return {
    customerId: status.customerId,
    status: status.status,
    overdueAmount: status.overdueAmount,
    balance: status.balance,
    clockDate: new Date(`${clockDate}T00:00:00Z`),
    dueDate: new Date(`${dueDate}T00:00:00Z`),
    daysLate: status.daysLate,
    refreshedAt,
  };
}

/** Rebuilds the whole table in one transaction, so a reader never sees it half filled. Returns the row count. */
export async function refreshRecoveryCache(now: Date = new Date()): Promise<number> {
  const rows = [...(await getRecoveryStatuses({ now })).values()]
    .filter((status) => status.status !== 'CLEAR')
    .map((status) => cacheRow(status, now));

  await prisma.$transaction(
    async (tx) => {
      await tx.customerRecoveryCache.deleteMany();
      for (let start = 0; start < rows.length; start += INSERT_CHUNK) {
        await tx.customerRecoveryCache.createMany({ data: rows.slice(start, start + INSERT_CHUNK) });
      }
    },
    { timeout: 60_000 },
  );
  return rows.length;
}

/** Recomputes just these customers: the ones who owe are upserted, the rest removed. */
export async function refreshRecoveryFor(customerIds: string[], now: Date = new Date()): Promise<void> {
  if (customerIds.length === 0) return;
  const statuses = await getRecoveryStatuses({ customerIds, now });
  const owing = [...statuses.values()].filter((status) => status.status !== 'CLEAR');
  const owingIds = new Set(owing.map((status) => status.customerId));

  await prisma.$transaction(async (tx) => {
    await tx.customerRecoveryCache.deleteMany({
      where: { customerId: { in: customerIds.filter((id) => !owingIds.has(id)) } },
    });
    for (const status of owing) {
      const row = cacheRow(status, now);
      await tx.customerRecoveryCache.upsert({ where: { customerId: row.customerId }, create: row, update: row });
    }
  });
}

export interface RefresherDeps {
  refresh: () => Promise<unknown>;
  logger: Logger;
  everyMs?: number;
}

/**
 * Keeps the cache fresh: a full rebuild at start-up, then every 5 minutes.
 *
 * Unlike the WhatsApp sweepers it always runs, because the status is shown in the
 * app. Rebuilds never overlap: asking while one runs queues a single follow-up, so
 * a change made mid-rebuild (a settings save) is still picked up. A failure is
 * logged and the next tick tries again.
 */
export class RecoveryCacheRefresher {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> | undefined;
  private followUp: Promise<void> | undefined;

  constructor(private readonly deps: RefresherDeps) {}

  start(): void {
    if (this.timer) return;
    void this.tick();
    this.timer = setInterval(() => void this.tick(), this.deps.everyMs ?? REFRESH_EVERY_MS);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.followUp;
    await this.running;
  }

  /** Runs a rebuild, or queues one after the rebuild under way. Never rejects. */
  tick(): Promise<void> {
    if (this.running) {
      this.followUp ??= this.running.then(() => {
        this.followUp = undefined;
        return this.tick();
      });
      return this.followUp;
    }
    this.running = this.deps
      .refresh()
      .then(
        () => undefined,
        (error: unknown) => this.deps.logger.error({ err: error }, 'Recovery status cache refresh failed'),
      )
      .finally(() => {
        this.running = undefined;
      });
    return this.running;
  }
}

/** The process's single refresher. */
export const recoveryCacheRefresher = new RecoveryCacheRefresher({ refresh: refreshRecoveryCache, logger: appLogger });

export function startRecoveryCacheRefresher(): void {
  recoveryCacheRefresher.start();
}
