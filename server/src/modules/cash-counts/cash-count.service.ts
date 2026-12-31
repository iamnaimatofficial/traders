import { Prisma } from '@prisma/client';
import type { CashCountStatus, CashCountUse } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { conflict, notFound } from '../../utils/app-error.js';
import { dayRange } from '../../utils/date-range.js';
import { decimalToString, toDecimal } from '../../utils/numeric.js';
import { cashPosition } from '../cash/cash.service.js';
import type { FinalizeInput, ListCashCountsQuery, SaveDraftInput } from './cash-count.schema.js';

/**
 * Counting the notes in the drawer.
 *
 * Cash in hand already holds every cash sale, so a counted drawer must never be added on
 * top of it. Finalizing therefore says what the cash is: the whole drawer, which moves cash
 * in hand to the counted amount and records the difference, or money put in from outside,
 * which goes on top. Either way the effect is one signed `adjustment` that `cash.service`
 * reads as a movement, so no figure is stored that could later disagree with the sum.
 */

const countSelect = {
  id: true,
  status: true,
  use: true,
  cashTotal: true,
  noteCount: true,
  bankAmount: true,
  expectedCash: true,
  adjustment: true,
  note: true,
  countedAt: true,
  updatedAt: true,
  countedById: true,
  countedBy: { select: { name: true } },
  lines: { select: { denomination: true, quantity: true }, orderBy: { denomination: 'desc' } },
} satisfies Prisma.CashCountSelect;

type CountRow = Prisma.CashCountGetPayload<{ select: typeof countSelect }>;

export interface CashCountView {
  id: string;
  status: CashCountStatus;
  use: CashCountUse | null;
  lines: { denomination: number; quantity: number }[];
  noteCount: number;
  cashTotal: string;
  bankAmount: string;
  grandTotal: string;
  /** Counted less expected, for a count of the whole drawer; null otherwise. */
  difference: string | null;
  note: string | null;
  countedByName: string;
  /** When it was finalized, or a draft was last saved. */
  at: Date;
}

function toView(row: CountRow): CashCountView {
  return {
    id: row.id,
    status: row.status,
    use: row.use,
    lines: row.lines,
    noteCount: row.noteCount,
    cashTotal: decimalToString(row.cashTotal),
    bankAmount: decimalToString(row.bankAmount),
    grandTotal: decimalToString(row.cashTotal.add(row.bankAmount)),
    difference: row.use === 'DRAWER' ? decimalToString(row.adjustment) : null,
    note: row.note,
    countedByName: row.countedBy.name,
    at: row.countedAt ?? row.updatedAt,
  };
}

const cashTotalOf = (lines: SaveDraftInput['lines']) =>
  lines.reduce((sum, line) => sum.add(new Prisma.Decimal(line.denomination).mul(line.quantity)), new Prisma.Decimal(0));

const figures = (input: SaveDraftInput) => ({
  cashTotal: cashTotalOf(input.lines),
  noteCount: input.lines.reduce((sum, line) => sum + line.quantity, 0),
  bankAmount: toDecimal(input.bankAmount),
});

/**
 * Takes the business row, so counts are written one at a time. Two people finalizing
 * together would otherwise both correct the same difference.
 */
async function lockCash(tx: Prisma.TransactionClient): Promise<string> {
  const rows = await tx.$queryRaw<{ timezone: string }[]>`
    SELECT timezone FROM "Business" ORDER BY "createdAt" ASC LIMIT 1 FOR UPDATE
  `;
  if (!rows[0]) throw conflict('Business settings have not been initialised. Complete first-run setup.');
  return rows[0].timezone;
}

/** Writes the count with its lines, whether or not a draft of it is already there. */
async function write(
  tx: Prisma.TransactionClient,
  id: string,
  input: SaveDraftInput,
  data: Omit<Prisma.CashCountUncheckedCreateInput, 'id' | 'cashTotal' | 'noteCount' | 'lines'>,
): Promise<CashCountView> {
  const values = { ...data, ...figures(input) };
  await tx.cashCountLine.deleteMany({ where: { countId: id } });
  const row = await tx.cashCount.upsert({
    where: { id },
    create: { id, ...values, lines: { create: input.lines } },
    update: { ...values, lines: { create: input.lines } },
    select: countSelect,
  });
  return toView(row);
}

