import { LedgerEntryType, Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { toDecimal } from '../../utils/numeric.js';
import { getBusinessTimezone } from '../business/business.service.js';
import { getRecoverySettings } from './recovery-settings.js';
import { recoveryStatus, type RecoveryEntry, type RecoveryStatus } from './status.js';

/**
 * Recovery statuses read from the ledger.
 *
 * Only the part of each ledger after the customer last owed nothing is loaded.
 * Under first in, first out everything before that point is paid off and cannot
 * change the result, so one query does the cutting and the pure `recoveryStatus`
 * does the rest in memory.
 */

export interface CustomerRecovery extends RecoveryStatus {
  customerId: string;
}

/** One ledger entry as the query packs it: [id, type, amount, createdAt in epoch ms, invoiceId]. */
type PackedEntry = [string, LedgerEntryType, string, number, string | null];

interface LedgerTail {
  customerId: string;
  paused: boolean;
  resumedAt: Date | null;
  /** The balance at the cut; null when the balance was never ≤ 0. */
  carried: string | null;
  /** When the cut entry was made, in epoch ms. */
  cutAt: string | null;
  /** At the cut, a payment of half or more is waiting for the next invoice to restart the clock. */
  armed: boolean;
  /** The entries after the cut, as a JSON array of PackedEntry. */
  entries: string;
}

/**
 * Per customer, the entries after the cut: the last point where the running
 * balance was ≤ 0. Two streaming passes of window functions over the ledger in
 * order: the first numbers the rows, keeps the running balance and counts the
 * invoices so far; the second finds the cut in each customer's partition.
 *
 * - **Which customers.** The ones asked for; otherwise the ones whose balance is
 *   positive, found first by a plain sum so the window passes skip everyone else.
 * - **Cancelled sales** are left out before anything is summed. Every row of a
 *   reversed invoice sums to zero, so balances are unchanged, and a cut can never
 *   fall between an invoice and its reversal. Cancelled returns are left out the
 *   same way, or undoing one would look like a new debt.
 * - **The carried balance** is the running balance at the cut: zero, or an advance.
 * - **A waiting reset.** A payment of half or more of what was owed arms the reset
 *   and the next INVOICE fires it, even across the cut. Whether one is waiting is
 *   read from the rows between the last invoice before the cut and the cut itself,
 *   and only when an invoice follows the cut. A payment arms it when the balance
 *   before it was positive and it paid at least half of that, which on the balance
 *   after it (`running`) reads `running + amount <= 0`.
 * - **The entries** come packed as one JSON array per customer, which is far
 *   cheaper to move and decode than one row per entry.
 *
 * Asked for by id, every existing customer comes back, owing or not.
 */
function ledgerTailsQuery(customerIds: string[] | undefined): Prisma.Sql {
  const ledgerFilter = customerIds
    ? Prisma.sql`t."customerId" = ANY(${customerIds}::uuid[])`
    : Prisma.sql`t."customerId" IN (
        SELECT "customerId" FROM "CustomerTransaction" GROUP BY "customerId" HAVING SUM(amount) > 0
      )`;
  const customers = customerIds
    ? Prisma.sql`"Customer" cu LEFT JOIN tails ON tails."customerId" = cu.id WHERE cu.id = ANY(${customerIds}::uuid[])`
    : Prisma.sql`tails JOIN "Customer" cu ON cu.id = tails."customerId"`;

  return Prisma.sql`
    WITH ledger AS (
      SELECT t."customerId", t.id, t.type, t.amount, t."createdAt", t."invoiceId",
             SUM(t.amount) OVER w AS running,
             ROW_NUMBER() OVER w AS rn,
             COUNT(*) FILTER (WHERE t.type = 'INVOICE') OVER w AS invoices
      FROM "CustomerTransaction" t
      WHERE ${ledgerFilter}
        AND NOT EXISTS (
          SELECT 1 FROM "CustomerTransaction" r
          WHERE r.type = 'REVERSAL' AND r."invoiceId" = t."invoiceId"
        )
        AND NOT EXISTS (
          SELECT 1 FROM "SalesReturn" s
          WHERE t."referenceType" = 'SALES_RETURN' AND s.id = t."referenceId" AND s.status = 'CANCELLED'
        )
      WINDOW w AS (PARTITION BY t."customerId" ORDER BY t."createdAt", t.id ROWS UNBOUNDED PRECEDING)
    ), marked AS (
      SELECT l.*,
             MAX(rn) FILTER (WHERE running <= 0) OVER whole AS cut_rn,
             MAX(invoices) FILTER (WHERE running <= 0) OVER whole AS cut_invoices,
             MAX(invoices) OVER whole AS total_invoices
      FROM ledger l
      WINDOW whole AS (PARTITION BY "customerId")
    ), tails AS (
      SELECT "customerId",
             MIN(running) FILTER (WHERE rn = cut_rn) AS carried,
             MIN("createdAt") FILTER (WHERE rn = cut_rn) AS cut_at,
             bool_or(type = 'PAYMENT' AND running - amount > 0 AND running + amount <= 0)
               FILTER (WHERE rn <= cut_rn) AS armed,
             json_agg(json_build_array(
               id, type, amount::text, (extract(epoch FROM "createdAt") * 1000)::bigint, "invoiceId"
             )) FILTER (WHERE rn > COALESCE(cut_rn, 0)) AS entries
      FROM marked
      WHERE rn >= COALESCE(cut_rn, 0) OR (invoices = cut_invoices AND total_invoices > cut_invoices)
      GROUP BY "customerId"
    )
    SELECT cu.id::text AS "customerId",
           cu."remindersPaused" AS "paused",
           cu."remindersResumedAt" AS "resumedAt",
           tails.carried::text AS "carried",
           (extract(epoch FROM tails.cut_at) * 1000)::bigint::text AS "cutAt",
           COALESCE(tails.armed, false) AS "armed",
           COALESCE(tails.entries, '[]')::text AS "entries"
    FROM ${customers}
  `;
}

/**
 * The entries the walk takes: what the history before the cut left behind, then
 * the entries after it.
 *
 * The history is replayed as leading entries at the cut's time, with ids that
 * sort ahead of any real one (real ids are UUIDs and never start with '#'):
 * - a waiting reset, as a 0.01 charge settled by a 0.01 payment, which arms it
 *   again and leaves nothing open;
 * - an advance, as a credit, which pays the next charges first.
 */
function entriesOf(tail: LedgerTail): RecoveryEntry[] {
  const entries: RecoveryEntry[] = [];
  const leading = (id: string, type: LedgerEntryType, amount: string) =>
    entries.push({ id, type, amount, createdAt: new Date(Number(tail.cutAt)), invoiceId: null });

  if (tail.armed) {
    leading('#1', LedgerEntryType.ADJUSTMENT, '0.01');
    leading('#2', LedgerEntryType.PAYMENT, '-0.01');
  }
  if (tail.carried !== null && !toDecimal(tail.carried).isZero()) {
    leading('#3', LedgerEntryType.ADJUSTMENT, tail.carried);
  }
  for (const [id, type, amount, at, invoiceId] of JSON.parse(tail.entries) as PackedEntry[]) {
    entries.push({ id, type, amount, createdAt: new Date(at), invoiceId });
  }
  return entries;
}

/**
 * Statuses for the given customers, or for every customer with a positive balance
 * when ids is omitted. Customers who are not returned are CLEAR.
 *
 * With ids, every requested customer that exists comes back, in the order asked.
 */
export async function getRecoveryStatuses(
  options: { customerIds?: string[]; now?: Date } = {},
): Promise<Map<string, CustomerRecovery>> {
  const { customerIds, now = new Date() } = options;
  if (customerIds?.length === 0) return new Map();

  const [tails, settings, timeZone] = await Promise.all([
    prisma.$queryRaw<LedgerTail[]>(ledgerTailsQuery(customerIds)),
    getRecoverySettings(),
    getBusinessTimezone(),
  ]);

  const computed = new Map<string, CustomerRecovery>();
  for (const tail of tails) {
    const pause = { paused: tail.paused, resumedAt: tail.resumedAt };
    computed.set(tail.customerId, {
      customerId: tail.customerId,
      ...recoveryStatus(entriesOf(tail), settings, pause, now, timeZone),
    });
  }
  if (!customerIds) return computed;

  const statuses = new Map<string, CustomerRecovery>();
  for (const id of customerIds) {
    const status = computed.get(id);
    if (status) statuses.set(id, status);
  }
  return statuses;
}
