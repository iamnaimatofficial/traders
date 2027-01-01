import { Prisma } from '@prisma/client';
import type { PayslipStatus, SalaryType } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { conflict, notFound, unprocessable } from '../../utils/app-error.js';
import { localDateKey } from '../../utils/date-range.js';
import { decimalToString, toDecimal } from '../../utils/numeric.js';
import { skipFor } from '../../utils/query.js';
import { ensureDefaultExpenseCategories } from '../expenses/expense-category.service.js';
import { formatMoney } from '../documents/format.js';
import { resolvePaymentMethod } from '../payment-methods/payment-method.service.js';
import { paysSalary } from '../users/pay.js';
import { commissionFor } from './commission.js';
import type { Commission, CommissionPart } from './commission.js';
import type { CreatePayslipInput, LineKind, ListPayslipsQuery, PayPayslipInput, PayslipLineInput, UpdatePayslipInput } from './payroll.schema.js';

/**
 * Payroll: who is paid what, what is taken off, and the payslip that says so.
 *
 * Three ideas keep it honest:
 *
 *  - **A payslip is a snapshot.** Name, role, base salary and every line are copied
 *    onto it when it is made, so it reads the same years later whatever happens to
 *    the employee record. Standing deductions are templates; the payslip copies
 *    them, and editing a template never touches a payslip already made.
 *  - **The server does the arithmetic.** A payslip is signed, so the client sends
 *    lines and the server computes every total.
 *  - **Paying records an expense.** Marking a payslip paid writes a "Salaries"
 *    expense for the net amount, so the cash book and the profit figures see the
 *    money leave — and marking it unpaid removes that expense again.
 */

const ADDITIONS: ReadonlySet<LineKind> = new Set(['BONUS', 'COMMISSION', 'ALLOWANCE']);
const SALARIES_CATEGORY = 'Salaries';

// --- Money ----------------------------------------------------------------------

export interface PayslipTotals {
  additions: Prisma.Decimal;
  deductions: Prisma.Decimal;
  net: Prisma.Decimal;
}

/** Totals for a base salary and a list of lines. Pure, so the sums can be tested alone. */
export function totalsOf(base: Prisma.Decimal, lines: readonly { kind: LineKind; amount: string }[]): PayslipTotals {
  let additions = new Prisma.Decimal(0);
  let deductions = new Prisma.Decimal(0);
  for (const line of lines) {
    const amount = toDecimal(line.amount);
    if (ADDITIONS.has(line.kind)) additions = additions.add(amount);
    else deductions = deductions.add(amount);
  }
  return { additions, deductions, net: base.add(additions).sub(deductions) };
}

function assertPayable(net: Prisma.Decimal, deductions: Prisma.Decimal): void {
  if (net.lt(0)) {
    throw unprocessable(
      `The deductions (${decimalToString(deductions)}) are more than the pay, so the net salary would be below zero.`,
      { fieldErrors: { lines: ['Reduce the deductions, or add the pay they are taken from.'] } },
    );
  }
  if (net.eq(0)) {
    throw unprocessable('There is nothing to pay: the net salary is zero.', {
      fieldErrors: { lines: ['A payslip needs a net salary above zero.'] },
    });
  }
}

// --- Time -----------------------------------------------------------------------

async function shopTimezone(): Promise<string> {
  const business = await prisma.business.findFirst({ select: { timezone: true }, orderBy: { createdAt: 'asc' } });
  return business?.timezone ?? 'Asia/Karachi';
}

/** The current month in the shop's own zone, YYYY-MM. */
export async function currentMonth(now = new Date()): Promise<string> {
  return localDateKey(now, await shopTimezone()).slice(0, 7);
}

export function monthLabel(month: string): string {
  const [year = 0, mon = 1] = month.split('-').map(Number);
  return new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year, mon - 1, 1)),
  );
}

/** Pay for a month that has not begun is not pay yet. */
async function assertMonthNotFuture(month: string, now = new Date()): Promise<void> {
  if (month > (await currentMonth(now))) {
    throw unprocessable('A payslip cannot be made for a month that has not started.', {
      fieldErrors: { month: ['Choose this month or an earlier one.'] },
    });
  }
}

