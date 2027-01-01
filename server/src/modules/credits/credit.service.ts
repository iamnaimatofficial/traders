import { LedgerEntryType, Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { notFound, unprocessable } from '../../utils/app-error.js';
import {
  decimalToString,
  normaliseDecimalString,
  normaliseOptionalDecimalString,
  optionalDecimalToString,
  toDecimal,
} from '../../utils/numeric.js';
import { getRecoveryDetail, withRecoveryBriefs } from '../recovery/recovery-view.js';
import type { RecoveryBrief, RecoveryDetail } from '../recovery/recovery-view.js';
import type { CreateAdjustmentInput, ListLedgerQuery, ListOutstandingQuery } from './credit.schema.js';

/**
 * Credits and ledgers.
 *
 * There is no cached balance column anywhere in this module. Every figure below
 * is summed from `CustomerTransaction` / `SupplierTransaction` in PostgreSQL,
 * which is what makes the plan's requirement — balances reproducible from
 * transaction history — true by construction rather than by convention.
 *
 * Sign convention throughout:
 *   customer — positive means the customer owes the business (a receivable)
 *   supplier — positive means the business owes the supplier (a payable)
 */

export type Party = 'customer' | 'supplier';

export interface OutstandingRow {
  partyId: string;
  name: string;
  /** Phone for a customer, contact person for a supplier. */
  contact: string | null;
  /**
   * Where the party is. Two shops in this trade commonly share a name, and a
   * collector holding a list of balances needs to know which one is meant
   * before they set off.
   */
  address: string | null;
  /** The recovery round this customer sits on. Always null for a supplier. */
  areaName: string | null;
  balance: string;
  creditLimit: string | null;
  active: boolean;
  lastMovementAt: Date | null;
  /** How late a customer is, read live from the ledger. Always null for a supplier. */
  recovery: RecoveryBrief | null;
}

type RawOutstandingRow = Omit<OutstandingRow, 'recovery'>;

/** The cache status each of these `recovery` filters selects. `all` and `paused` choose by other means. */
const RECOVERY_STATUS: Partial<Record<ListOutstandingQuery['recovery'], string>> = {
  late: 'LATE',
  warning: 'WARNING',
  needs_visit: 'NEEDS_VISIT',
};

export interface OutstandingSummary {
  /** Sum of positive balances — what is genuinely outstanding. */
  totalOutstanding: string;
  /** Sum of negative balances, shown as a positive figure. */
  totalAdvance: string;
  partiesOwing: number;
  partiesInAdvance: number;
}

/**
 * Outstanding balances for every party, aggregated and paginated in the
 * database.
 *
 * Raw SQL because the balance is a per-row aggregate that the list is also
 * filtered, sorted and paginated by. Summing in Node would mean loading every
 * customer and every ledger entry to show one page.
 *
 * For customers each row also carries its recovery status, read live for the
 * rows on the page. The `recovery` filter and the `daysLate` sort choose and
 * order rows from the status cache table instead, still in SQL, so they page and
 * count correctly; the cache never supplies a figure that is shown.
 */
export async function listOutstanding(
  party: Party,
  query: ListOutstandingQuery,
): Promise<{ rows: OutstandingRow[]; total: number; summary: OutstandingSummary }> {
  const isCustomer = party === 'customer';

  const table = isCustomer ? Prisma.sql`"Customer"` : Prisma.sql`"Supplier"`;
  const ledger = isCustomer ? Prisma.sql`"CustomerTransaction"` : Prisma.sql`"SupplierTransaction"`;
  const foreignKey = isCustomer ? Prisma.sql`"customerId"` : Prisma.sql`"supplierId"`;
  const nameColumn = isCustomer ? Prisma.sql`p.name` : Prisma.sql`p."companyName"`;
  const contactColumn = isCustomer ? Prisma.sql`p.phone` : Prisma.sql`p."contactPerson"`;
  const creditLimitColumn = isCustomer ? Prisma.sql`p."creditLimit"::text` : Prisma.sql`NULL::text`;
  // Suppliers have no rounds, so the column is a literal null rather than a
  // second query shape.
  const areaNameColumn = isCustomer ? Prisma.sql`a.name` : Prisma.sql`NULL::text`;
  const areaJoin = isCustomer ? Prisma.sql`LEFT JOIN "RecoveryArea" a ON a.id = p."areaId"` : Prisma.empty;

  const conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];
  if (query.search) {
    const term = `%${query.search}%`;
    // The address is searched as well as shown: once a street name is on the
    // screen it is the obvious thing to type in the box above it.
    conditions.push(
      Prisma.sql`(${nameColumn} ILIKE ${term}
        OR COALESCE(${contactColumn}, '') ILIKE ${term}
        OR COALESCE(p.address, '') ILIKE ${term})`,
    );
  }
  if (query.status !== 'all') conditions.push(Prisma.sql`p.active = ${query.status === 'active'}`);
  // Filtered on the foreign key rather than the joined name, so the count and
  // summary queries below do not need the join at all.
  if (isCustomer && query.areaId !== 'all') {
    conditions.push(
      query.areaId === 'none'
        ? Prisma.sql`p."areaId" IS NULL`
        : Prisma.sql`p."areaId" = ${query.areaId}::uuid`,
    );
  }
  // The summary describes the whole book, so it uses this and never the recovery
  // filter below.
  const where = Prisma.join(conditions, ' AND ');

  // Recovery, for customers. The filter and the days-late sort choose and order
  // rows from the status cache, so they paginate in SQL; the figures shown on
  // the page are still read live (below). A customer with no cache row is clear,
  // so a status filter needs the row (inner join) and a sort alone does not
  // (left join). Paused is read from the customer, not the cache.
  const cacheStatus = isCustomer ? RECOVERY_STATUS[query.recovery] : undefined;
  const sortByDaysLate = isCustomer && query.sort === 'daysLate';
  const cacheJoin =
    cacheStatus !== undefined
      ? Prisma.sql`JOIN "CustomerRecoveryCache" rc ON rc."customerId" = p.id`
      : sortByDaysLate
        ? Prisma.sql`LEFT JOIN "CustomerRecoveryCache" rc ON rc."customerId" = p.id`
        : Prisma.empty;
  const listConditions = [...conditions];
  if (cacheStatus !== undefined) listConditions.push(Prisma.sql`rc.status = ${cacheStatus}`);
  if (isCustomer && query.recovery === 'paused') listConditions.push(Prisma.sql`p."remindersPaused" = true`);
  const listWhere = Prisma.join(listConditions, ' AND ');

  // A single grouped expression reused by the row query, the count and the
  // summary, so all three necessarily agree.
  const balanceExpression = Prisma.sql`COALESCE(SUM(t.amount), 0)`;

  // Days late is a customer-only sort; ties fall back to the default order.
  const orderBy = sortByDaysLate
    ? Prisma.sql`COALESCE(rc."daysLate", 0) DESC, ${balanceExpression} DESC, ${nameColumn} ASC`
    : Prisma.sql`${balanceExpression} DESC, ${nameColumn} ASC`;

  const balanceFilter =
    query.balance === 'owing'
      ? Prisma.sql`HAVING ${balanceExpression} > 0`
      : query.balance === 'settled'
        ? Prisma.sql`HAVING ${balanceExpression} = 0`
        : query.balance === 'advance'
          ? Prisma.sql`HAVING ${balanceExpression} < 0`
          : Prisma.empty;

  const pageRows = prisma.$queryRaw<RawOutstandingRow[]>`
    SELECT
      p.id::text            AS "partyId",
      ${nameColumn}         AS "name",
      ${contactColumn}      AS "contact",
      p.address             AS "address",
      ${areaNameColumn}     AS "areaName",
      ${balanceExpression}::text AS "balance",
      ${creditLimitColumn}  AS "creditLimit",
      p.active              AS "active",
      MAX(t."createdAt")    AS "lastMovementAt"
    FROM ${table} p
    ${cacheJoin}
    LEFT JOIN ${ledger} t ON t.${foreignKey} = p.id
    ${areaJoin}
    WHERE ${listWhere}
    GROUP BY p.id, ${nameColumn}, ${contactColumn}, p.address, p.active${isCustomer ? Prisma.sql`, p."creditLimit", a.name` : Prisma.empty}${sortByDaysLate ? Prisma.sql`, rc."daysLate"` : Prisma.empty}
    ${balanceFilter}
    ORDER BY ${orderBy}
    LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}
  `;

  const filteredCount = prisma.$queryRaw<[{ count: number }]>`
    SELECT COUNT(*)::int AS "count" FROM (
      SELECT p.id
      FROM ${table} p
      ${cacheJoin}
      LEFT JOIN ${ledger} t ON t.${foreignKey} = p.id
      WHERE ${listWhere}
      GROUP BY p.id
      ${balanceFilter}
    ) AS filtered
  `;

  // The summary describes the whole book, not the current page, so it ignores
  // the balance filter and pagination.
  const bookSummary = prisma.$queryRaw<[OutstandingSummary]>`
    SELECT
      COALESCE(SUM(balance) FILTER (WHERE balance > 0), 0)::text  AS "totalOutstanding",
      COALESCE(-SUM(balance) FILTER (WHERE balance < 0), 0)::text AS "totalAdvance",
      COUNT(*) FILTER (WHERE balance > 0)::int                    AS "partiesOwing",
      COUNT(*) FILTER (WHERE balance < 0)::int                    AS "partiesInAdvance"
    FROM (
      SELECT ${balanceExpression} AS balance
      FROM ${table} p
      LEFT JOIN ${ledger} t ON t.${foreignKey} = p.id
      WHERE ${where}
      GROUP BY p.id
    ) AS balances
  `;

  // The three queries are independent, so they run together; the live statuses
  // follow the page they are for.
  const [rows, [{ count }], [summary]] = await Promise.all([
    pageRows.then((page) =>
      isCustomer ? withRecoveryBriefs(page) : page.map((row): OutstandingRow => ({ ...row, recovery: null })),
    ),
    filteredCount,
    bookSummary,
  ]);

  // Raw SQL carries the column scale; normalised so balances read the same
  // shape here as they do everywhere else in the API.
  const normalisedRows = rows.map((row) => ({
    ...row,
    balance: normaliseDecimalString(row.balance),
    creditLimit: normaliseOptionalDecimalString(row.creditLimit),
  }));

  const normalisedSummary = {
    ...summary,
    totalOutstanding: normaliseDecimalString(summary.totalOutstanding),
    totalAdvance: normaliseDecimalString(summary.totalAdvance),
  };

  return { rows: normalisedRows, total: count, summary: normalisedSummary };
}

