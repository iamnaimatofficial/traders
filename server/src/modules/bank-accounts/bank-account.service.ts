import { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { conflict, duplicateField, notFound, unprocessable } from '../../utils/app-error.js';
import type {
  CreateBankAccountInput,
  ListBankAccountsQuery,
  UpdateBankAccountInput,
} from './bank-account.schema.js';

/**
 * Bank-account administration.
 *
 * An account is where money goes into or comes out of; the payment method says
 * how it moved. Each account also names the method that reaches it — Bank for a
 * bank account, JazzCash or Easypaisa for a mobile wallet — so a payment taken by
 * that method can be sent to it. Accounts are deactivated rather than deleted
 * because payments refer to them.
 *
 * Three invariants hold the whole feature together, and all are guarded by
 * constraints in the migration rather than by a check here. A check written in
 * the service reads and then writes, and two requests that interleave between
 * the read and the write both pass it. The database cannot be raced, so the
 * service does the sensible thing and lets it have the last word, translating
 * its refusal into something an operator can act on:
 *
 *  - `BankAccount_single_default` — at most one account is the default.
 *  - `BankAccount_active_number` — an account number is unique among active
 *    accounts, so a closed account's number can be reused.
 *  - `BankAccount_default_is_active` — the default is never inactive, even when
 *    one request retires an account while another promotes it.
 */

const bankAccountSelect = {
  id: true,
  bankName: true,
  accountTitle: true,
  accountNumber: true,
  iban: true,
  paymentMethod: { select: { id: true, name: true } },
  isDefault: true,
  active: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.BankAccountSelect;

/**
 * The default first, then by name. The list, the pickers and the choice of an
 * account for a payment that names none all read accounts in this order, so the
 * account a form starts on is the one the server would have chosen.
 */
const accountOrder = [
  { isDefault: 'desc' },
  { bankName: 'asc' },
  { createdAt: 'asc' },
] satisfies Prisma.BankAccountOrderByWithRelationInput[];

export interface BankAccountView {
  id: string;
  bankName: string;
  accountTitle: string;
  accountNumber: string;
  /** Stored without spaces and in upper case. */
  iban: string | null;
  /**
   * The method that reaches it: Bank, JazzCash, Easypaisa. Null only on an account
   * from before accounts named one, that the migration could not place.
   */
  paymentMethod: { id: string; name: string } | null;
  /** At most one account is the default, and it is always active. */
  isDefault: boolean;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * The text stored on a payment to say which account it went through: bank name
 * and account number. A snapshot, like the payment method's name, so editing the
 * account later never rewrites an old receipt.
 */
export function bankAccountLabel(row: { bankName: string; accountNumber: string }): string {
  return `${row.bankName} · ${row.accountNumber}`;
}

type Client = Prisma.TransactionClient | typeof prisma;

/**
 * Works out which account, if any, a payment being recorded goes through.
 *
 * Returns both halves of the pair a payment carries: the foreign key the account
 * reports read, and the label snapshotted beside it so renaming the account later
 * cannot rewrite an old receipt. The caller spreads the result into the payment's
 * `data`, inside the same transaction, so a refusal rolls the whole payment back.
 *
 * The rules, in order:
 *
 *  - Cash never goes into a bank account. An account sent with a cash payment is
 *    refused rather than quietly dropped — the operator believes the money went
 *    to the bank, and a silent drop would leave the books saying otherwise.
 *  - A method that matched nothing (`paymentMethodId` is null — free text such as
 *    "Cheque") is treated as not cash, the same stance the cash figure takes: it
 *    did not go through the drawer, so it is a bank payment.
 *  - A non-cash payment naming an account needs that account to exist and be
 *    active. The two are one message on purpose; the operator's remedy is the
 *    same, and a retired account's existence is not worth distinguishing.
 *  - A non-cash payment naming none goes to an account of its own method — a
 *    JazzCash payment to the JazzCash wallet, the default if it is one, otherwise
 *    the first in list order. A method with no accounts of its own (Other, a
 *    cheque, free text) goes to the default account. With neither it is saved
 *    without one rather than refused, so a shop that has not set accounts up
 *    yet — or an older client, or the offline outbox — never has a payment
 *    turned away for it. The payment forms start their account picker on the
 *    same choice.
 */
export async function resolveBankAccount(
  input: { paymentMethodId: string | null; bankAccountId?: string },
  client: Client = prisma,
): Promise<{ bankAccountId: string | null; bankAccountLabel: string | null }> {
  const method = input.paymentMethodId
    ? await client.paymentMethod.findUnique({ where: { id: input.paymentMethodId }, select: { isCash: true } })
    : null;
  const isCash = method?.isCash ?? false;

  if (isCash) {
    if (input.bankAccountId) {
      throw unprocessable('Cash does not go into a bank account.', {
        fieldErrors: { bankAccountId: ['Cash does not go into a bank account.'] },
      });
    }
    return { bankAccountId: null, bankAccountLabel: null };
  }

  const select = { id: true, bankName: true, accountNumber: true, active: true } as const;
  const methodAccount =
    !input.bankAccountId && input.paymentMethodId
      ? await client.bankAccount.findFirst({
          where: { active: true, paymentMethodId: input.paymentMethodId },
          select,
          orderBy: accountOrder,
        })
      : null;
  const account = input.bankAccountId
    ? await client.bankAccount.findUnique({ where: { id: input.bankAccountId }, select })
    : (methodAccount ?? (await client.bankAccount.findFirst({ where: { isDefault: true, active: true }, select })));

  if (input.bankAccountId && (!account || !account.active)) {
    throw unprocessable('Choose an active bank account.', {
      fieldErrors: { bankAccountId: ['Choose an active bank account.'] },
    });
  }
  if (!account) return { bankAccountId: null, bankAccountLabel: null };

  return { bankAccountId: account.id, bankAccountLabel: bankAccountLabel(account) };
}

const SINGLE_DEFAULT_INDEX = 'BankAccount_single_default';
const ACTIVE_NUMBER_INDEX = 'BankAccount_active_number';
const DEFAULT_IS_ACTIVE_CHECK = 'BankAccount_default_is_active';

/**
 * Whether an error is Postgres refusing a row on the named unique index.
 *
 * Prisma reports a violation of a partial index — which it does not know about —
 * as a bare `P2002` with no column list, and with the driver adapter the index
 * name sits a few levels down in `meta`. Looking for the name anywhere in `meta`
 * keeps this working if that nesting shifts between Prisma releases, and the
 * names are specific enough that a stray match is not a concern.
 */
function violatesIndex(error: unknown, indexName: string): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002' &&
    JSON.stringify(error.meta ?? {}).includes(indexName)
  );
}

/**
 * Whether an error is Postgres refusing a row on the named CHECK constraint.
 *
 * Prisma has no error code of its own for a check violation. With the driver
 * adapter it arrives as a known request error (currently `P2039`) whose `meta`
 * carries the adapter's error, with Postgres's `23514` and the constraint name
 * in its message. The name is matched for the same reason as in `violatesIndex`:
 * it is specific, and the nesting is not worth depending on.
 */
function violatesCheck(error: unknown, constraintName: string): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    JSON.stringify(error.meta ?? {}).includes(constraintName)
  );
}