// --- Views ----------------------------------------------------------------------

export interface PayslipLineView {
  id: string;
  kind: LineKind;
  title: string;
  amount: string;
}

export interface PayslipSummaryView {
  id: string;
  number: string;
  userId: string;
  periodMonth: string;
  employeeName: string;
  employeeRole: string | null;
  salaryType: SalaryType;
  baseSalary: string;
  additions: string;
  deductions: string;
  netSalary: string;
  status: PayslipStatus;
  paidAt: string | null;
  paidMethod: string | null;
  createdAt: string;
}

export interface PayslipView extends PayslipSummaryView {
  employeeCnic: string | null;
  notes: string | null;
  paidReference: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdByName: string;
  lines: PayslipLineView[];
}

type PayslipRow = Prisma.PayslipGetPayload<Record<string, never>>;
type PayslipWithLines = Prisma.PayslipGetPayload<{ include: { lines: true } }>;

function toSummary(row: PayslipRow): PayslipSummaryView {
  return {
    id: row.id,
    number: row.number,
    userId: row.userId,
    periodMonth: row.periodMonth,
    employeeName: row.employeeName,
    employeeRole: row.employeeRole,
    salaryType: row.salaryType,
    baseSalary: decimalToString(row.baseSalary),
    additions: decimalToString(row.additions),
    deductions: decimalToString(row.deductions),
    netSalary: decimalToString(row.netSalary),
    status: row.status,
    paidAt: row.paidAt?.toISOString() ?? null,
    paidMethod: row.paidMethod,
    createdAt: row.createdAt.toISOString(),
  };
}

function toView(row: PayslipWithLines): PayslipView {
  return {
    ...toSummary(row),
    employeeCnic: row.employeeCnic,
    notes: row.notes,
    paidReference: row.paidReference,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    cancelReason: row.cancelReason,
    createdByName: row.createdByName,
    lines: [...row.lines]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((line) => ({ id: line.id, kind: line.kind, title: line.title, amount: decimalToString(line.amount) })),
  };
}

// --- The monthly view -----------------------------------------------------------

export interface DeductionView {
  id: string;
  title: string;
  amount: string;
  active: boolean;
}

export interface EmployeePayrollRow {
  userId: string;
  name: string;
  roleName: string;
  active: boolean;
  salaryType: SalaryType;
  /** Zero for someone paid by commission alone. */
  baseSalary: string;
  commissionRate: string;
  recoveryRate: string;
  /** This month's commission so far. Null for someone paid a salary alone. */
  commission: Commission | null;
  deductions: DeductionView[];
  /** The standing deductions that are switched on. */
  standingDeductions: string;
  /** This month's payslip, if one has been made. */
  payslip: PayslipSummaryView | null;
  /**
   * What the pay would be before any bonus: the base salary and the commission so far,
   * less the standing deductions. Shown until a payslip exists, then the payslip's own net
   * takes over.
   */
  projectedNet: string;
}

export interface PayrollOverview {
  month: string;
  monthLabel: string;
  rows: EmployeePayrollRow[];
  summary: {
    employees: number;
    withPayslip: number;
    awaitingPayslip: number;
    /** Net pay across this month's payslips. */
    totalNet: string;
    paidNet: string;
    unpaidNet: string;
  };
}