export interface LedgerEntryView {
  id: string;
  type: LedgerEntryType;
  /** Signed: positive increases what is owed, negative reduces it. */
  amount: string;
  /** Balance immediately after this entry, computed in the database. */
  runningBalance: string;
  referenceType: string | null;
  referenceId: string | null;
  invoiceNumber: string | null;
  returnNumber: string | null;
  notes: string | null;
  createdByName: string;
  createdAt: Date;
}

export interface LedgerView {
  partyId: string;
  name: string;
  /** Contact number on file, for a customer; null when there is none, and for a supplier. */
  phone: string | null;
  balance: string;
  creditLimit: string | null;
  /** The `openingBalance` column, kept for comparison against its ledger entry. */
  storedOpeningBalance: string;
  /** Sum of OPENING_BALANCE entries — should equal the column above. */
  ledgerOpeningBalance: string;
  /** False when the two disagree, which would mean the record was edited out of band. */
  reconciles: boolean;
  entries: LedgerEntryView[];
  entryCount: number;
  /** Where the customer stands on payment and what reminder is next. Null for a supplier. */
  recovery: RecoveryDetail | null;
}

interface RawLedgerRow {
  id: string;
  type: LedgerEntryType;
  amount: string;
  runningBalance: string;
  referenceType: string | null;
  referenceId: string | null;
  invoiceNumber: string | null;
  returnNumber: string | null;
  notes: string | null;
  createdByName: string;
  createdAt: Date;
}

