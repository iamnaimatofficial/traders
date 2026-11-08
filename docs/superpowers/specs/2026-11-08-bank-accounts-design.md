# Bank Accounts — Design (Part 1 of 4)

Date: 2026-11-08
Status: Draft, awaiting review

## Where this sits

This is the first of four parts of the recovery and messaging work:

1. **Bank accounts** — this document.
2. **Recovery engine** — the late rule and its reset, the reminder ladder (six reminders, then
   "Needs a visit"), the Warning mark, the settings and message language, and the thank-you and
   new-invoice messages.
3. **Payment image** — the overdue reminder image showing the customer, the amount due and the
   default bank account.
4. **Order booker messages** — the challan PDF plus the late-customer list at 3 PM the day before
   each route day, and the day-15 collection alert.

Part 3 reads the default bank account defined here. Nothing else depends on this part.

## Goal

Record which bank account money goes into or out of, so the shop can:

- see each account's details in one place,
- see how many payments, and how much, came into each account and went out of it over a period,
- give part 3 an account number to print on the payment image.

## Decisions already made

- Payment methods stay as they are (Cash, Bank transfer, JazzCash, …). A bank account is a separate
  record. A payment has a method, and also an account when the method is not cash.
- One account is the default. It is preselected wherever an account is chosen.
- No "bank balance" is shown. The app does not know an account's opening balance or any bank
  activity outside the app, so a balance figure would be wrong.

## Data

### New model `BankAccount`

| Field           | Type                 | Notes                                                    |
|-----------------|----------------------|----------------------------------------------------------|
| `id`            | uuid                 |                                                          |
| `bankName`      | string, required     | "Meezan Bank", "JazzCash". 1–80 characters.              |
| `accountTitle`  | string, required     | The name on the account. 1–120 characters.               |
| `accountNumber` | string, required     | As typed, trimmed. 4–40 characters. Unique among active accounts. |
| `iban`          | string, optional     | Stored without spaces and in upper case. Format checked: 2 letters, 2 digits, 11–30 letters or digits. |
| `isDefault`     | boolean              | At most one row is `true`. Enforced by a partial unique index (`WHERE "isDefault"`). |
| `active`        | boolean              | Deactivated, never deleted, like every other reference record. |
| `createdAt`, `updatedAt` |             |                                                          |

Rules:

- **Setting a default** clears the previous default in the same transaction.
- **The default cannot be deactivated.** Choose another default first. If it is the only active
  account, it can be deactivated, and the shop then has no default.
- **The first account created becomes the default** when no default exists.
- **Reactivating** an account never makes it the default.

### Changes to `Payment`

| Field              | Type              | Notes                                                 |
|--------------------|-------------------|-------------------------------------------------------|
| `bankAccountId`    | uuid, nullable    | FK to `BankAccount`, `onDelete: Restrict`. Indexed with `date`. |
| `bankAccountLabel` | string, nullable  | Snapshot taken when the payment is recorded: `"<bankName> · <accountNumber>"`. The same rule as the `paymentMethod` name snapshot: editing the account later never rewrites an old receipt. |

Existing payments get null in both fields. They are not backfilled, because there is nothing
reliable to guess from.

## Rules when a payment is recorded

This applies to every path that creates a `Payment`: receiving from a customer, paying a supplier,
and the paid amount taken on a sale (online and from the offline outbox).

1. **Cash method:** the request must not carry a `bankAccountId`. If it does, the request is
   refused with a field error on `bankAccountId`: "Cash does not go into a bank account."
2. **Non-cash method with a `bankAccountId`:** the account must exist and be active. Otherwise the
   field error is "Choose an active bank account."
3. **Non-cash method without a `bankAccountId`:** the server uses the current default account. If
   there is no default, the payment is saved without an account. This keeps old clients, the
   offline outbox and API callers working, and means the shop never has a payment refused because
   no account has been set up yet.
4. The label snapshot is written in the same transaction as the payment.

Expenses and payslips also record a payment method, but they are out of scope for this part (see
"Not in this part").

## API

All routes are under `/api/bank-accounts`.

