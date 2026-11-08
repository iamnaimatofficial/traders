# Bank accounts

Keep the shop's bank accounts in one place, and record which account each bank payment
went into or came out of. Then you can see, for any stretch of time, how many payments
and how much money came in and went out through each account.

The accounts are set up in **Settings → Reference data → Bank accounts**. The summary is
the **Bank accounts** page in the sidebar, under **Operations**, next to *Payments &
credits*.

## Who can do what

| To do this | You need |
|---|---|
| Add, edit, make default, deactivate or reactivate an account | *Manage business settings*, and *Manage reference data* to open the Reference data tab |
| Open the Bank accounts page and see the Account column in the payment log | *View payments* |
| Choose an account when receiving, paying or selling | the permission you already need for that: *Receive customer payments*, *Pay suppliers* or *Create invoices* |

Anyone who can take or make a payment can pick an account in its form. Only people who
manage business settings can change the accounts.

## Setting up your accounts

1. Go to **Settings → Reference data** and find the **Bank accounts** panel.
2. Choose **Add account** and fill in:
   - **Bank name**, for example Meezan Bank or JazzCash.
   - **Account title**, the name the account is held in.
   - **Account number**. Two active accounts cannot have the same number. If you close an
     account, its number can be used again.
   - **IBAN** (optional). Spaces and capital letters do not matter. It is shown in groups
     of four, the way it is printed on a cheque book.
3. **Create account.**

Each row has **Edit**, **Make default** and **Deactivate** (or **Reactivate**).

## The default account

One account is the **default**. It is the account chosen for you whenever you record a
bank payment, so most of the time you do not need to pick anything.

- The **first account** you add becomes the default on its own.
- **Make default** moves the default to another account. There is only ever one.
- The default **cannot be deactivated** while another active account exists. Choose a
  different default first. If it is your only active account, it can be deactivated, and
  the shop is then left with no default.
- **Reactivating** an account never makes it the default. If you want it to be, press
  **Make default** afterwards. An inactive account cannot be the default, so the button
  only appears on active accounts.
- If you have no default (every account was deactivated and one was brought back, say),
  the payment forms start on the first active account instead.

Accounts are never deleted, because old payments refer to them. Deactivating one takes it
out of the lists in the payment forms and keeps its history.

## Which payments ask for an account

Whenever the payment method is **not cash**, the form shows a **Bank account** choice
under the method. This happens in:

- **Receiving money from a customer.**
- **Paying a supplier.**
- **The paid amount on a sale**, including a sale that is saved to the outbox while the
  connection is down. The choice shows once an amount is being paid now; a sale entirely on
  credit takes no money, so it has no account.

The default account is already selected. Change it if the money went somewhere else.

A **draft** has no account choice of its own. When a draft is posted, a paid amount goes
through the shop's default payment method, and if that method is not cash, into the default
account.

**Cash never takes an account.** The choice disappears when the method is cash. Cash stays
in the drawer, and the cash book already tracks it. Which methods count as cash is set in
**Settings → Reference data → Payment methods**, under *Counts as cash*.

If the shop has no bank accounts yet, no choice is shown and nothing changes: the payment
is saved as it always was.

### When no account is chosen

You never get a payment turned away because of the account. If a bank payment arrives
with no account named, for instance from an older saved sale or another program:

1. The **default account** is used.
2. If there is no default, the payment is saved **without an account**. It then shows up
   under *Not recorded* (see below).

The only time an account is refused is when one is named and it cannot be used: cash with
an account ("Cash does not go into a bank account."), or an account that does not exist
or has been deactivated ("Choose an active bank account.").

### Editing an account later

Each payment keeps the account as it was named **on the day**, as "Bank name · account
number". If you later correct a bank's name or change a number, old payments do not
change. A receipt from last year still shows what was true last year.

### Working offline

The active accounts are saved on the device with the rest of the sale form, so the account
can be chosen with no connection. The queued sale remembers the account you picked. If
that account is deactivated before the sale syncs, the server refuses it, and the sale
stays in the outbox marked as needing attention. Reactivate the account in Settings and
press **Try again**, or **Discard** the sale and enter it again with an active account.

## The payment log

On **Payments & credits → Payment log**, the **Account** column shows the account each
payment went through. Cash payments, and older payments recorded before accounts
existed, show a dash.

## The Bank accounts page

Choose **Bank accounts** in the sidebar.

1. Pick the period at the top with the date range control, the same one the payment log
   uses. It starts on all time.
2. Each account is a card with:
   - the bank name, the account title and the account number,
   - the IBAN, if you entered one,
   - a copy button next to the number, so you can paste it into a message. It also works
     when the app is opened over plain `http` on the shop's network. If a browser refuses,
     you can select the number on the card and copy it by hand,
   - **Received**, the number of payments from customers and their total,
   - **Paid out**, the number of payments to suppliers and their total.
3. **Choose a card** to list that account's payments for the period below it. Choose the
   card again to close the list.

Active accounts are always listed, even when they took nothing in the period. An inactive
account appears only if it has payments in the period.

### Not recorded

A **Not recorded** card appears when there are bank payments in the period that name no
account. That happens to payments made before bank accounts were set up, and to payments
made while the shop had no accounts or no default. Open the card to see them.

Cash is not counted here. Cash was never meant to go into a bank, so it is not a gap.
Older payments that only have the method typed as text are treated the same way: if the
text matches a cash method such as "Cash", the payment is left out of *Not recorded*.

### Why there is no balance

You will not find a bank balance anywhere. The app only knows about the payments entered
in it. It does not know what the account held when you started, and it never sees
deposits, withdrawals, charges, interest or cheques that did not go through this app. Any
balance it showed would look exact and be wrong, so it shows what it can stand behind:
how many payments, and how much, came in and went out.

## Not included

- **Expenses and payroll** are not linked to bank accounts. A salary or an expense paid
  by bank transfer does not appear on the Bank accounts page.
- Bank balances, statements and matching against the bank's own records.
- Printing the account on receipts and invoices.

## Questions

**I picked the wrong account for a payment.**
A recorded payment cannot be edited, and that includes its account, so check the account
before you save.

**An account was closed and I still see old payments under it.**
That is on purpose. Deactivating an account only stops it being offered for new payments.

**The sale form shows no Bank account choice.**
Check that the payment method is not cash, that an amount is being paid now, and that at
least one active account exists in **Settings → Reference data → Bank accounts**.