/** Saves a new draft, or saves over one that is still a draft. */
export async function saveDraft(id: string, input: SaveDraftInput, actorId: string): Promise<CashCountView> {
  return prisma.$transaction(async (tx) => {
    await lockCash(tx);
    const existing = await tx.cashCount.findUnique({ where: { id }, select: { status: true } });
    if (existing?.status === 'FINAL') throw conflict('This count is already finalized, so it cannot be changed.');
    return write(tx, id, input, { countedById: actorId });
  });
}

/** Whether a finalized count is the very one being sent again, after its answer was lost. */
function isSameRequest(row: CountRow, input: FinalizeInput, actorId: string): boolean {
  const sent = figures(input);
  return (
    row.countedById === actorId &&
    row.use === input.use &&
    row.cashTotal.equals(sent.cashTotal) &&
    row.bankAmount.equals(sent.bankAmount)
  );
}

export async function finalizeCount(
  id: string,
  input: FinalizeInput,
  actorId: string,
  now = new Date(),
): Promise<CashCountView> {
  return prisma.$transaction(async (tx) => {
    const timezone = await lockCash(tx);

    const existing = await tx.cashCount.findUnique({ where: { id }, select: countSelect });
    if (existing?.status === 'FINAL') {
      if (isSameRequest(existing, input, actorId)) return toView(existing);
      throw conflict('This count is already finalized, so it cannot be changed.');
    }

    const expected = new Prisma.Decimal((await cashPosition(dayRange(now, timezone), tx)).inHand);
    if (input.use === 'DRAWER' && !expected.equals(input.expectedCash!)) {
      throw conflict("Today's cash changed while you were counting. Check the new difference, then finalize again.");
    }

    const counted = cashTotalOf(input.lines);
    const adjustment =
      input.use === 'DRAWER' ? counted.sub(expected) : input.use === 'EXTRA' ? counted : new Prisma.Decimal(0);

    return write(tx, id, input, {
      status: 'FINAL',
      use: input.use,
      expectedCash: expected,
      adjustment,
      note: input.note ?? null,
      countedAt: now,
      countedById: actorId,
    });
  });
}

/** Removes a draft. A finalized count is part of the cash book and stays. */
export async function deleteDraft(id: string): Promise<void> {
  const { count } = await prisma.cashCount.deleteMany({ where: { id, status: 'DRAFT' } });
  if (count > 0) return;
  const row = await prisma.cashCount.findUnique({ where: { id }, select: { id: true } });
  if (!row) throw notFound('That cash count was not found.');
  throw conflict('This count is already finalized, so it cannot be removed.');
}

export async function listCounts(query: ListCashCountsQuery): Promise<{ rows: CashCountView[]; total: number }> {
  const [rows, total] = await Promise.all([
    prisma.cashCount.findMany({
      select: countSelect,
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.cashCount.count(),
  ]);
  return { rows: rows.map(toView), total };
}

export interface LastCount {
  at: Date;
  use: CashCountUse;
  cashTotal: string;
  difference: string | null;
}

/** Today's latest finalized count that touched cash in hand, or null. */
export async function lastCountToday(range: { start: Date; end: Date }): Promise<LastCount | null> {
  const row = await prisma.cashCount.findFirst({
    where: { status: 'FINAL', use: { in: ['DRAWER', 'EXTRA'] }, countedAt: { gte: range.start, lt: range.end } },
    orderBy: { countedAt: 'desc' },
    select: countSelect,
  });
  if (!row) return null;
  const { at, cashTotal, difference } = toView(row);
  return { at, use: row.use!, cashTotal, difference };
}

/** What the counting screen compares with: the same figure as the dashboard's cash in hand. */
export async function cashNow(now = new Date()): Promise<{ inHand: string }> {
  const business = await prisma.business.findFirst({ select: { timezone: true }, orderBy: { createdAt: 'asc' } });
  if (!business) throw conflict('Business settings have not been initialised. Complete first-run setup.');
  const { inHand } = await cashPosition(dayRange(now, business.timezone));
  return { inHand };
}
