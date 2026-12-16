import { Prisma, type RouteDay } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { conflict, notFound } from '../../utils/app-error.js';
import { normaliseDecimalString } from '../../utils/numeric.js';
import { defaultLogo, readStoredImage } from '../storage/storage.service.js';
import { routeScopeFor } from '../roles/route-scope.js';
import type { RecoveryChallanQuery } from './recovery.schema.js';

/**
 * The recovery challan.
 *
 * A collector walks one area on its day carrying a sheet of everyone there who
 * still owes money, and writes what they manage to collect against each name.
 * This module produces those sheets as a DTO; the renderer in `documents/` turns
 * them into paper.
 *
 * One request can cover any number of rounds — a day's worth, a week's worth, or
 * a hand-picked few — because that is how they are actually handed out: a
 * manager prints Tuesday's rounds in one go and gives each collector their page.
 * Each sheet stays a sheet, with its own head, its own totals and its own
 * signature line; the document is a stack of them, not a merge.
 *
 * Nothing here invents a figure. The outstanding balance is the same
 * `SUM(CustomerTransaction.amount)` the credits screen, the dashboard and the
 * invoice document all use — positive means the customer owes the business.
 * The last payment date is read from `Payment`, which is the record of money
 * actually changing hands: a cancelled invoice reverses its ledger entries but
 * deliberately keeps its payment row, because the cash really was received.
 */

export interface RecoveryChallanLine {
  index: number;
  customerId: string;
  /** The customer's code, as printed on the challan's first column. */
  code: string;
  name: string;
  address: string | null;
  phone: string | null;
  /** Outstanding balance. Always greater than zero — settled customers are excluded. */
  balance: string;
  /** When this customer last paid anything, or null if they never have. */
  lastPaymentAt: Date | null;
  /** The amount of that last payment, null when there is none. Same row as the date. */
  lastPaymentAmount: string | null;
  /**
   * When this customer was last sold to, or null if no sale is on record.
   *
   * Posted invoices only: a cancelled sale did not happen, and a collector told
   * "last bought on the 3rd" about a sale that was reversed would be told
   * something false. Null does not mean they never bought — a balance can be
   * carried in from older books — only that this system holds no sale.
   */
  lastSaleAt: Date | null;
  /** The total of that last sale, null when there is none. Same row as the date. */
  lastSaleAmount: string | null;
}

export interface RecoveryChallanBusiness {
  name: string;
  address: string | null;
  phones: string[];
  currency: string;
  /** IANA zone the shop trades in — decides the dates printed on the sheet. */
  timezone: string;
  logo: Buffer | null;
}

/** One round: what a single collector is handed. */
export interface RecoveryChallanSheet {
  area: { id: string; name: string; routeDay: RouteDay; notes: string | null };
  /**
   * Everyone who currently works this round, in name order. Empty when nobody
   * is assigned or every assignee has been deactivated.
   *
   * A list rather than a name because a round is shared: a street divided
   * between two bookers is one area with both on it, and a sheet that named
   * only the first would be wrong for the other half of the street.
   *
   * Read live from the assignment, not snapshotted: this sheet is a list of
   * calls to make today, so the right answer is who walks the round today. That
   * is the opposite of the invoice, where the booker is frozen at posting time —
   * and the two must stay opposite, or reassigning a route would rewrite
   * history.
   *
   * Empty hides the line rather than printing a placeholder.
   */
  orderBookerNames: string[];
  lines: RecoveryChallanLine[];
  /** Sum of the balances on this sheet. */
  totalOutstanding: string;
  customerCount: number;
}

export interface RecoveryChallan {
  business: RecoveryChallanBusiness;
  sheets: RecoveryChallanSheet[];
  /** Sum across every sheet — what the whole selection is worth. */
  totalOutstanding: string;
  /** Customers across every sheet. A customer belongs to one area, so no double count. */
  customerCount: number;
  generatedAt: Date;
  /** Suggested download filename, without a directory. */
  filename: string;
}

/**
 * The letterhead facts.
 *
 * Loaded here rather than borrowed from the invoice document service: the two
 * documents share a look, not a lifetime, and coupling the collector's sheet to
 * the invoice's DTO would mean an invoice-only field (the standing note) had to
 * travel with every challan. What must never be duplicated is a *derived
 * figure*, and none is duplicated — the balance derivation is the shared one.
 */
async function loadBusiness(): Promise<RecoveryChallanBusiness> {
  const business = await prisma.business.findFirst({
    select: {
      name: true,
      address: true,
      currency: true,
      timezone: true,
      logoPath: true,
      logoKey: true,
      phones: { select: { number: true }, orderBy: { sortOrder: 'asc' } },
    },
    orderBy: { createdAt: 'asc' },
  });

  if (!business) {
    throw conflict('Business settings have not been initialised. Complete first-run setup.');
  }

  const stored = await readStoredImage('business', { url: business.logoPath, key: business.logoKey });

  return {
    name: business.name,
    address: business.address,
    phones: business.phones.map((phone) => phone.number),
    currency: business.currency,
    timezone: business.timezone,
    // The shop's own logo when it has uploaded one, otherwise the one shipped
    // with the API. A deployment that cannot accept uploads still prints a
    // letterhead, and a shop that simply has not got round to it gets one too.
    logo: stored ?? (await defaultLogo()),
  };
}