/**
 * One party's ledger, newest first, with the balance after each entry.
 *
 * The running balance uses a window function so it is correct on any page: it is
 * the cumulative sum from the first entry, not from the top of the page. That
 * cannot be done by summing the visible rows.
 */
export async function getLedger(party: Party, partyId: string, query: ListLedgerQuery): Promise<LedgerView> {
  // The recovery block is read beside the ledger. A customer that does not exist
  // fails the ledger read with a 404, so the block is never returned for one.
  const [ledger, recovery] = await Promise.all([
    readLedger(party, partyId, query),
    party === 'customer' ? getRecoveryDetail(partyId) : null,
  ]);
  return { ...ledger, recovery };
}

async function readLedger(
  party: Party,
  partyId: string,
  query: ListLedgerQuery,
): Promise<Omit<LedgerView, 'recovery'>> {
  const isCustomer = party === 'customer';

  const header = isCustomer
    ? await prisma.customer.findUnique({
        where: { id: partyId },
        select: { id: true, name: true, phone: true, creditLimit: true, openingBalance: true },
      })
    : await prisma.supplier.findUnique({
        where: { id: partyId },
        select: { id: true, companyName: true, openingBalance: true },
      });

  if (!header) throw notFound(isCustomer ? 'That customer was not found.' : 'That supplier was not found.');

  const ledger = isCustomer ? Prisma.sql`"CustomerTransaction"` : Prisma.sql`"SupplierTransaction"`;
  const foreignKey = isCustomer ? Prisma.sql`"customerId"` : Prisma.sql`"supplierId"`;
  const invoiceJoin = isCustomer
    ? Prisma.sql`
      LEFT JOIN "Invoice" i ON i.id = t."invoiceId"
      LEFT JOIN "SalesReturn" s ON t."referenceType" = 'SALES_RETURN' AND s.id = t."referenceId"`
    : Prisma.empty;
  const invoiceNumber = isCustomer ? Prisma.sql`i."invoiceNumber"` : Prisma.sql`NULL::text`;
  const returnNumber = isCustomer ? Prisma.sql`s."returnNumber"` : Prisma.sql`NULL::text`;

  const entries = await prisma.$queryRaw<RawLedgerRow[]>`
    SELECT * FROM (
      SELECT
        t.id::text          AS "id",
        t.type              AS "type",
        t.amount::text      AS "amount",
        SUM(t.amount) OVER (ORDER BY t."createdAt" ASC, t.id ASC ROWS UNBOUNDED PRECEDING)::text AS "runningBalance",
        t."referenceType"   AS "referenceType",
        t."referenceId"::text AS "referenceId",
        ${invoiceNumber}    AS "invoiceNumber",
        ${returnNumber}     AS "returnNumber",
        t.notes             AS "notes",
        u.name              AS "createdByName",
        t."createdAt"       AS "createdAt"
      FROM ${ledger} t
      JOIN "User" u ON u.id = t."createdById"
      ${invoiceJoin}
      WHERE t.${foreignKey} = ${partyId}::uuid
    ) AS ordered
    ORDER BY "createdAt" DESC, "id" DESC
    LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}
  `;

  const [totals] = await prisma.$queryRaw<[{ balance: string; opening: string; count: number }]>`
    SELECT
      COALESCE(SUM(t.amount), 0)::text AS "balance",
      COALESCE(SUM(t.amount) FILTER (WHERE t.type = 'OPENING_BALANCE'), 0)::text AS "opening",
      COUNT(*)::int AS "count"
    FROM ${ledger} t
    WHERE t.${foreignKey} = ${partyId}::uuid
  `;

  const storedOpening = header.openingBalance;
  const ledgerOpening = toDecimal(totals.opening);

  return {
    partyId: header.id,
    name: isCustomer ? (header as { name: string }).name : (header as { companyName: string }).companyName,
    phone: isCustomer ? ((header as { phone: string | null }).phone ?? null) : null,
    balance: normaliseDecimalString(totals.balance),
    creditLimit: isCustomer ? optionalDecimalToString((header as { creditLimit: Prisma.Decimal | null }).creditLimit) : null,
    storedOpeningBalance: decimalToString(storedOpening),
    ledgerOpeningBalance: decimalToString(ledgerOpening),
    reconciles: ledgerOpening.equals(storedOpening),
    entries: entries.map((entry) => ({
      ...entry,
      amount: normaliseDecimalString(entry.amount),
      runningBalance: normaliseDecimalString(entry.runningBalance),
    })),
    entryCount: totals.count,
  };
}