export async function getOverview(month: string): Promise<PayrollOverview> {
  const users = await prisma.user.findMany({
    where: {
      OR: [{ active: true }, { payslips: { some: { periodMonth: month, status: { not: 'CANCELLED' } } } }],
    },
    orderBy: { name: 'asc' },
    select: {
      id: true,
      name: true,
      active: true,
      salaryType: true,
      salary: true,
      commissionRate: true,
      recoveryRate: true,
      role: { select: { name: true } },
      employeeDeductions: { orderBy: { createdAt: 'asc' } },
      payslips: { where: { periodMonth: month, status: { not: 'CANCELLED' } }, take: 1 },
    },
  });

  const commissions = await commissionFor(users, month, await shopTimezone());
  const zero = new Prisma.Decimal(0);
  let totalNet = zero;
  let paidNet = zero;
  let withPayslip = 0;

  const rows: EmployeePayrollRow[] = users.map((user) => {
    const base = paysSalary(user.salaryType) ? user.salary : zero;
    const commission = commissions.get(user.id) ?? null;
    const standing = user.employeeDeductions.filter((item) => item.active).reduce((sum, item) => sum.add(item.amount), zero);
    const payslip = user.payslips[0] ?? null;
    if (payslip) {
      withPayslip += 1;
      totalNet = totalNet.add(payslip.netSalary);
      if (payslip.status === 'PAID') paidNet = paidNet.add(payslip.netSalary);
    }
    return {
      userId: user.id,
      name: user.name,
      roleName: user.role.name,
      active: user.active,
      salaryType: user.salaryType,
      baseSalary: decimalToString(base),
      commissionRate: decimalToString(user.commissionRate),
      recoveryRate: decimalToString(user.recoveryRate),
      commission,
      deductions: user.employeeDeductions.map((item) => ({
        id: item.id,
        title: item.title,
        amount: decimalToString(item.amount),
        active: item.active,
      })),
      standingDeductions: decimalToString(standing),
      payslip: payslip ? toSummary(payslip) : null,
      projectedNet: decimalToString(base.add(commission?.total ?? 0).sub(standing)),
    };
  });

  return {
    month,
    monthLabel: monthLabel(month),
    rows,
    summary: {
      employees: rows.length,
      withPayslip,
      awaitingPayslip: rows.length - withPayslip,
      totalNet: decimalToString(totalNet),
      paidNet: decimalToString(paidNet),
      unpaidNet: decimalToString(totalNet.sub(paidNet)),
    },
  };
}

// --- Standing deductions and salary ----------------------------------------------

async function assertEmployee(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, active: true, salaryType: true, salary: true },
  });
  if (!user) throw notFound('That employee was not found.');
  return user;
}

export async function listDeductions(userId: string): Promise<DeductionView[]> {
  await assertEmployee(userId);
  const rows = await prisma.employeeDeduction.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } });
  return rows.map((row) => ({ id: row.id, title: row.title, amount: decimalToString(row.amount), active: row.active }));
}

export async function createDeduction(userId: string, input: { title: string; amount: string }): Promise<DeductionView> {
  await assertEmployee(userId);
  const row = await prisma.employeeDeduction.create({
    data: { userId, title: input.title, amount: toDecimal(input.amount) },
  });
  logger.info({ userId, deductionId: row.id }, 'Standing deduction added');
  return { id: row.id, title: row.title, amount: decimalToString(row.amount), active: row.active };
}

export async function updateDeduction(
  id: string,
  input: { title?: string; amount?: string; active?: boolean },
): Promise<DeductionView> {
  const existing = await prisma.employeeDeduction.findUnique({ where: { id }, select: { id: true } });
  if (!existing) throw notFound('That deduction was not found.');
  const row = await prisma.employeeDeduction.update({
    where: { id },
    data: {
      ...(input.title === undefined ? {} : { title: input.title }),
      ...(input.amount === undefined ? {} : { amount: toDecimal(input.amount) }),
      ...(input.active === undefined ? {} : { active: input.active }),
    },
  });
  return { id: row.id, title: row.title, amount: decimalToString(row.amount), active: row.active };
}

export async function deleteDeduction(id: string): Promise<void> {
  const result = await prisma.employeeDeduction.deleteMany({ where: { id } });
  if (result.count === 0) throw notFound('That deduction was not found.');
}

/**
 * Changes a salary.
 *
 * Only for someone who is paid one: a commission-paid employee has no salary to
 * change, and switching how a person is paid is an edit to their user record.
 * Payslips already made keep the figure they were made with.
 */
export async function setSalary(userId: string, salary: string): Promise<{ userId: string; baseSalary: string }> {
  const user = await assertEmployee(userId);
  if (!paysSalary(user.salaryType)) {
    throw unprocessable(`${user.name} is paid by commission, so there is no fixed salary to change here.`, {
      fieldErrors: { salary: ['Change how this person is paid from Settings → Users.'] },
    });
  }
  const updated = await prisma.user.update({ where: { id: userId }, data: { salary: toDecimal(salary) }, select: { salary: true } });
  logger.info({ userId }, 'Salary changed');
  return { userId, baseSalary: decimalToString(updated.salary) };
}

