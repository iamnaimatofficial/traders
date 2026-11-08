import { prisma } from '../../config/prisma.js';
import { localDateKey } from '../../utils/date-range.js';
import { listOutstanding } from '../credits/credit.service.js';
import { enqueueUnlessPending, prismaOutbox } from './outbox.js';
import { toWhatsAppNumber } from './phone.js';

/**
 * Remind everyone on a list at once — "everyone on this route who owes money".
 *
 * Chosen by the Customer credits filters rather than by ticking rows: the question a
 * shopkeeper asks is "remind Iqbal Town", not "remind these thirty-one people", and
 * a filter is also the one thing that is still right a week later.
 *
 * It is the same message as a single reminder, queued the same way. What differs is
 * the care taken, because one press now reaches hundreds of people:
 *  - the **preview** (`dryRun`) says who will and will not be reminded, and why,
 *    before anything is queued;
 *  - **"Don't message" is honoured** — a bulk send is the last place to override it;
 *  - anyone who already has a reminder waiting is left alone, so pressing twice is safe;
 *  - they go **behind** a person's own messages and new invoices, biggest balance
 *    first, at the usual pace and daily limit — a few hundred reminders take as many
 *    minutes, or spill to the next day, and that is by design.
 */

/** More than this in one press is a campaign, not a reminder. */
export const BULK_LIMIT = 500;
const PAGE = 100;
/** Between a person's own message (0) and the scheduled reminders (10). */
export const BULK_PRIORITY = 5;
/** A reminder that has not gone in three days is no longer the reminder it was. */
const EXPIRES_AFTER_MS = 3 * 24 * 60 * 60_000;
const STATEMENT_DAYS = 90;

export interface BulkFilter {
  search: string;
  status: 'active' | 'inactive' | 'all';
  /** A route id, `all`, or `none` for customers on no route. */
  areaId: string;
}

export interface BulkSkip {
  customerId: string;
  name: string;
  reason: string;
}

export interface BulkReminderResult {
  dryRun: boolean;
  /** Customers who owe money within the filters (up to the limit). */
  matched: number;
  /** Will be reminded (dry run) or were queued (for real). */
  queued: number;
  /** Already have a reminder waiting, so were not queued again. */
  alreadyWaiting: number;
  skipped: BulkSkip[];
  /** More customers matched than the limit allows; the rest were not included. */
  truncated: boolean;
}

interface Target {
  id: string;
  name: string;
  phone: string | null;
  optOut: boolean;
}

async function resolveTargets(filter: BulkFilter): Promise<{ targets: Target[]; truncated: boolean }> {
  const ordered: { id: string }[] = [];
  let total = 0;
  for (let page = 1; ordered.length < BULK_LIMIT; page += 1) {
    // The same query the screen shows, so "everyone on this list" means exactly that.
    const result = await listOutstanding('customer', {
      search: filter.search,
      status: filter.status,
      areaId: filter.areaId,
      balance: 'owing',
      recovery: 'all',
      sort: 'balance',
      page,
      pageSize: PAGE,
    });
    total = result.total;
    for (const row of result.rows) ordered.push({ id: row.partyId });
    if (result.rows.length < PAGE) break;
  }
  const truncated = total > BULK_LIMIT;
  const ids = ordered.slice(0, BULK_LIMIT).map((row) => row.id);

  const customers = await prisma.customer.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true, phone: true, whatsappOptOut: true },
  });
  const byId = new Map(customers.map((customer) => [customer.id, customer]));
  // Keep the list's own order — biggest balance first.
  const targets: Target[] = [];
  for (const id of ids) {
    const customer = byId.get(id);
    if (customer) targets.push({ id, name: customer.name, phone: customer.phone, optOut: customer.whatsappOptOut });
  }
  return { targets, truncated };
}

export async function sendBulkReminders(
  filter: BulkFilter,
  options: { withStatement: boolean; dryRun: boolean },
  actor: { id: string; name: string },
  now = new Date(),
): Promise<BulkReminderResult> {
  const { targets, truncated } = await resolveTargets(filter);
  const result: BulkReminderResult = {
    dryRun: options.dryRun,
    matched: targets.length,
    queued: 0,
    alreadyWaiting: 0,
    skipped: [],
    truncated,
  };

  // One query for "who already has this reminder waiting", rather than one per customer.
  const waiting = new Set(
    (
      await prisma.whatsAppMessage.findMany({
        where: {
          kind: 'REMINDER',
          withStatement: options.withStatement,
          status: { in: ['QUEUED', 'SENDING'] },
          customerId: { in: targets.map((target) => target.id) },
        },
        select: { customerId: true },
      })
    ).map((row) => row.customerId),
  );

  const zone = await prismaOutbox.timezone();
  const statementFrom = options.withStatement
    ? localDateKey(new Date(now.getTime() - STATEMENT_DAYS * 24 * 60 * 60_000), zone)
    : null;

  for (const target of targets) {
    const skip = (reason: string) => result.skipped.push({ customerId: target.id, name: target.name, reason });

    if (target.optOut) {
      skip('Marked “Don’t message”.');
      continue;
    }
    if (!target.phone?.trim()) {
      skip('No phone number on file.');
      continue;
    }
    const number = toWhatsAppNumber(target.phone);
    if (!number.ok) {
      skip(number.reason);
      continue;
    }
    if (waiting.has(target.id)) {
      result.alreadyWaiting += 1;
      continue;
    }

    if (!options.dryRun) {
      const { created } = await enqueueUnlessPending({
        kind: 'REMINDER',
        toPhone: target.phone,
        recipientName: target.name,
        customerId: target.id,
        withStatement: options.withStatement,
        rangeFrom: statementFrom,
        priority: BULK_PRIORITY,
        expiresAt: new Date(now.getTime() + EXPIRES_AFTER_MS),
        createdBy: actor,
      });
      // Lost a race with someone else pressing the same button: theirs is waiting.
      if (!created) {
        result.alreadyWaiting += 1;
        continue;
      }
    }
    result.queued += 1;
  }
  return result;
}
