import { createHash, randomUUID } from 'node:crypto';
import { LedgerEntryType, PaymentPartyType, Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { unprocessable } from '../../utils/app-error.js';
import { decimalToString, toDecimal } from '../../utils/numeric.js';
import { resolveBankAccount } from '../bank-accounts/bank-account.service.js';
import { resolvePaymentMethod } from '../payment-methods/payment-method.service.js';
import { resolveReceiver } from './payment.service.js';
import type { CreateDepositInput } from './payment.schema.js';

/**
 * Receiving money from many customers at once.
 *
 * Each row is exactly what receiving that one payment on its own would record: the same
 * `Payment`, the same ledger entry (the WhatsApp thank-you reads that entry, so a deposit
 * is thanked row by row with no code of its own), and the same rules for the method, the
 * bank account and the booker, which are the same functions, not copies. What differs is
 * how it is written:
 *
 *  - **All or nothing.** A deposit that is half recorded is worse than one that is not
 *    recorded, because nobody knows which half. Every row is checked first and every
 *    problem reported at once, each against its own row; only a deposit with no problems
 *    is written, in one transaction.
 *
 *  - **A few statements, not a few per row.** The customers are read together, the
 *    method, account and booker are resolved once, and the payments and their ledger
 *    entries are two batch inserts. On a database that is any distance away, a deposit of
 *    fifty customers is the same handful of round trips as a deposit of one.
 *
 *  - **Once.** The deposit carries a batch id the browser made when the page opened. Each
 *    payment's idempotency key is made from that id and the row's position, so the unique
 *    index on `Payment.clientRequestId` that already protects a single payment protects
 *    the deposit too — with no new column. Sending the same deposit again returns what
 *    the first send recorded; two copies arriving together record one, because the loser's
 *    insert is refused by that index and it answers with the winner's payments.
 *
 * The balances in the answer to a first send are worked out after the write. In the
 * answer to a repeat they are the balances as they stand now, as for a repeated single
 * payment.
 */

export interface DepositRowResult {
  /** Position in the request, from 0. */
  index: number;
  paymentId: string;
  customerId: string;
  customerName: string;
  amount: string;
  reference: string | null;
  balanceBefore: string;
  /** Negative means the customer is now in credit. */
  balanceAfter: string;
  /** True when the payment was more than was owed, leaving an advance. */
  leavesAdvance: boolean;
}

export interface DepositResult {
  batchId: string;
  /** True when this deposit had already been recorded and nothing was written now. */
  replayed: boolean;
  count: number;
  total: string;
  rows: DepositRowResult[];
}

type Client = Prisma.TransactionClient | typeof prisma;

/** The idempotency key of one payment in a deposit: stable for a batch id and a position. */
function requestIdFor(batchId: string, index: number): string {
  const hex = createHash('sha256').update(`deposit:${batchId}:${index}`).digest('hex');
  // Shaped as a version 4 UUID, because the column is a `uuid`.
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** What each customer's ledger adds up to now; positive means they owe the business. */
async function balancesOf(client: Client, customerIds: string[]): Promise<Map<string, Prisma.Decimal>> {
  const sums = await client.customerTransaction.groupBy({
    by: ['customerId'],
    where: { customerId: { in: customerIds } },
    _sum: { amount: true },
  });
  return new Map(sums.map((row) => [row.customerId, row._sum.amount ?? new Prisma.Decimal(0)]));
}

function summarise(batchId: string, replayed: boolean, rows: DepositRowResult[]): DepositResult {
  const total = rows.reduce((sum, row) => sum.add(toDecimal(row.amount)), new Prisma.Decimal(0));
  return { batchId, replayed, count: rows.length, total: decimalToString(total), rows };
}

export async function recordDeposit(input: CreateDepositInput, actorId: string): Promise<DepositResult> {
  const keys = input.rows.map((_, index) => requestIdFor(input.batchId, index));
  const alreadyRecorded = (client: Client) => client.payment.count({ where: { clientRequestId: { in: keys } } });

  let outcome: DepositResult;
  try {
    outcome = await prisma.$transaction(
      async (tx) => ((await alreadyRecorded(tx)) > 0 ? replay(tx, input.batchId, keys) : post(tx, input, keys, actorId)),
      { timeout: 60_000, maxWait: 10_000 },
    );
  } catch (error) {
    // Two copies of one deposit racing past the check both reach the insert. The unique
    // index refuses the loser, which then answers with the winner's payments rather than
    // an error nobody can act on.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002' && (await alreadyRecorded(prisma)) > 0) {
      return replay(prisma, input.batchId, keys);
    }
    throw error;
  }

  if (!outcome.replayed) {
    logger.info({ batchId: input.batchId, customers: outcome.count, total: outcome.total, by: actorId }, 'Deposit recorded');
  }
  return outcome;
}

async function post(
  tx: Prisma.TransactionClient,
  input: CreateDepositInput,
  keys: string[],
  actorId: string,
): Promise<DepositResult> {
  const customerIds = input.rows.map((row) => row.customerId);

  // Said once for the whole deposit, and refused as a whole: a method, account or booker
  // that is wrong is wrong for every row.
  const method = await resolvePaymentMethod(input, tx);
  const bank = await resolveBankAccount({ paymentMethodId: method.paymentMethodId, bankAccountId: input.bankAccountId }, tx);
  const receivedById = await resolveReceiver(tx, input.receivedById);

  // Read inside the transaction so a customer deactivated a moment ago cannot slip through.
  const customers = await tx.customer.findMany({
    where: { id: { in: customerIds } },
    select: { id: true, name: true, active: true },
  });
  const byId = new Map(customers.map((customer) => [customer.id, customer]));

  // Every problem, each on its own row, before anything is written.
  const problems: Record<string, string[]> = {};
  input.rows.forEach((row, index) => {
    const customer = byId.get(row.customerId);
    if (!customer) problems[`rows.${index}.customerId`] = ['That customer was not found.'];
    else if (!customer.active) {
      problems[`rows.${index}.customerId`] = ['That customer is inactive, so a payment cannot be recorded against them.'];
    }
  });
  const wrong = Object.keys(problems).length;
  if (wrong > 0) {
    throw unprocessable(
      `${wrong === 1 ? 'One row needs' : `${wrong} rows need`} attention. Nothing was recorded — fix ${wrong === 1 ? 'it' : 'them'} and send the deposit again.`,
      { fieldErrors: problems },
    );
  }

  const date = new Date();
  const paymentIds = input.rows.map(() => randomUUID());

  await tx.payment.createMany({
    data: input.rows.map((row, index) => ({
      id: paymentIds[index] as string,
      partyType: PaymentPartyType.CUSTOMER,
      customerId: row.customerId,
      amount: toDecimal(row.amount),
      date,
      ...method,
      ...bank,
      reference: row.reference ?? null,
      clientRequestId: keys[index] as string,
      receivedById,
      createdById: actorId,
    })),
  });

  // The ledger entry is what balances are derived from, and what the thank-you sweeper
  // reads: the shape is the single payment's, field for field.
  await tx.customerTransaction.createMany({
    data: input.rows.map((row, index) => ({
      customerId: row.customerId,
      type: LedgerEntryType.PAYMENT,
      amount: toDecimal(row.amount).negated(),
      referenceType: 'PAYMENT',
      referenceId: paymentIds[index] as string,
      notes: row.reference ? `Payment · ${row.reference}` : 'Payment',
      createdById: actorId,
    })),
  });

  const after = await balancesOf(tx, customerIds);
  return summarise(
    input.batchId,
    false,
    input.rows.map((row, index) => {
      const amount = toDecimal(row.amount);
      const balanceAfter = after.get(row.customerId) ?? new Prisma.Decimal(0);
      return {
        index,
        paymentId: paymentIds[index] as string,
        customerId: row.customerId,
        customerName: byId.get(row.customerId)?.name ?? '',
        amount: decimalToString(amount),
        reference: row.reference ?? null,
        balanceBefore: decimalToString(balanceAfter.add(amount)),
        balanceAfter: decimalToString(balanceAfter),
        leavesAdvance: balanceAfter.lt(0),
      };
    }),
  );
}

/** What an earlier send of this deposit recorded, in the order it was sent. */
async function replay(client: Client, batchId: string, keys: string[]): Promise<DepositResult> {
  const stored = await client.payment.findMany({
    where: { clientRequestId: { in: keys } },
    select: {
      id: true,
      customerId: true,
      amount: true,
      reference: true,
      clientRequestId: true,
      customer: { select: { name: true } },
    },
  });
  const position = new Map(keys.map((key, index) => [key, index]));
  const ordered = stored
    .map((row) => ({ ...row, index: position.get(row.clientRequestId ?? '') ?? 0 }))
    .sort((a, b) => a.index - b.index);

  const now = await balancesOf(
    client,
    ordered.map((row) => row.customerId).filter((id): id is string => id !== null),
  );
  logger.info({ batchId, customers: ordered.length }, 'Deposit request replayed; returning existing payments');

  return summarise(
    batchId,
    true,
    ordered.map((row) => {
      const balanceAfter = now.get(row.customerId ?? '') ?? new Prisma.Decimal(0);
      return {
        index: row.index,
        paymentId: row.id,
        customerId: row.customerId ?? '',
        customerName: row.customer?.name ?? '',
        amount: decimalToString(row.amount),
        reference: row.reference,
        balanceBefore: decimalToString(balanceAfter.add(row.amount)),
        balanceAfter: decimalToString(balanceAfter),
        leavesAdvance: balanceAfter.lt(0),
      };
    }),
  );
}
