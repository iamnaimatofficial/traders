# Deposit: receive many customers' payments at once

Approved by the shop owner on 2026-12-17 ("Yes, build it") after the sketch below was shown.

## Intent

Receiving money today is one customer at a time (Payments & credits, Customer credits,
**Receive** on a row). A booker who comes back from a round with cash from many shops, or an
office entering a day's receipts, repeats that box for every customer. **Deposit** records many
customers' payments in one sitting.

## Goals

- One page, **Deposit**, reached from a button beside "Send reminders" on Customer credits, for
  anyone who may receive customer payments (`payments.receive`).
- Method, bank account and the booker who collected it ("Received by") are set once and apply to
  every row. A row is a customer, an amount and an optional reference.
- An optional **Handed in** total (client only) shows how far the rows are from the cash in hand.
  It never blocks saving.
- Saved all together or not at all. Pressing the button twice, or retrying after a dropped
  connection, records the deposit once.
- Every row becomes an ordinary payment with its own ledger entry, so balances, cash figures, the
  payment log and the automatic WhatsApp thank-you (which watches the ledger) behave exactly as
  they do for a single payment.
- After saving: a summary of what was recorded and each customer's new balance.

## Non-goals

- Splitting one amount across a customer's invoices. A payment in this app reduces a customer's
  whole balance and is not tied to invoices.
- Paying suppliers in bulk.
- Backdating. Like **Receive**, a deposit is recorded as of now (my call: the single dialog has no
  date either, and a date needs time-zone handling that is not worth carrying for a first version).
- Camera or file import of a deposit list.

## Anti-goals

- A deposit that is half recorded. Nobody could tell which half.
- A second way of posting money that drifts from the single payment: the same method, bank-account
  and booker rules apply, from the same functions.

## Approaches considered

1. **A page that posts many ordinary payments in one transaction (chosen).** Reuses the payment
   rules, no schema change, mirrors Stock's Bulk entry.
2. A new "Deposit" record that owns its payments (batch table, batch id on each payment). Gives a
   deposit a history of its own, but needs a migration and a second screen to browse it. Not asked
   for.
3. Calling the single payment route once per row from the browser. Not all-or-nothing and slow
   over a distant database.

## Decisions (mine, for the owner to check)

- **Name:** "Deposit", with the subtitle "Receive payments from many customers" so it is not read as
  a bank deposit or a customer advance.
- **One row per customer.** The method is shared, so two rows for one customer are one amount in
  two boxes. The page does not offer a customer twice and the server refuses it.
- **Replay safety without a migration:** the browser makes a batch id when the page opens. Each
  row's `clientRequestId` is derived from the batch id and the row's position, so the existing
  unique index on `Payment.clientRequestId` makes a second send return the first send's payments.
- **Limit:** 200 rows, as for Bulk stock entry.
- **Few statements, not a few per row:** customers are read together, the method, bank account and
  booker are resolved once, payments and ledger entries are written as two batch inserts.
- **Server owns the arithmetic.** The page shows totals for reassurance; balances in the summary
  come from the server.
- **Overpayment** is accepted, as for a single payment, with a warning on the row.

## Left to the builder

Exact class names and spacing follow the Bulk stock entry page.
