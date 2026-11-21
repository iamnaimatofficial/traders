# Dashboard in tabs: design

Date: 2026-11-16. Owner's picks: Money position, Sales insight, Customers and stock; laid out in tabs. Not picked: an attention strip and a month-pace forecast. After the first mockup the owner asked for money received, order booker performance, top customers, expenses by category and stock health on Overview, "with better graphs and charts". Mockup: `.superpowers/brainstorm/904-1794806319/content/dashboard-tabs-v2.html`.

## Intent

The dashboard answers "how did today and this month go?" well, but it says little about where the money is, the longer sales picture, customers drifting away, or what the stock is worth and how long it will last. The owner wants those added, without turning the landing view into a long scroll.

## Goals

- Five tabs: Overview, Sales, Money, Stock, Customers. Each tab has its own address (`/?tab=money`), so the back button works and a link can open a tab directly. Overview is the default and needs no parameter.
- A 7, 30 or 90 day switch sets the period for every tab, Overview included. It is kept in the address as well (`&days=30`, default 30). Today and This month on Overview stay fixed whatever the period.
- Each tab loads its own figures only when it is opened.
- **Overview** carries the five panels the owner asked for, with richer charts (owner's request after the first mockup):
  - today's navy panel and this month's strip, as now;
  - **Money received:**
    - a daily area chart with the average day drawn as a line and the best day labelled;
    - above it, the total, the average a day, the receipt count and the change against the period before;
    - under it, one bar showing how the money arrived (cash, bank, cheque and so on);
  - **Order booker performance**, a ranked leaderboard:
    - each booker's sales, with a bar against the top seller, and their invoice count;
    - "Recovered X of the Y put on credit", with a recovery percentage in emerald (85% or more), amber (65% or more) or rose (below that);
    - above 100% means older credit came back too, and the tag says so;
    - no percentage when the booker put nothing on credit;
  - **Top customers:** ranked, each with its share of all sales and a bar;
  - **Expenses by category:** a ring chart with the total in the middle and a legend of amount and share. Anything past the five largest is grouped as "Other";
  - **Stock health:**
    - the share of active products that are stocked, and one bar split into stocked, low and out;
    - the three most urgent products: out of stock first, then the lowest against their minimum;
  - recent invoices, and a compact Money position (cash in hand, customers owe you, you owe suppliers, net owed to you).
- **Sales:**
  - figures for the period: sales, invoices, average invoice (with its change against the period before), and the share that went on credit;
  - sales and gross profit for the last 12 months;
  - sales and margin by product category;
  - busiest days and hours, as a heat map;
  - the daily Revenue and profit chart and top products, which already exist.
- **Money:**
  - the money position: cash in hand, customers owe you, you owe suppliers, and the net owed to you;
  - money received into and paid from each bank account in the period;
  - money in against money out for each week of the period;
  - outstanding by age, which already exists.
- **Stock:**
  - stock value at cost, products in stock (out of active products), low stock and out of stock;
  - days of stock left for the best sellers;
  - slow-moving stock and the value tied up in it;
  - the low stock list, which already exists.
- **Customers:**
  - customers who bought in the period (out of all customers), new customers this month, customers who stopped buying, and what customers owe;
  - the list of customers who stopped buying, each with call and WhatsApp buttons;
  - the list of new customers this month.
- Nothing appears twice. How money arrived, expenses by category, top customers and order booker performance live on Overview, and the other tabs leave them out.

## Non-goals

- **A bank balance.** The app sees only what passes through it, with no opening balance and no charges, and the bank-accounts module says so on purpose. A real balance needs an opening balance per account first, which is a separate feature.
- An attention strip and a month-pace forecast: not chosen.
- Targets, exports, or new pages under Reports.

## Anti-goals

- An Overview that grows long again.
- A first screen that waits on figures for tabs nobody opened.
- Any figure the books cannot back.

## Constraints

- Every new endpoint sits under `/api/dashboard` behind the existing `dashboard.view` permission.
- Days, weeks, months and hours are the business's local ones (the `partsInZone` and `startOfDayUtc` helpers). Money is worked out with `Prisma.Decimal` and sent as strings, never `Math.round`.
- Gross profit and margins use the cost each invoice line carries, the same basis as today's profit figures, including restated costs. Cancelled invoices never count.
- Styling goes through tokens, with no `dark:` utilities. New colour pairs join the contrast test.

## Approaches

- **A. Tabs (chosen).** Overview stays a quick morning check, and the deeper stats sit one click away, each loading only when opened.
- **B. One longer page.** Nothing is hidden, but it means a long scroll and every figure loads at once.

## Design

### Server: four new reads

| Endpoint | Returns |
|---|---|
| `GET /dashboard/sales?days=` | `kpis` (sales, invoices, averageInvoice, averageChange, creditAmount, creditShare), `months` (12 rows of month, sales, grossProfit, oldest first, this month to date), `categories` (categoryId, name, sales, grossProfit, margin, biggest first), `hours` (from, to, cells of weekday 0–6 from Monday, hour, sales, invoices) |
| `GET /dashboard/money?days=` | `position` (cashInHand, receivables, payables, netOwed = receivables − payables), `banks` (accountId, name, moneyIn, moneyOut for the period, through the existing bank-account summary), `flow` (weekStart, moneyIn, moneyOut per local week from Monday) |
| `GET /dashboard/stock?days=` | `valueAtCost`, `inStock`, `activeProducts`, `lowStock`, `outOfStock`, `daysLeft` (up to 8 best sellers by quantity in the period: currentStock, perDay, daysLeft), `slowMoving` (totalValue, and up to 10 items of currentStock, value, lastSoldAt) |
| `GET /dashboard/customers?days=` | `boughtInPeriod`, `totalCustomers`, `newThisMonth` (count, and items of name, createdAt, sales so far), `stoppedBuying` (count, and up to 10 items of name, area, phone, lastBoughtAt, daysSince, usualMonthly) |

`days` accepts 7, 30 or 90, as the charts endpoint does.

Overview's period panels need no new endpoint: they read the existing `GET /dashboard/charts?days=` and the summary's stock figures. The charts response gains one field, `receivedChange`: the percentage change in money received against the same-length period before, worked out like the other changes (`percentChange`, null when the earlier period had none).

### Definitions

- **Sales:** posted invoices dated within the period. The comparison period is the same length immediately before it. The average invoice is sales divided by invoices. The credit share is the credit those invoices left open, divided by their sales.
- **Hours:** taken from when an invoice was recorded (`createdAt`, in local time). The columns run from the earliest to the latest hour with a sale in the period, at least 8 am to 7 pm, so no sale is ever left off the map.
- **Money in** is everything received from customers, recoveries included. **Money out** is everything paid to suppliers plus expenses paid.
- **Stock value:** current stock × purchase price, over active products with stock.
- **Days left:** current stock ÷ (quantity sold in the period ÷ days in the period). Shown as "30+ days" above 30, rose under 7 days and amber under 14.
- **Slow-moving:** active products with stock and no posted sale in the last 60 days, or never sold and older than 60 days. Ordered by the value tied up.
- **Stopped buying:** customers with at least 2 invoices in the 90 days before the last 30, and none in the last 30. Their usual monthly spend is those 90 days' sales ÷ 3. Biggest usual spend first. The call button opens `tel:`; WhatsApp opens `https://wa.me/<number>` with Pakistani numbers normalised to `92…`. Both buttons are left out when there is no phone or the customer opted out of WhatsApp.
- **New this month:** customers created since the 1st of the local month, with their posted sales so far.

### Client

- `dashboard-page.tsx` becomes the shell: the heading, the tab bar and the period switch. Each tab is its own file (`overview-tab.tsx`, `sales-tab.tsx`, `money-tab.tsx`, `stock-tab.tsx`, `customers-tab.tsx`) with its own query keyed by `days`.
- The tab bar is an accessible tablist (arrow keys, `aria-selected`, `aria-controls`) styled as the raised pill bar in the mockup: navy when chosen in light, emerald in dark. The existing `Tabs` component gains this as a variant if it fits, or a small new one if not.
- New visuals:
  - Money received, as a Recharts area chart with a gradient fill, a dashed average line and the best day marked, plus the payment-method split as one segmented bar;
  - the order booker leaderboard, as ranked rows with meter bars and a recovery tag (the top rank gets a gold badge);
  - expenses, as a ring chart with a centred total;
  - stock health, as one segmented bar with a legend;
  - the 12-month chart, as Recharts bars with a profit line, this month in navy;
  - the money in and out chart, as grouped bars;
  - the heat map, as a CSS grid of emerald tints;
  - category, days-left and slow-moving rows, as meter bars in the existing style.
- Overview drops the Balances card. Its customer and supplier totals move into the Money position, and its stock alerts become Stock health's most urgent products and the Stock tab's low stock list.
- The old Trends section and its "Money received" and "How money arrived" charts are replaced by the Money received panel, which shows both.
- Loading, empty and error states per panel, as today. An empty heat map or chart says so in plain words.
- On a phone the tab bar scrolls sideways with the chosen tab kept in view, the period switch sits under it, and panels stack in one column. The heat map keeps its hours and scrolls sideways inside its card rather than squeezing the cells.

## Testing

- **Server:** one integration test file per endpoint, with seeded invoices, payments, expenses and stock, checking every figure above, the local-time bucketing, cancelled invoices left out, and the permission (401 and 403). The charts test adds `receivedChange`.
- **Overview:** each of the five panels renders from a stubbed charts response:
  - the booker tag's colour band, its "above 100%" wording, and no tag without credit;
  - expenses past five grouped as "Other";
  - stock health's most urgent order;
  - the period switch refetching the charts and leaving Today and This month alone.
- **Client:**
  - the shell switches tabs and writes `tab` and `days` to the address;
  - each tab renders its figures from a stubbed response, plus its empty state;
  - the existing dashboard tests move to the Overview and Sales tabs and keep passing.

## Left to the builder

- Whether the `Tabs` component gets a pill variant or a new component is written.
- The exact SQL for each read, as long as it keeps the definitions above.
- Chart details: ticks, tooltips and the colours of the in and out bars, within the tokens.

## Calls I made (not yet confirmed by the owner)

- No bank balance anywhere, as explained under non-goals. The mockup's first draft showed one and was corrected.
- The definitions of "stopped buying" (2 or more invoices in the prior 90 days, none in 30), "slow-moving" (60 days) and "best sellers" (top 8 by quantity).
- The heat map uses the time an invoice was recorded, not its chosen date.
- On Overview the period switch also drives Money received, order bookers, top customers and expenses. Today and This month never change with it.
- The recovery thresholds for the booker tag: 85% emerald, 65% amber, rose below.