// --- Making a payslip -------------------------------------------------------------

export interface PayslipDraft {
  userId: string;
  name: string;
  roleName: string;
  month: string;
  monthLabel: string;
  salaryType: SalaryType;
  baseSalary: string;
  /** The employee's switched-on standing deductions, ready to be copied onto the payslip. */
  standingLines: PayslipLineView[];
  /** The month's commission and what it came from, or null when they are not paid commission. */
  commission: Commission | null;
  /** The same as payslip lines, one for each part that earned something. */
  commissionLines: PayslipLineView[];
  /** The month is not over, so the commission is only what it has come to so far. */
  monthOpen: boolean;
  /** A payslip that already exists for this month, which would stop a new one being made. */
  existing: PayslipSummaryView | null;
}

/** "Sales commission, 2% of 480,000": how it was worked out stays readable on the payslip. */
function commissionLines(commission: Commission | null): PayslipLineView[] {
  if (!commission) return [];
  const line = (id: string, name: string, part: CommissionPart): PayslipLineView => ({
    id: `commission-${id}`,
    kind: 'COMMISSION',
    title: `${name} commission, ${part.rate}% of ${formatMoney(part.base).replace(/\.00$/, '')}`,
    amount: part.amount,
  });
  return [line('sales', 'Sales', commission.sales), line('recovery', 'Recovery', commission.recovery)].filter(
    (entry) => entry.amount !== '0',
  );
}

/**
 * What the "create payslip" screen starts from.
 *
 * The commission lines are filled in for the person making the payslip, who can still
 * change or remove them: the payslip stores what was sent, not a figure worked out again.
 */
export async function getDraft(userId: string, month: string): Promise<PayslipDraft> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      active: true,
      salaryType: true,
      salary: true,
      commissionRate: true,
      recoveryRate: true,
      role: { select: { name: true } },
      employeeDeductions: { where: { active: true }, orderBy: { createdAt: 'asc' } },
      payslips: { where: { periodMonth: month, status: { not: 'CANCELLED' } }, take: 1 },
    },
  });
  if (!user) throw notFound('That employee was not found.');

  const commission = (await commissionFor([user], month, await shopTimezone())).get(user.id) ?? null;

  const existing = user.payslips[0];
  return {
    userId: user.id,
    name: user.name,
    roleName: user.role.name,
    month,
    monthLabel: monthLabel(month),
    salaryType: user.salaryType,
    baseSalary: decimalToString(paysSalary(user.salaryType) ? user.salary : new Prisma.Decimal(0)),
    standingLines: user.employeeDeductions.map((item, index) => ({
      id: `standing-${index}`,
      kind: 'DEDUCTION' as const,
      title: item.title,
      amount: decimalToString(item.amount),
    })),
    commission,
    commissionLines: commissionLines(commission),
    monthOpen: month === (await currentMonth()),
    existing: existing ? toSummary(existing) : null,
  };
}

function lineRows(lines: readonly PayslipLineInput[]) {
  return lines.map((line, index) => ({
    kind: line.kind,
    title: line.title,
    amount: toDecimal(line.amount),
    sortOrder: index,
  }));
}

