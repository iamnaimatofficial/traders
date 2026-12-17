# Deposit

Receive payments from many customers in one go — a booker handing in what a round
collected, a day's receipts entered in one sitting. Found on **Payments & credits →
Customer credits → Deposit**, for anyone with the *Receive payments* permission.

## Using it

1. Choose the **payment method** and, for money that went into a bank account, the
   **account**. Choose **received by** if an order booker collected it; leave it as
   "Nobody, paid at the shop" otherwise. These are said once and apply to every row.
2. Optionally type **handed in**, the cash you were given. It is only a check: the page
   tells you whether the rows add up to it, and never stops you saving.
3. **Add customers** with the box at the top: type part of a name, phone or address and
   press Enter. The cursor goes to that customer's **amount**; type it and press Enter to
   get back to the search box for the next one. Enter never saves the deposit.
4. Each row shows what the customer **owes now**, and warns when the amount is more than
   that ("Leaves an advance of …"). A **reference** (a receipt number, a cheque number) is
   optional and belongs to that customer's payment.
5. **Record deposit.** The result shows each customer's new balance, or the advance they
   now hold.

A customer can be on one row only; add the two amounts together.

## What gets recorded

For each row exactly what the single **Receive payment** box records: a payment and its
ledger entry, so balances, the payment log, bank-account activity and the WhatsApp
thank-you all work as they do for a payment made one at a time. A payment larger than the
balance is accepted and leaves the customer in advance.

The deposit is recorded **as of now**. There is no date to choose, as there is none on
Receive payment. Money taken on an earlier day is a separate feature if it is ever needed.

## Safety

- **All or nothing.** Every row is checked first and every problem is reported on its own
  row (an unknown or inactive customer, a missing amount), with a count at the bottom.
  Only a deposit with no problems is written, in one transaction.
- **Once.** The page makes a batch id when it opens, and each payment's request id is
  derived from it and the row's position. Sending the same deposit again — a double click,
  a retry after a dropped connection — answers with what the first send did instead of
  receiving the money twice. After a failed attempt the retry uses the same id; **Record
  another deposit** makes a new one. A repeat's balances are the balances as they stand
  now, not at the time.
- At most **200 customers** per deposit.

## Speed

A deposit is written in a handful of statements however many rows it has: the customers
are read together, then all the payments and all the ledger entries are inserted as two
batches. A booker's 40-customer round costs the same few round trips as 3.

## Endpoint

`POST /api/payments/deposit` — needs `payments.receive`.

```json
{
  "batchId": "uuid",
  "paymentMethod": "Cash",
  "paymentMethodId": "uuid (optional)",
  "bankAccountId": "uuid (optional; not for cash)",
  "receivedById": "uuid of an active order booker (optional)",
  "rows": [{ "customerId": "uuid", "amount": "2500", "reference": "text (optional)" }]
}
```

`201` with the result for a deposit recorded now, `200` with `replayed: true` for one
already recorded under that batch id, `422` with `rows.N.field` messages when any row is
wrong. Design and reasoning: [`superpowers/specs/2026-12-17-deposit-design.md`](./superpowers/specs/2026-12-17-deposit-design.md)
and the *Phase 5 notes* in [`ARCHITECTURE.md`](./ARCHITECTURE.md).