interface ChallanRow {
  areaId: string;
  customerId: string;
  code: string;
  name: string;
  address: string | null;
  phone: string | null;
  balance: string;
  lastPaymentAt: Date | null;
  lastPaymentAmount: string | null;
  lastSaleAt: Date | null;
  lastSaleAmount: string | null;
}

/** Strips anything a filesystem or a Content-Disposition header would object to. */
function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Names the download after what is actually in it.
 *
 * "In it" means printed: the renderer leaves out a round with nobody owing, so
 * the sheets counted here are the ones with rows. One round is named after the
 * round, because that is what the collector asks for. A booker's stack is
 * named after the booker, a whole day after the day. Anything else is a
 * selection nobody has a short name for, so it gets the plain name and the
 * count.
 */
function filenameFor(sheets: RecoveryChallanSheet[], bookerName: string | null): string {
  const printed = sheets.filter((sheet) => sheet.lines.length > 0);
  const first = printed[0];
  if (!first) return 'recovery-challan.pdf';
  if (printed.length === 1) return `recovery-challan-${slug(first.area.name) || 'area'}.pdf`;
  if (bookerName) return `recovery-challan-${slug(bookerName) || 'booker'}.pdf`;

  const days = new Set(printed.map((sheet) => sheet.area.routeDay));
  if (days.size === 1) return `recovery-challan-${slug(first.area.routeDay)}.pdf`;
  return `recovery-challan-${printed.length}-rounds.pdf`;
}

/**
 * The actor, so a booker confined to their own rounds cannot pull somebody
 * else's sheet. See `route-scope.ts` for the rule.
 */
export type Actor = { id: string; permissions: string[] };

/**
 * Which rounds this request is for, after the actor's own scope is applied.
 *
 * An explicitly requested area outside the actor's scope is "not found" rather
 * than "forbidden": which rounds exist is not a booker's business, and an area
 * they do not work should look the same as one that is not there. An *unfiltered*
 * request is different — it means "everything I can see", so it is quietly
 * narrowed to their own rounds instead of refused.
 *
 * The filters are applied in two steps on purpose. Naming a round that does not
 * exist is a mistake and says so; naming one that exists but is not walked on
 * a day also asked for, or by the booker also asked for, is simply an empty
 * selection. Applied together those become indistinguishable, and the second
 * answered "that area was not found" about a round sitting right there in the
 * picker.
 */
async function selectAreas(query: RecoveryChallanQuery, actor: Actor) {
  const scope = await routeScopeFor(actor);

  if (scope && query.areaIds) {
    const allowed = new Set(scope);
    const trespass = query.areaIds.find((areaId) => !allowed.has(areaId));
    if (trespass) throw notFound('That area was not found.');
  }

  const named = await prisma.recoveryArea.findMany({
    where: {
      // Inactive rounds are configuration that has been retired. Their customers
      // keep their balances and still appear on whichever round they move to.
      active: true,
      // Both narrow, so both must hold. As two `id` keys of one object the second
      // would replace the first, and a booker naming one of their several rounds
      // got all of them back — which the existence check below then called
      // "not found".
      AND: [
        ...(query.areaIds ? [{ id: { in: query.areaIds } }] : []),
        ...(scope ? [{ id: { in: scope } }] : []),
      ],
    },
    select: {
      id: true,
      name: true,
      routeDay: true,
      notes: true,
      bookers: { select: { user: { select: { id: true, name: true, active: true } } } },
    },
    // Day first, so a multi-day export comes out in the order the week is
    // walked rather than alphabetically across days.
    orderBy: [{ routeDay: 'asc' }, { name: 'asc' }],
  });

  // Existence is judged before the day filter, and only against what was asked
  // for by name: a round that does not exist, or has been retired, is a mistake
  // worth reporting rather than something to drop quietly from the stack.
  if (query.areaIds && named.length !== new Set(query.areaIds).size) {
    throw notFound('That area was not found.');
  }

  // Then the day and the booker narrow what survives. In memory rather than in
  // the query because the existence check above needs the unnarrowed set, and
  // a shop's rounds are a list of tens, not thousands.
  const days = query.routeDays;
  const bookerId = query.orderBookerId;
  return named.filter(
    (area) =>
      (!days || days.length === 0 || days.includes(area.routeDay)) &&
      (!bookerId || area.bookers.some((booker) => booker.user.id === bookerId)),
  );
}

