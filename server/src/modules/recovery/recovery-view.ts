import { prisma } from '../../config/prisma.js';
import { localDateKey } from '../../utils/date-range.js';
import { getBusinessTimezone } from '../business/business.service.js';
import { getRecoverySettings } from './recovery-settings.js';
import { nextReminder, type RecoveryState, type RecoveryStatus } from './status.js';
import { getRecoveryStatuses } from './status.store.js';

/**
 * A customer's recovery status as the Credits list and the ledger page show it.
 *
 * Always read live from the ledger, for the customers on screen, so a figure shown
 * is never older than the request.
 */

export interface RecoveryBrief {
  status: RecoveryState;
  overdueAmount: string;
  dueDate: string | null;
  daysLate: number;
  paused: boolean;
}

export interface RecoveryDetail extends RecoveryBrief {
  clockDate: string | null;
  /** The reminder that goes out next; null when none is coming. */
  nextReminder: { step: number; date: string } | null;
  maxReminders: number;
}

const CLEAR_BRIEF: RecoveryBrief = { status: 'CLEAR', overdueAmount: '0.00', dueDate: null, daysLate: 0, paused: false };

function briefOf(status: RecoveryStatus | undefined): RecoveryBrief {
  if (!status) return CLEAR_BRIEF;
  return {
    status: status.status,
    overdueAmount: status.overdueAmount,
    dueDate: status.dueDate,
    daysLate: status.daysLate,
    paused: status.paused,
  };
}

/** Adds each customer row's live recovery brief; one query covers the whole page. */
export async function withRecoveryBriefs<T extends { partyId: string }>(
  rows: T[],
): Promise<(T & { recovery: RecoveryBrief })[]> {
  const statuses = await getRecoveryStatuses({ customerIds: rows.map((row) => row.partyId) });
  return rows.map((row) => ({ ...row, recovery: briefOf(statuses.get(row.partyId)) }));
}

/**
 * The outbox dedupe key of one ladder step. The main ladder owns
 * `ladder:<id>:<clockDate>:<step>`; a resumed one owns
 * `ladder:<id>:<clockDate>:r<resumeDate>:<step>`. A reset gives a new clock date,
 * and so a new ladder.
 */
export function ladderDedupeKey(
  customerId: string,
  status: Pick<RecoveryStatus, 'clockDate' | 'ladder'>,
  step: number,
): string {
  const resumed = status.ladder?.kind === 'RESUMED' ? `r${status.ladder.resumeDate}:` : '';
  return `ladder:${customerId}:${status.clockDate}:${resumed}${step}`;
}

/**
 * The ladder steps already queued for the customer's running ladder, from the
 * dedupe keys the ladder sweeper wrote. Asking for the exact keys keeps the main
 * and resumed ladders apart and uses the unique index.
 */
async function queuedSteps(customerId: string, status: RecoveryStatus, maxReminders: number): Promise<number[]> {
  if (status.clockDate === null || status.ladderStepDue === null) return [];

  const keys = Array.from({ length: maxReminders }, (_, index) => ladderDedupeKey(customerId, status, index + 1));

  const queued = await prisma.whatsAppMessage.findMany({ where: { dedupeKey: { in: keys } }, select: { dedupeKey: true } });
  const found = new Set(queued.map((message) => message.dedupeKey));
  return keys.flatMap((key, index) => (found.has(key) ? [index + 1] : []));
}

/** The status block on a customer's ledger page, or null when the customer does not exist. */
export async function getRecoveryDetail(customerId: string): Promise<RecoveryDetail | null> {
  const now = new Date();
  const [statuses, settings, timeZone] = await Promise.all([
    getRecoveryStatuses({ customerIds: [customerId], now }),
    getRecoverySettings(),
    getBusinessTimezone(),
  ]);
  const status = statuses.get(customerId);
  if (!status) return null;

  const queued = await queuedSteps(customerId, status, settings.maxReminders);
  return {
    ...briefOf(status),
    clockDate: status.clockDate,
    nextReminder: nextReminder(status, settings, localDateKey(now, timeZone), queued),
    maxReminders: settings.maxReminders,
  };
}