/** Rethrows a write failure in the words the operator should see. */
function rethrowWriteError(error: unknown): never {
  // A request retired an account while another made it the default. Same remedy
  // as the single-default race, so the same answer.
  if (violatesIndex(error, SINGLE_DEFAULT_INDEX) || violatesCheck(error, DEFAULT_IS_ACTIVE_CHECK)) {
    throw conflict('Another change to the default happened at the same time. Try again.');
  }
  if (violatesIndex(error, ACTIVE_NUMBER_INDEX)) {
    throw duplicateField('accountNumber', 'Another active account already has this number.');
  }
  throw error;
}

/**
 * Checks the method an account is being given: one the shop offers, and not cash.
 *
 * "Missing" and "retired" are one message, as they are for the account on a
 * payment — the administrator's remedy is the same. Cash is refused because money
 * in the drawer is in no account, and an account reached by cash would never be
 * offered: the payment forms ask for an account only when the method is not cash.
 */
async function assertAccountMethod(paymentMethodId: string, client: Client): Promise<void> {
  const method = await client.paymentMethod.findUnique({
    where: { id: paymentMethodId },
    select: { isCash: true, active: true },
  });
  if (!method || !method.active) {
    throw unprocessable('Choose an active payment method.', {
      fieldErrors: { paymentMethodId: ['Choose an active payment method.'] },
    });
  }
  if (method.isCash) {
    throw unprocessable('Cash does not go into a bank account.', {
      fieldErrors: { paymentMethodId: ['Cash does not go into a bank account. Choose Bank or a wallet.'] },
    });
  }
}