export async function buildRecoveryChallan(query: RecoveryChallanQuery, actor: Actor): Promise<RecoveryChallan> {
  const areas = await selectAreas(query, actor);
  const business = await loadBusiness();
  const areaIds = areas.map((area) => area.id);
  // Only for the download's name; the sheets themselves name every booker on
  // each round, whoever was asked for.
  const booker = query.orderBookerId
    ? await prisma.user.findUnique({ where: { id: query.orderBookerId }, select: { name: true } })
    : null;

  /*
   * One query for every round in the selection, not one per round.
   *
   * A week's export can be twenty areas; twenty round trips to build one
   * document is twenty chances to be slow on a hosted database, and the rows
   * are grouped by area here for nothing. `areaId` comes back on each row and
   * the grouping happens in memory, which costs one pass.
   *
   * The balance is a grouped sum over the ledger; the last payment is a
   * separate scalar subquery rather than a second join. This is not a style
   * choice. Joining `Payment` alongside `CustomerTransaction` would multiply
   * every ledger row by every payment row, and `SUM(t.amount)` would report a
   * customer with three payments as owing three times what they do. The
   * correlated subquery reads one value per customer and cannot fan out.
   */
  const rows =
    areaIds.length === 0
      ? []
      : await prisma.$queryRaw<ChallanRow[]>`
          SELECT
            c."areaId"::text                 AS "areaId",
            c.id::text                       AS "customerId",
            c.code                           AS "code",
            c.name                           AS "name",
            c.address                        AS "address",
            c.phone                          AS "phone",
            COALESCE(SUM(t.amount), 0)::text AS "balance",
            -- Date and amount come from one row each, so the figure printed
            -- beside a date is the figure from that day, not a maximum of its own.
            (
              SELECT p.date
              FROM "Payment" p
              WHERE p."customerId" = c.id
              ORDER BY p.date DESC, p.id DESC
              LIMIT 1
            )                                AS "lastPaymentAt",
            (
              SELECT p.amount::text
              FROM "Payment" p
              WHERE p."customerId" = c.id
              ORDER BY p.date DESC, p.id DESC
              LIMIT 1
            )                                AS "lastPaymentAmount",
            (
              SELECT i.date
              FROM "Invoice" i
              WHERE i."customerId" = c.id
                AND i.status = 'POSTED'::"InvoiceStatus"
              ORDER BY i.date DESC, i.id DESC
              LIMIT 1
            )                                AS "lastSaleAt",
            (
              SELECT i.total::text
              FROM "Invoice" i
              WHERE i."customerId" = c.id
                AND i.status = 'POSTED'::"InvoiceStatus"
              ORDER BY i.date DESC, i.id DESC
              LIMIT 1
            )                                AS "lastSaleAmount"
          FROM "Customer" c
          LEFT JOIN "CustomerTransaction" t ON t."customerId" = c.id
          WHERE c."areaId" = ANY(${areaIds}::uuid[])
            AND c.active = true
          GROUP BY c.id, c."areaId", c.code, c.name, c.address, c.phone
          -- Only the customers worth calling on. A settled account on the sheet
          -- is a wasted call, and one in advance is money owed the other way.
          HAVING COALESCE(SUM(t.amount), 0) > 0
          ORDER BY c.name ASC
        `;

  const byArea = new Map<string, ChallanRow[]>();
  for (const row of rows) {
    const bucket = byArea.get(row.areaId);
    if (bucket) bucket.push(row);
    else byArea.set(row.areaId, [row]);
  }

  const sheets: RecoveryChallanSheet[] = areas.map((found) => {
    const { bookers, ...area } = found;

    const lines = (byArea.get(area.id) ?? []).map((row, index) => ({
      index: index + 1,
      customerId: row.customerId,
      code: row.code,
      name: row.name,
      address: row.address,
      phone: row.phone,
      // Raw SQL carries the column's scale; normalised so a balance reads the
      // same shape here as everywhere else in the API.
      balance: normaliseDecimalString(row.balance),
      lastPaymentAt: row.lastPaymentAt,
      lastPaymentAmount: row.lastPaymentAmount === null ? null : normaliseDecimalString(row.lastPaymentAmount),
      lastSaleAt: row.lastSaleAt,
      lastSaleAmount: row.lastSaleAmount === null ? null : normaliseDecimalString(row.lastSaleAmount),
    }));

    const total = lines.reduce((sum, line) => sum.add(new Prisma.Decimal(line.balance)), new Prisma.Decimal(0));

    return {
      area,
      // A deactivated user is not someone to send out, so their name is not printed.
      orderBookerNames: bookers
        .filter((booker) => booker.user.active)
        .map((booker) => booker.user.name)
        .sort((a, b) => a.localeCompare(b)),
      lines,
      totalOutstanding: total.toString(),
      customerCount: lines.length,
    };
  });

  const grandTotal = sheets.reduce(
    (sum, sheet) => sum.add(new Prisma.Decimal(sheet.totalOutstanding)),
    new Prisma.Decimal(0),
  );

  return {
    business,
    sheets,
    totalOutstanding: grandTotal.toString(),
    customerCount: sheets.reduce((sum, sheet) => sum + sheet.customerCount, 0),
    generatedAt: new Date(),
    filename: filenameFor(sheets, booker?.name ?? null),
  };
}

/**
 * How many customers the Recovery screen should be opened for: those whose
 * cached status is Warning or Needs a visit. Late alone is too common to put a
 * number on. Read from the status cache, so it is one indexed count.
 */
export async function countRecoveryAttention(): Promise<number> {
  return prisma.customerRecoveryCache.count({ where: { status: { in: ['WARNING', 'NEEDS_VISIT'] } } });
}