/**
 * Posts a manual ledger adjustment.
 *
 * `increase` raises what is owed — a supplier bill, or a correction that a
 * customer owes more. `decrease` lowers it — a write-off, a goodwill credit, a
 * purchase return. The reason is mandatory and is written onto the entry, so the
 * ledger always explains itself.
 */
export async function createAdjustment(
  party: Party,
  partyId: string,
  input: CreateAdjustmentInput,
  actorId: string,
): Promise<LedgerEntryView> {
  const isCustomer = party === 'customer';
  const signed = input.direction === 'increase' ? toDecimal(input.amount) : toDecimal(input.amount).negated();

  const entryId = await prisma.$transaction(async (tx) => {
    if (isCustomer) {
      const customer = await tx.customer.findUnique({ where: { id: partyId }, select: { id: true, active: true } });
      if (!customer) throw notFound('That customer was not found.');
      if (!customer.active) {
        throw unprocessable('That customer is inactive, so their balance cannot be adjusted.');
      }
    } else {
      const supplier = await tx.supplier.findUnique({ where: { id: partyId }, select: { id: true, active: true } });
      if (!supplier) throw notFound('That supplier was not found.');
      if (!supplier.active) {
        throw unprocessable('That supplier is inactive, so their balance cannot be adjusted.');
      }
    }

    const data = {
      type: LedgerEntryType.ADJUSTMENT,
      amount: signed,
      referenceType: 'ADJUSTMENT',
      referenceId: null,
      notes: input.notes ? `${input.reason} — ${input.notes}` : input.reason,
      createdById: actorId,
      ...(input.date ? { createdAt: input.date } : {}),
    };

    const entry = isCustomer
      ? await tx.customerTransaction.create({ data: { ...data, customerId: partyId }, select: { id: true } })
      : await tx.supplierTransaction.create({ data: { ...data, supplierId: partyId }, select: { id: true } });

    logger.info(
      { party, partyId, direction: input.direction, amount: input.amount, by: actorId },
      'Ledger adjustment recorded',
    );
    return entry.id;
  });

  // Read back through the ledger query so the caller gets the entry with the
  // same running balance the ledger screen will show.
  const ledger = await readLedger(party, partyId, { page: 1, pageSize: 100 });
  const entry = ledger.entries.find((candidate) => candidate.id === entryId);
  if (!entry) throw notFound('The adjustment could not be read back.');
  return entry;
}