/**
 * Every account, or only the active or inactive ones, default first.
 *
 * Not paginated: a shop has a handful of accounts, and the list doubles as the
 * picker in every payment form.
 */
export async function listBankAccounts(query: ListBankAccountsQuery): Promise<BankAccountView[]> {
  return prisma.bankAccount.findMany({
    where: query.active === undefined ? {} : { active: query.active },
    select: bankAccountSelect,
    orderBy: accountOrder,
  });
}

export async function createBankAccount(input: CreateBankAccountInput): Promise<BankAccountView> {
  try {
    const row = await prisma.$transaction(async (tx) => {
      await assertAccountMethod(input.paymentMethodId, tx);

      // The first account, or the first after the default was retired, becomes
      // the default. If two creates both see no default and both try, the unique
      // index lets one through and the other is told to try again.
      const hasDefault = (await tx.bankAccount.count({ where: { isDefault: true, active: true } })) > 0;

      return tx.bankAccount.create({
        data: {
          bankName: input.bankName,
          accountTitle: input.accountTitle,
          accountNumber: input.accountNumber,
          iban: input.iban ?? null,
          paymentMethodId: input.paymentMethodId,
          isDefault: !hasDefault,
        },
        select: bankAccountSelect,
      });
    });

    logger.info({ bankAccountId: row.id, isDefault: row.isDefault }, 'Bank account created');
    return row;
  } catch (error) {
    return rethrowWriteError(error);
  }
}

export async function updateBankAccount(id: string, input: UpdateBankAccountInput): Promise<BankAccountView> {
  try {
    const row = await prisma.$transaction(async (tx) => {
      const existing = await tx.bankAccount.findUnique({
        where: { id },
        select: { isDefault: true, active: true, paymentMethodId: true },
      });
      if (!existing) throw notFound('That bank account was not found.');

      // Checked only when it changes, so an account whose method has since been
      // retired can still be edited in every other respect.
      const newMethodId = input.paymentMethodId === existing.paymentMethodId ? undefined : input.paymentMethodId;
      if (newMethodId !== undefined) await assertAccountMethod(newMethodId, tx);

      const data: Prisma.BankAccountUpdateInput = {
        ...(input.bankName === undefined ? {} : { bankName: input.bankName }),
        ...(input.accountTitle === undefined ? {} : { accountTitle: input.accountTitle }),
        ...(input.accountNumber === undefined ? {} : { accountNumber: input.accountNumber }),
        // `null` is a value here: it clears the IBAN. Only `undefined` leaves it alone.
        ...(input.iban === undefined ? {} : { iban: input.iban }),
        ...(newMethodId === undefined ? {} : { paymentMethod: { connect: { id: newMethodId } } }),
        ...(input.active === undefined ? {} : { active: input.active }),
      };

      if (input.isDefault) {
        // The default is always active. Reactivating and promoting in one edit is
        // fine; promoting an account that stays inactive is not.
        if (!(input.active ?? existing.active)) {
          throw unprocessable('An inactive account cannot be the default.', {
            fieldErrors: { isDefault: ['Reactivate this account before making it the default.'] },
          });
        }

        // Clear the old default, then set the new one. Both happen in this
        // transaction so a reader never sees none or two — and if a concurrent
        // request does the same, the unique index refuses the second.
        await tx.bankAccount.updateMany({
          where: { isDefault: true, id: { not: id } },
          data: { isDefault: false },
        });
        data.isDefault = true;
      }

      if (existing.isDefault && input.active === false) {
        // The default cannot be retired while another account could take over.
        // When it is the only active account there is nobody to hand the role
        // to, so it goes with it and the shop is left without a default.
        const successors = await tx.bankAccount.count({ where: { active: true, id: { not: id } } });
        if (successors > 0) throw conflict('Choose another default before deactivating this account.');
        data.isDefault = false;
      }

      // Reactivating or deactivating any other account leaves `isDefault` alone,
      // so a reactivated account is never promoted by the act of coming back.
      return tx.bankAccount.update({ where: { id }, data, select: bankAccountSelect });
    });

    logger.info({ bankAccountId: row.id, isDefault: row.isDefault, active: row.active }, 'Bank account updated');
    return row;
  } catch (error) {
    return rethrowWriteError(error);
  }
}