export async function createPayslip(
  input: CreatePayslipInput,
  actor: { id: string; name: string },
  now = new Date(),
): Promise<PayslipView> {
  await assertMonthNotFuture(input.month, now);

  const id = await prisma.$transaction(async (tx) => {
    // One employee's payslips are made one at a time, so two people pressing Create
    // together cannot both pass the "none yet" check below.
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${input.userId}::uuid FOR UPDATE`;

    const user = await tx.user.findUnique({
      where: { id: input.userId },
      select: { id: true, name: true, active: true, cnic: true, salaryType: true, salary: true, role: { select: { name: true } } },
    });
    if (!user) throw notFound('That employee was not found.');
    if (!user.active) {
      throw unprocessable(`${user.name} is no longer active, so a new payslip cannot be made for them.`);
    }

    const already = await tx.payslip.findFirst({
      where: { userId: user.id, periodMonth: input.month, status: { not: 'CANCELLED' } },
      select: { number: true },
    });
    if (already) {
      throw conflict(`${user.name} already has a payslip for ${monthLabel(input.month)} (${already.number}).`);
    }

    const base = paysSalary(user.salaryType) ? user.salary : new Prisma.Decimal(0);
    const totals = totalsOf(base, input.lines);
    assertPayable(totals.net, totals.deductions);

    const business = await tx.business.findFirst({ select: { id: true }, orderBy: { createdAt: 'asc' } });
    if (!business) throw conflict('Business details are not set up yet.');
    const counter = await tx.business.update({
      where: { id: business.id },
      data: { nextPayslipNumber: { increment: 1 } },
      select: { nextPayslipNumber: true },
    });
    const number = `PS-${String(counter.nextPayslipNumber - 1).padStart(6, '0')}`;

    const payslip = await tx.payslip.create({
      data: {
        number,
        userId: user.id,
        periodMonth: input.month,
        employeeName: user.name,
        employeeRole: user.role.name,
        employeeCnic: user.cnic,
        salaryType: user.salaryType,
        baseSalary: base,
        additions: totals.additions,
        deductions: totals.deductions,
        netSalary: totals.net,
        notes: input.notes ?? null,
        createdById: actor.id,
        createdByName: actor.name,
        lines: { create: lineRows(input.lines) },
      },
      select: { id: true },
    });
    return payslip.id;
  });

  logger.info({ payslipId: id, userId: input.userId, month: input.month, by: actor.id }, 'Payslip created');
  return getPayslip(id);
}

async function loadPayslip(id: string): Promise<PayslipWithLines> {
  const row = await prisma.payslip.findUnique({ where: { id }, include: { lines: true } });
  if (!row) throw notFound('That payslip was not found.');
  return row;
}

export async function getPayslip(id: string): Promise<PayslipView> {
  return toView(await loadPayslip(id));
}

/** Changes the lines or notes of a payslip that has not been paid. The base salary stays as it was made. */
export async function updatePayslip(id: string, input: UpdatePayslipInput): Promise<PayslipView> {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Payslip" WHERE id = ${id}::uuid FOR UPDATE`;
    const existing = await tx.payslip.findUnique({ where: { id }, include: { lines: true } });
    if (!existing) throw notFound('That payslip was not found.');
    if (existing.status !== 'UNPAID') {
      throw conflict(
        existing.status === 'PAID'
          ? 'A paid payslip cannot be edited. Mark it unpaid first.'
          : 'A cancelled payslip cannot be edited.',
      );
    }

    const lines =
      input.lines ??
      existing.lines.map((line) => ({ kind: line.kind as LineKind, title: line.title, amount: decimalToString(line.amount) }));
    const totals = totalsOf(existing.baseSalary, lines);
    assertPayable(totals.net, totals.deductions);

    if (input.lines) {
      await tx.payslipLine.deleteMany({ where: { payslipId: id } });
      await tx.payslipLine.createMany({ data: lineRows(input.lines).map((line) => ({ ...line, payslipId: id })) });
    }
    await tx.payslip.update({
      where: { id },
      data: {
        additions: totals.additions,
        deductions: totals.deductions,
        netSalary: totals.net,
        ...(input.notes === undefined ? {} : { notes: input.notes }),
      },
    });
  });
  return getPayslip(id);
}

