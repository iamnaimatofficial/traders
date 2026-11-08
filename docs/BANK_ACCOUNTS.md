# Bank accounts

Keep the shop's bank accounts in one place and record which account each bank payment went
into or came out of. Then you can see, for any period, how many payments and how much money
came in and went out through each account.

- **Set up the accounts** in **Settings → Reference data → Bank accounts**. You need both
  *Manage reference data* (to open the tab) and *Manage business settings* (to see the panel).
- **See the totals** on **Bank accounts** in the sidebar, under **Operations**, for anyone with
  the *View payments* permission.

## Setting up your accounts

1. Choose **Add account** and fill in the **bank name**, the **account title** (the name the
   account is held in), the **account number** and, if you like, the **IBAN**. Spaces and
   capitals in an IBAN do not matter; it is shown in groups of four.
2. **Create account.**

Two active accounts cannot have the same number. Once an account is closed its number can be
used again, but the closed account cannot then be reactivated while another active account has
that number.

Each row has **Edit**, **Make default** and **Deactivate** (or **Reactivate**). Accounts are
never deleted, because payments refer to them. A deactivated account is no longer offered for
new payments and keeps its history.

## The default account

The **default** account is the one chosen for you when you take or make a bank payment. There
is only ever one.

- The first account you add becomes the default, and so does a new account added when the shop
  has no default.
- **Make default** moves it to another account.
- The default cannot be deactivated while another active account exists: choose a different
  default first. If it is the only active account it can be deactivated, and the shop is then
  left with no default.
- Reactivating an account never makes it the default. **Make default** only appears on active
  accounts.

## Recording a payment

When the payment method is **not cash** and the shop has bank accounts, the form shows a
**Bank account** choice under the method. It is in:

- **Receiving money from a customer**, and **paying a supplier**.
- **The paid amount on a sale**, once an amount is being paid now. A sale entirely on credit
  takes no money, so it has no account.

The default account is already selected. With no default, the form selects the first account
in the list instead (the list is in bank name order). **Cash never takes an account**: the
choice disappears when the method is cash. Which methods count as cash is set under
**Settings → Reference data → Payment methods** (*Counts as cash*).

Each payment keeps the bank name and account number **as they were on the day**. Editing an
account later never changes old payments. A recorded payment cannot be edited at all, its
account included, so check the account before you save.

### If no account is chosen

A bank payment that arrives with no account, for example from a sale saved on a device before
bank accounts were added, goes to the default account. It is saved with no account only when
there is no default, and then it appears as *Not recorded* (see below).

An account stops a payment only when one is named and cannot be used: an account on a cash
payment ("Cash does not go into a bank account."), or one that is deactivated or unknown
("Choose an active bank account.").

### Drafts

A draft does not keep a payment method or account. When a draft is posted, any paid amount is
taken by the shop's default payment method (**Settings → Business → Default payment method**).
If that method is not cash, the money goes into the default account, or into none if there is
no default.

### Working offline

The accounts are kept on the device with the rest of the sale form, so an account can be chosen
without a connection, and a sale saved offline remembers it. If that account is deactivated
before the sale is sent, the server refuses the sale. It stays on the device, listed as needing
attention, with the reason, in **Saved sales** (the button at the top of the screen).

**Try again**, which only the person who made the sale sees, sends the sale exactly as it was
saved, with the same account. So reactivate the account in Settings, then press **Try again**.
Otherwise, **Discard** the sale and enter it again with an active account.

## The payment log

On **Payments & credits → Payment log**, the **Account** column shows the account each payment
went through. It shows a dash for cash, for bank payments saved with no account, and for
payments recorded before bank accounts existed.

## The Bank accounts page

1. Pick the period at the top: **Today**, **Yesterday**, **This week**, **This month**, or two
   dates. It starts on all time.
2. Each account has a card with its bank name, title, number and IBAN (if there is one), and a
   copy button for the number (if the browser will not copy, the app says so and you can select
   the number and copy it by hand). Each card has two lines:
   - **Received**: how many payments came in from customers, and their total.
   - **Paid out**: how many payments went out to suppliers, and their total.
3. **Choose a card** to list that account's payments for the period. Choose it again to close
   the list.

Every active account has a card, even one that took nothing in the period. A deactivated
account (marked *Inactive*) has a card only if it has payments in the period.

### Not recorded

A **Not recorded** card appears when the period has bank payments that name no account: payments
made before accounts were set up, or while the shop had no default. Payments made by cash are
never counted here.

### Why there is no balance

The app does not know what an account held when you started using it, or anything that happens
at the bank outside the app. Any balance it showed would be wrong, so it shows only the payments
it has recorded.

## Not included

- **Expenses and payroll** are not linked to bank accounts, so a salary or expense paid by bank
  transfer does not appear on the Bank accounts page.
- Bank statements and checking against the bank's own records.
- Printing the account on receipts and invoices.