| Method & path                 | Permission                                         | Purpose |
|-------------------------------|----------------------------------------------------|---------|
| `GET /`                       | signed in                                          | List. `?active=true` for pickers. Default first, then by bank name. |
| `POST /`                      | `business.manage`                                  | Create. |
| `PATCH /:id`                  | `business.manage`                                  | Edit fields, `active`, or `isDefault: true`. |
| `GET /summary?from&to`        | `payments.view`                                    | One row per account (inactive accounts included only when they have payments in the range), plus a "Not recorded" row for non-cash payments with no account. Each row has received count and total (customer payments) and paid-out count and total (supplier payments). The dates are local shop dates, using the same range handling as the payment log. |
| `GET /:id/payments?from&to&page` | `payments.view`                                 | The payments in or out of one account, newest first, paginated like the payment log. `id=none` lists the "Not recorded" ones. |

Payment create endpoints accept an optional `bankAccountId`. Payment list and detail responses
include `bankAccountId` and `bankAccountLabel`.

## Screens

### Settings → Bank accounts (new panel, next to Payment methods)

- A list of the accounts with the default marked. Each row has Edit, Make default, and
  Deactivate/Reactivate.
- An Add/Edit dialog with the four fields. The IBAN is shown grouped in fours.
- Deactivating the default is disabled, with the hint "Choose another default first."
- Visible to `business.manage`.

### Money → Bank accounts (new page)

- A date range control, the same component and default as the payment log.
- One card per account: bank name, title, account number, IBAN, a copy button for the number,
  received (count and total) and paid out (count and total).
- A "Not recorded" card when such payments exist in the range.
- Clicking a card opens the list of that account's payments in the range.
- Visible to `payments.view`.

### Account picker in payment forms

- It appears under the payment method in the receive-payment dialog, the supplier payment dialog,
  and the sale form's paid-amount section, only when the chosen method is not cash.
- The default account is preselected. Like the method picker, it waits for the list to load before
  choosing, so it never picks something and then changes it.
- If no accounts exist, no picker is shown, and the server rule above applies.
- **Offline:** the active accounts are added to the device snapshot used by the sale form, so the
  picker works offline. A queued sale carries the chosen `bankAccountId`. If the account was
  deactivated before the sale syncs, the sync gets the field error and shows the sale in the outbox
  as needing attention, the same way other validation errors are already shown.

### Payment log

- A new "Account" column shows `bankAccountLabel`, or "—" when it is empty.

## Errors

- Field errors use the existing `fieldErrors` shape (for example `bankAccountId`).
- A unique-violation on `accountNumber` among active accounts returns
  "Another active account already has this number."
- Trying to deactivate the default returns 409: "Choose another default before deactivating this
  account."

## Testing

Server integration tests (vitest + supertest, real database, like the existing suites):

- Create, edit, deactivate, reactivate. The first account becomes the default.
- Make default switches the default atomically. Exactly one default stays after concurrent
  make-default calls.
- Deactivating the default is refused.
- A duplicate active account number is refused. The same number on an inactive account is allowed.
- A customer payment with a non-cash method and an explicit account stores the id and the label.
- A non-cash payment without an account falls back to the default, or to null when there is no
  default.
- A cash payment carrying an account is refused with a field error.
- An inactive account is refused.
- The paid amount on a sale (`invoice.service`) follows the same rules, including the offline
  `clientRequestId` path.
- Summary totals: received versus paid out, the date range edges in shop time, the "Not recorded"
  row, and an inactive account with payments in range is still listed.
- Permissions: no `business.manage` gives 403 on create or edit, and no `payments.view` gives 403
  on summary.
- Editing an account does not change `bankAccountLabel` on existing payments.

Client tests (vitest + Testing Library):

- The settings panel: list, add, make default, and deactivate disabled for the default.
- The picker is hidden for Cash and shown for Bank transfer with the default preselected. It
  doesn't pick before the list loads.
- The bank accounts page renders the cards and totals and opens an account's payments.
- An offline queued sale keeps `bankAccountId`.

## Not in this part

- Linking expenses and payslips to a bank account. This can be added later with the same picker.
- Bank balances, statements and reconciliation.
- Printing the account on receipts or invoices.
- The payment image (part 3).