export async function markPaid(id: string, input: PayPayslipInput, actor: { id: string }, now = new Date()): Promise<PayslipView> {
  if (input.paidAt && input.paidAt.getTime() > now.getTime() + 60_000) {
    throw unprocessable('The payment date cannot be in the future.', { fieldErrors: { paidAt: ['Choose today or an earlier date.'] } });
  }

  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Payslip" WHERE id = ${id}::uuid FOR UPDATE`;
    const payslip = await tx.payslip.findUnique({ where: { id } });
    if (!payslip) throw notFound('That payslip was not found.');
    if (payslip.status === 'PAID') throw conflict('This payslip has already been paid.');
    if (payslip.status === 'CANCELLED') throw conflict('A cancelled payslip cannot be paid.');

    await ensureDefaultExpenseCategories(tx);
    const category = await tx.expenseCategory.findFirst({
      where: { name: { equals: SALARIES_CATEGORY, mode: 'insensitive' } },
      select: { id: true },
    });
    if (!category) throw conflict('The Salaries expense category is missing.');

    const method = await resolvePaymentMethod({ paymentMethod: input.paymentMethod, paymentMethodId: input.paymentMethodId }, tx);
    const paidAt = input.paidAt ?? now;

    // The money leaving is an expense like any other, so the cash book, the daily
    // cash summary and net profit all see it without knowing payroll exists.
    const expense = await tx.expense.create({
      data: {
        categoryId: category.id,
        amount: payslip.netSalary,
        date: paidAt,
        paymentMethod: method.paymentMethod,
        paymentMethodId: method.paymentMethodId,
        reference: input.reference ?? payslip.number,
        notes: `Salary — ${payslip.employeeName}, ${monthLabel(payslip.periodMonth)}`,
        createdById: actor.id,
      },
      select: { id: true },
    });

    await tx.payslip.update({
      where: { id },
      data: {
        status: 'PAID',
        paidAt,
        paidMethod: method.paymentMethod,
        paidReference: input.reference ?? null,
        expenseId: expense.id,
      },
    });
  });

  logger.info({ payslipId: id, by: actor.id }, 'Payslip marked paid');
  return getPayslip(id);
}

/** Undoes a payment: the payslip goes back to unpaid and the expense it recorded is removed. */
export async function markUnpaid(id: string, actor: { id: string }): Promise<PayslipView> {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Payslip" WHERE id = ${id}::uuid FOR UPDATE`;
    const payslip = await tx.payslip.findUnique({ where: { id } });
    if (!payslip) throw notFound('That payslip was not found.');
    if (payslip.status !== 'PAID') throw conflict('Only a paid payslip can be marked unpaid.');

    await tx.payslip.update({
      where: { id },
      data: { status: 'UNPAID', paidAt: null, paidMethod: null, paidReference: null, expenseId: null },
    });
    if (payslip.expenseId) await tx.expense.deleteMany({ where: { id: payslip.expenseId } });
  });

  logger.info({ payslipId: id, by: actor.id }, 'Payslip marked unpaid');
  return getPayslip(id);
}

export async function cancelPayslip(id: string, reason: string | null | undefined, now = new Date()): Promise<PayslipView> {
  const result = await prisma.payslip.updateMany({
    where: { id, status: 'UNPAID' },
    data: { status: 'CANCELLED', cancelledAt: now, cancelReason: reason ?? null },
  });
  if (result.count === 0) {
    const existing = await prisma.payslip.findUnique({ where: { id }, select: { status: true } });
    if (!existing) throw notFound('That payslip was not found.');
    throw conflict(
      existing.status === 'PAID'
        ? 'A paid payslip cannot be cancelled. Mark it unpaid first.'
        : 'This payslip is already cancelled.',
    );
  }
  return getPayslip(id);
}

// --- The record ---------------------------------------------------------------------

export async function listPayslips(query: ListPayslipsQuery): Promise<{ rows: PayslipSummaryView[]; total: number }> {
  const where: Prisma.PayslipWhereInput = {
    ...(query.month ? { periodMonth: query.month } : {}),
    ...(query.status === 'all' ? {} : { status: query.status }),
    ...(query.userId ? { userId: query.userId } : {}),
    ...(query.search
      ? {
          OR: [
            { employeeName: { contains: query.search, mode: 'insensitive' } },
            { number: { contains: query.search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
  const [rows, total] = await prisma.$transaction([
    prisma.payslip.findMany({
      where,
      orderBy: [{ periodMonth: 'desc' }, { createdAt: 'desc' }],
      skip: skipFor(query),
      take: query.pageSize,
    }),
    prisma.payslip.count({ where }),
  ]);
  return { rows: rows.map(toSummary), total };
}
