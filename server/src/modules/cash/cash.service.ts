import { PaymentPartyType, Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { conflict } from '../../utils/app-error.js';
import { decimalToString, normaliseDecimalString } from '../../utils/numeric.js';
import { enumerateDateKeys, localDateKey, startOfDayUtc } from '../../utils/date-range.js';
import type { DateRange } from '../../utils/date-range.js';
import { utcInstant } from '../../utils/sql.js';
import { cashMethods } from '../payment-methods/payment-method.service.js';

/**
 * Cash in hand, and the movements behind it.
 *
 * The one place the figure is derived. The dashboard tile and both cash reports
 * read from here rather than writing their own sums, so they cannot disagree
 * about what is in the drawer — which, for a number the owner checks against a
 * physical count, is the whole point.
 *
 * ## What counts
 *
 *     cash in hand = Business.openingCashBalance
 *                  + receipts from customers      (money in)
 *                  − payments to suppliers        (money out)
 *                  − expenses                     (money out)
 *                  − cash given for returns       (money out)
 *                  ± finalized cash counts        (what a count corrected or put in)
 *
 * restricted to methods flagged `isCash`, and to movements on or after
 * `Business.openingCashDate`. Nothing else is a cash movement: an invoice is a
 * promise, not money, and the cash part of a sale already exists here as its own
 * `Payment` row — written by `createInvoice` — so reading payments is complete
 * and adding `Invoice.paidAmount` on top would double every counter sale.
 *
 * A cancelled sale needs no special case: cancelling deletes the payment taken
 * at the counter with it (`cancelInvoice`), because that money goes back to the
 * customer, so its receipt simply stops being one of the payments read here.
 *
 * It does not net a supplier advance against anything. Money paid out is out,
 * whatever it buys.
 */

/** Where a cash movement came from. Decides the sign and how the row is labelled. */
export type CashMovementKind = 'RECEIPT' | 'SUPPLIER_PAYMENT' | 'EXPENSE' | 'COUNT_IN' | 'COUNT_OUT' | 'RETURN';

/** Whether a movement of this kind put money into the drawer. The one test of direction. */
export const isCashIn = (kind: CashMovementKind): boolean => kind === 'RECEIPT' || kind === 'COUNT_IN';

type Client = Prisma.TransactionClient | typeof prisma;

export interface CashMovement {
  date: Date;
  kind: CashMovementKind;
  /** Always positive. `kind` says which way it went. */
  amount: string;
  /** Customer, supplier, or expense heading — whichever applies. */
  party: string;
  reference: string | null;
  /** The method's name as recorded at the time. */
  method: string;
  recordedBy: string;
}

export interface CashPosition {
  /** Cash declared as already in the drawer when the system was adopted. */
  openingBalance: string;
  /** The day that opening figure was true, or null when none was declared. */
  openingDate: Date | null;
  /** Cash in over the window asked for. */
  in: string;
  /** Cash out over the window asked for. */
  out: string;
  /** Opening plus every cash movement up to the end of the window. */
  inHand: string;
}

export interface CashDay {
  /** Local calendar date, `YYYY-MM-DD`. */
  date: string;
  opening: string;
  in: string;
  out: string;
  closing: string;
}

interface CashContext {
  currency: string;
  timezone: string;
  openingBalance: Prisma.Decimal;
  openingDate: Date | null;
  /**
   * The instant before which movements are ignored, because they are already
   * inside the opening figure. Undefined when no opening date was declared, in
   * which case the balance is movement since inception.
   */
  floor?: Date;
  methods: { ids: string[]; names: string[] };
}

async function cashContext(client: Client = prisma): Promise<CashContext> {
  const business = await client.business.findFirst({
    select: { currency: true, timezone: true, openingCashBalance: true, openingCashDate: true },
    orderBy: { createdAt: 'asc' },
  });
  if (!business) {
    throw conflict('Business settings have not been initialised. Complete first-run setup.');
  }

  const methods = await cashMethods(client);

  // `openingCashDate` is a DATE, which Prisma hands back as midnight UTC. The
  // shop's day does not start at midnight UTC, so the calendar parts are read
  // back out and resolved through the business timezone — otherwise a Karachi
  // shop would count five hours of the previous evening's takings twice.
  const floor = business.openingCashDate
    ? startOfDayUtc(
        business.openingCashDate.getUTCFullYear(),
        business.openingCashDate.getUTCMonth() + 1,
        business.openingCashDate.getUTCDate(),
        business.timezone,
      )
    : undefined;

  return {
    currency: business.currency,
    timezone: business.timezone,
    openingBalance: business.openingCashBalance,
    openingDate: business.openingCashDate,
    floor,
    methods,
  };
}

/**
 * Whether a row's method counts as cash.
 *
 * Two arms, and both are needed. The foreign key covers everything written
 * since payment methods became configurable. The name covers what came before:
 * `paymentMethodId` is nullable, and a shop's older history would quietly drop
 * out of the figure if the sum matched on id alone.
 *
 * With no cash methods configured at all this is `FALSE` rather than an empty
 * `IN ()`, which is a syntax error — and false is the right answer: a business
 * that has flagged nothing as cash has no cash figure to report beyond its
 * opening balance.
 */
function isCashMethod(methodId: Prisma.Sql, methodName: Prisma.Sql, methods: CashContext['methods']): Prisma.Sql {
  const arms: Prisma.Sql[] = [];

  if (methods.ids.length > 0) {
    arms.push(
      Prisma.sql`${methodId} IN (${Prisma.join(methods.ids.map((id) => Prisma.sql`${id}::uuid`))})`,
    );
  }
  if (methods.names.length > 0) {
    arms.push(
      Prisma.sql`(${methodId} IS NULL AND lower(btrim(${methodName})) IN (${Prisma.join(
        methods.names.map((name) => name.trim().toLowerCase()),
      )}))`,
    );
  }

  return arms.length > 0 ? Prisma.sql`(${Prisma.join(arms, ' OR ')})` : Prisma.sql`FALSE`;
}

/** `column >= floor` and `column < end`, whichever bounds were given. */
function windowConditions(column: Prisma.Sql, from?: Date, to?: Date): Prisma.Sql[] {
  const conditions: Prisma.Sql[] = [];
  if (from) conditions.push(Prisma.sql`${column} >= ${utcInstant(from)}`);
  if (to) conditions.push(Prisma.sql`${column} < ${utcInstant(to)}`);
  return conditions;
}

function and(conditions: Prisma.Sql[]): Prisma.Sql {
  return conditions.length > 0 ? Prisma.join(conditions, ' AND ') : Prisma.sql`TRUE`;
}

/** The later of the opening-date floor and a requested start. */
function effectiveFrom(context: CashContext, start?: Date): Date | undefined {
  if (!context.floor) return start;
  if (!start) return context.floor;
  return start > context.floor ? start : context.floor;
}

/** A half-open window with both bounds known. */
interface Window {
  start: Date;
  end: Date;
}

/**
 * Fills in the bounds an open-ended request left out.
 *
 * The reports let a user ask for "all time", which the cash sheets still have to
 * turn into a first and last day — a day book has to start somewhere, and the
 * daily summary enumerates one row per day and would otherwise run from the
 * epoch.
 *
 * "All time" therefore means: from the first cash movement on record (or the
 * opening date, whichever applies) up to now. That is the narrowest window that
 * still contains everything, so no movement is ever hidden by the default.
 */
async function resolveWindow(context: CashContext, range?: { start?: Date; end?: Date }): Promise<Window> {
  const end = range?.end ?? new Date();

  if (range?.start) return { start: range.start, end };

  const rows = await prisma.$queryRaw<{ first: Date | null }[]>`
    SELECT MIN(m.date) AS "first" FROM (${movementsSql(context, effectiveFrom(context), end)}) m
  `;

  // With no movements at all, an empty window ending now: the sheet then shows
  // its opening and closing balance and no rows, which is the truthful answer.
  return { start: rows[0]?.first ?? context.floor ?? end, end };
}

/**
 * Every cash movement in a window, as one ordered list.
 *
 * A `UNION ALL` over the five sources rather than four queries stitched
 * together in JavaScript: the day book needs them interleaved by date with a
 * running balance, and merging in memory would mean paging the wrong thing.
 */
function movementsSql(context: CashContext, from?: Date, to?: Date): Prisma.Sql {
  const paymentCash = isCashMethod(Prisma.sql`p."paymentMethodId"`, Prisma.sql`p."paymentMethod"`, context.methods);
  const expenseCash = isCashMethod(Prisma.sql`e."paymentMethodId"`, Prisma.sql`e."paymentMethod"`, context.methods);

  const paymentWindow = and([paymentCash, ...windowConditions(Prisma.sql`p.date`, from, to)]);
  const expenseWindow = and([expenseCash, ...windowConditions(Prisma.sql`e.date`, from, to)]);
  const countWindow = and([
    Prisma.sql`n.status = 'FINAL'`,
    Prisma.sql`n.adjustment <> 0`,
    ...windowConditions(Prisma.sql`n."countedAt"`, from, to),
  ]);
  // A cancelled return's cash was never given, so it drops out of the drawer by itself.
  const returnWindow = and([
    Prisma.sql`r.status = 'POSTED'`,
    Prisma.sql`r."cashPaid" > 0`,
    ...windowConditions(Prisma.sql`r.date`, from, to),
  ]);

  return Prisma.sql`
    SELECT
      p.date                                        AS "date",
      'RECEIPT'                                     AS "kind",
      p.amount                                      AS "amount",
      COALESCE(c.name, 'Unknown customer')          AS "party",
      p.reference                                   AS "reference",
      p."paymentMethod"                             AS "method",
      u.name                                        AS "recordedBy"
    FROM "Payment" p
    JOIN "User" u ON u.id = p."createdById"
    LEFT JOIN "Customer" c ON c.id = p."customerId"
    WHERE p."partyType" = ${PaymentPartyType.CUSTOMER}::"PaymentPartyType" AND ${paymentWindow}

    UNION ALL

    SELECT
      p.date,
      'SUPPLIER_PAYMENT',
      p.amount,
      COALESCE(s."companyName", 'Unknown supplier'),
      p.reference,
      p."paymentMethod",
      u.name
    FROM "Payment" p
    JOIN "User" u ON u.id = p."createdById"
    LEFT JOIN "Supplier" s ON s.id = p."supplierId"
    WHERE p."partyType" = ${PaymentPartyType.SUPPLIER}::"PaymentPartyType" AND ${paymentWindow}

    UNION ALL

    SELECT
      e.date,
      'EXPENSE',
      e.amount,
      cat.name,
      e.reference,
      e."paymentMethod",
      u.name
    FROM "Expense" e
    JOIN "User" u ON u.id = e."createdById"
    JOIN "ExpenseCategory" cat ON cat.id = e."categoryId"
    WHERE ${expenseWindow}

    UNION ALL

    SELECT
      n."countedAt",
      CASE WHEN n.adjustment > 0 THEN 'COUNT_IN' ELSE 'COUNT_OUT' END,
      ABS(n.adjustment),
      CASE
        WHEN n."use" = 'EXTRA' THEN 'Extra cash put in'
        WHEN n.adjustment > 0 THEN 'Drawer was over'
        ELSE 'Drawer was short'
      END,
      n.note,
      'Cash',
      u.name
    FROM "CashCount" n
    JOIN "User" u ON u.id = n."countedById"
    WHERE ${countWindow}

    UNION ALL

    SELECT
      r.date,
      'RETURN',
      r."cashPaid",
      c.name,
      r."returnNumber",
      'Cash',
      u.name
    FROM "SalesReturn" r
    JOIN "User" u ON u.id = r."createdById"
    JOIN "Customer" c ON c.id = r."customerId"
    WHERE ${returnWindow}
  `;
}

/** Cash in and out over a window, summed from the same movements the list shows. */
async function totals(
  context: CashContext,
  from?: Date,
  to?: Date,
  client: Client = prisma,
): Promise<{ in: Prisma.Decimal; out: Prisma.Decimal }> {
  const rows = await client.$queryRaw<{ in: string; out: string }[]>`
    SELECT
      COALESCE(SUM(CASE WHEN m.kind IN ('RECEIPT', 'COUNT_IN') THEN m.amount ELSE 0 END), 0)::text AS "in",
      COALESCE(SUM(CASE WHEN m.kind NOT IN ('RECEIPT', 'COUNT_IN') THEN m.amount ELSE 0 END), 0)::text AS "out"
    FROM (${movementsSql(context, from, to)}) m
  `;

  const row = rows[0] ?? { in: '0', out: '0' };
  return { in: new Prisma.Decimal(row.in), out: new Prisma.Decimal(row.out) };
}

/**
 * Cash in the drawer, optionally as it stood at a past instant.
 *
 * `before` is exclusive, which is what makes it composable with a report range:
 * the opening balance of a range is the balance before its start, and the
 * closing balance is the balance before its end.
 */
export async function cashBalanceAt(before?: Date): Promise<Prisma.Decimal> {
  const context = await cashContext();
  const moved = await totals(context, effectiveFrom(context), before);
  return context.openingBalance.add(moved.in).sub(moved.out);
}

/**
 * The dashboard's view: what is in the drawer now, and what moved today.
 *
 * `in` and `out` are the day's movements; `inHand` is the whole position, not
 * just the day's, so the two are answering different questions on purpose.
 */
export async function cashPosition(window?: DateRange, client: Client = prisma): Promise<CashPosition> {
  const context = await cashContext(client);

  const from = effectiveFrom(context, window?.start);
  const [moved, whole] = await Promise.all([
    totals(context, from, window?.end, client),
    totals(context, effectiveFrom(context), window?.end, client),
  ]);

  return {
    openingBalance: decimalToString(context.openingBalance),
    openingDate: context.openingDate,
    in: decimalToString(moved.in),
    out: decimalToString(moved.out),
    inHand: decimalToString(context.openingBalance.add(whole.in).sub(whole.out)),
  };
}

export interface CashBook {
  currency: string;
  /** Balance before the range began. */
  opening: string;
  in: string;
  out: string;
  /** Opening plus the range's movements. */
  closing: string;
  movements: (CashMovement & { balance: string })[];
}

/**
 * The day book: every cash movement in a range, with a running balance.
 *
 * The balance is accumulated here rather than in SQL because it has to start
 * from the opening figure, which is not part of the movement set — and because
 * a window function would have to repeat the whole union to get there.
 */
export async function cashBook(range?: { start?: Date; end?: Date }): Promise<CashBook> {
  const context = await cashContext();
  const window = await resolveWindow(context, range);
  const from = effectiveFrom(context, window.start);

  const rows = await prisma.$queryRaw<
    { date: Date; kind: CashMovementKind; amount: string; party: string; reference: string | null; method: string; recordedBy: string }[]
  >`
    SELECT m.* FROM (${movementsSql(context, from, window.end)}) m
    ORDER BY m.date ASC, m.kind ASC
  `;

  const opening = await cashBalanceAt(from);

  let running = opening;
  const movements = rows.map((row) => {
    const amount = new Prisma.Decimal(row.amount);
    running = isCashIn(row.kind) ? running.add(amount) : running.sub(amount);
    return {
      date: row.date,
      kind: row.kind,
      amount: normaliseDecimalString(row.amount),
      party: row.party,
      reference: row.reference,
      method: row.method,
      recordedBy: row.recordedBy,
      balance: decimalToString(running),
    };
  });

  const moved = movements.reduce(
    (sums, row) =>
      isCashIn(row.kind)
        ? { in: sums.in.add(new Prisma.Decimal(row.amount)), out: sums.out }
        : { in: sums.in, out: sums.out.add(new Prisma.Decimal(row.amount)) },
    { in: new Prisma.Decimal(0), out: new Prisma.Decimal(0) },
  );

  return {
    currency: context.currency,
    opening: decimalToString(opening),
    in: decimalToString(moved.in),
    out: decimalToString(moved.out),
    closing: decimalToString(running),
    movements,
  };
}

/**
 * One row per local day: opening, in, out, closing.
 *
 * Every day in the range appears, including days nothing moved — a gap in a
 * cash summary reads as missing data rather than as a quiet day, and the
 * closing balance still has to be carried across it.
 */
export async function cashSummaryByDay(range?: { start?: Date; end?: Date }): Promise<{ currency: string; days: CashDay[] }> {
  const context = await cashContext();
  const window = await resolveWindow(context, range);
  const from = effectiveFrom(context, window.start);

  const rows = await prisma.$queryRaw<{ date: Date; kind: CashMovementKind; amount: string }[]>`
    SELECT m.date, m.kind, m.amount FROM (${movementsSql(context, from, window.end)}) m
  `;

  // Bucketed in JavaScript rather than with `date_trunc`: the day a movement
  // belongs to is a local calendar day, and `localDateKey` is the one place
  // that conversion lives.
  const buckets = new Map<string, { in: Prisma.Decimal; out: Prisma.Decimal }>();
  for (const row of rows) {
    const key = localDateKey(row.date, context.timezone);
    const bucket = buckets.get(key) ?? { in: new Prisma.Decimal(0), out: new Prisma.Decimal(0) };
    const amount = new Prisma.Decimal(row.amount);
    if (isCashIn(row.kind)) bucket.in = bucket.in.add(amount);
    else bucket.out = bucket.out.add(amount);
    buckets.set(key, bucket);
  }

  let running = await cashBalanceAt(from);

  const days = enumerateDateKeys({ start: from ?? window.start, end: window.end }, context.timezone).map((date) => {
    const bucket = buckets.get(date) ?? { in: new Prisma.Decimal(0), out: new Prisma.Decimal(0) };
    const opening = running;
    running = opening.add(bucket.in).sub(bucket.out);
    return {
      date,
      opening: decimalToString(opening),
      in: decimalToString(bucket.in),
      out: decimalToString(bucket.out),
      closing: decimalToString(running),
    };
  });

  return { currency: context.currency, days };
}
