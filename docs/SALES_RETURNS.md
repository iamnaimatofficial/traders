# Sales returns

Goods a customer brings back, with a reason and a printed return note.

## Where it is

- **Sales returns** in the menu, under Sales invoices: every return and this month's figures. Alt+R starts a new one.
- **Return items** on a bill: the same page, filled in from that bill.

## Making a return

1. Choose the customer. For a passer-by, choose the walk-in customer.
2. Add what came back: scan it, press Ctrl+P to find it, or press Alt+B to take it from a bill. No bill is needed.
3. For each item set the quantity and unit, the price, the reason, and where it goes: **Stock** (it can be sold again) or **Loss** (it cannot).
4. Choose how it is given back: off the balance, in cash, or some of each.
5. Ctrl+Enter saves it and opens the return note, as a slip or A4.

The price offered is what this customer last paid. Only goods this customer bought can come back. A product never sold to them cannot be added or saved, and nor can more than they bought and have not yet returned. All walk-in customers count as one. Goods sold before this system was in use have no bill here, so they cannot be returned. An item added without a bill is matched to this customer's newest sales that still have some of it. A bill cannot be cancelled while it has returns. Cash cannot be more than the cash in hand. A return needs a connection.

A customer counts as a walk-in by name ("Walk-in customer" and the like). They have no account, so they are always paid in cash.

## What it changes

| | Goes to stock | Loss |
| --- | --- | --- |
| Stock | goes up | does not change |
| Customer balance | less what was not paid in cash | same |
| Cash in hand | less what was paid in cash | same |
| Net sales | less the return | less the return |
| Profit | less the margin on it | less the whole amount |

Everything counts on the day of the return, not the day of the sale. It also comes off the sales commission of whoever booked the original sale (see [Payroll](PAYROLL.md)).

Cancelling a return needs a reason and puts all of it back. The note stays on record, marked cancelled.

## Who can do it

Three permissions, in Settings, Roles: see returns, make a return, cancel a return. Loss at cost and profit show only to those who may see costs.

## Going live

It adds tables, so run the database update **before** the new server goes live:

```
cd server
npm run db:deploy
```
