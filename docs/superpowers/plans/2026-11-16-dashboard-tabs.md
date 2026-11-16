# Dashboard Tabs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the dashboard as five tabs:
- Overview, with money received, order booker performance, top customers, expenses and stock health on richer charts;
- Sales, Money, Stock and Customers, backed by four new server reads.

**Architecture:**
- **Server:** the new reads live in `server/src/modules/dashboard/insights.service.ts` and reuse the dashboard service's definitions (business context, owed totals, stock counts), which are exported rather than copied.
- **Client:** the dashboard page becomes a tab shell that keeps `tab` and `days` in the address. Each tab is its own file, with its own query that runs only while the tab is open.

**Tech Stack:** Express, Prisma 7 raw SQL on PostgreSQL, React 19, TanStack Query 5, Recharts, Tailwind tokens, Vitest, Testing Library, supertest.

**Spec:** `docs/superpowers/specs/2026-11-16-dashboard-tabs-design.md`

## Global Constraints

- Branch `feature/bank-accounts`. One commit per task, with no `Co-Authored-By` trailer.
- Tests are written in every task and run once, in the last task. Server integration tests run by file from `server/`: `npx vitest run tests/integration/<file>.test.ts`.
- Every new endpoint sits under `/api/dashboard`, behind the router's existing `dashboard.view` guard.
- `days` accepts 7, 30 or 90 (default 30), as `chartsQuerySchema` does.
- Days, weeks (Monday first), months and hours are local to the business, through `AT TIME ZONE` in SQL and the `date-range` helpers.
- Money uses `Prisma.Decimal` and is sent as strings. Percentages come from `percentChange` and `percentOf`. Never `Math.round` on money.
- Cancelled invoices never count: always filter `status = 'POSTED'`. Gross profit is `lineTotal` minus `quantity × purchasePrice` on each line, the basis today's profit uses.
- No bank balance anywhere.
- Styling goes through tokens, with no `dark:` utilities. New colour pairs join `tokens.test.ts`.
- Copy is in sentence case, with no middle-dot joins.

## Review Focus

1. **Late-evening sales:** an invoice recorded at 11:30 pm local time lands on that local day, hour, week and month, not the next. (Task 2 test.)
2. **Empty periods:**
   - the server reads return zeros, nulls and empty lists rather than failing (Tasks 2 and 3);
   - every panel says "No … in this period" (Tasks 5 and 6).
3. **Customers with no phone, or opted out of WhatsApp:** no call or WhatsApp button. Numbers written `0300…` or `+92 300…` both open `wa.me/92300…`. (Task 6 test.)
4. **Products that sold nothing:** a product with stock but no sales in the period never divides by zero. It appears in slow-moving stock, never among the best sellers. (Task 3 test.)
5. **Cancelled invoices:** they count in no new figure: not in categories, hours, months, the average invoice or stopped-buying history. (Tasks 2 and 3 tests.)

---

### Task 1: Server — shared definitions and `receivedChange`

**Files:**
- Modify: `server/src/modules/dashboard/dashboard.service.ts`
- Test: `server/tests/integration/dashboard.test.ts` (extend)

**Interfaces (produces):**
- `export async function businessContext(): Promise<BusinessContext>` (the existing function, now exported, along with `BusinessContext`).
- `export async function owedTotals(): Promise<{ receivables: { total: string; parties: number }; payables: { total: string; parties: number } }>`. These are the two positive-balance queries moved out of `getSummary`, which now calls this.
- `export function effectiveThresholdSql(threshold: string): Prisma.Sql` and `export async function stockCounts(threshold: string): Promise<{ inStock: number; lowStock: number; outOfStock: number }>`, moved out of `getSummary`.
- `DashboardCharts.receivedChange: string | null`: `percentChange` of receipts in the window against the same number of local days immediately before it, from `receiptsBetween`.

- [ ] **Step 1: Write the test:** `charts compare money received with the period before`. Seed customer payments of 1000 inside the 7-day window and 500 in the 7 days before it. Expect `receivedChange` to be `'100.0'` (or as `percentChange` formats it), and `null` when the earlier period has nothing.
- [ ] **Step 2: Implement the moves and the field. `getSummary`'s response must stay the same.**
- [ ] **Step 3: Commit:** `refactor(dashboard): share owed totals and stock counts; money received against the period before`

### Task 2: Server — sales and money reads

**Files:**
- Create: `server/src/modules/dashboard/insights.service.ts`
- Modify: `dashboard.schema.ts` (`insightQuerySchema = chartsQuerySchema.pick({ days: true })`), `dashboard.controller.ts` (`sales`, `money`), `dashboard.routes.ts` (`GET /sales`, `GET /money`, both validated)
- Test: `server/tests/integration/dashboard-sales.test.ts`, `server/tests/integration/dashboard-money.test.ts`

**Interfaces (produces):** response shapes, which the client copies.

```ts
interface SalesInsight {
  currency: string;
  days: number;
  kpis: {
    sales: string;
    invoices: number;
    averageInvoice: string | null;
    averageChange: string | null;
    creditAmount: string;
    creditShare: string | null;
  };
  months: { month: string; sales: string; grossProfit: string }[]; // 12, 'YYYY-MM', oldest first, the current month to date
  categories: { categoryId: string; name: string; sales: string; grossProfit: string; margin: string | null }[]; // biggest first
  hours: { from: number; to: number; cells: { weekday: number; hour: number; sales: string; invoices: number }[] }; // weekday 0 = Monday
}

interface MoneyInsight {
  currency: string;
  days: number;
  position: {
    cashInHand: string;
    openingDate: string | null;
    receivables: string;
    receivableParties: number;
    payables: string;
    payableParties: number;
    netOwed: string;
  };
  banks: { accountId: string | null; name: string; moneyIn: string; moneyOut: string }[];
  flow: { weekStart: string; moneyIn: string; moneyOut: string }[]; // every Monday the window touches, oldest first
  totals: { moneyIn: string; moneyOut: string; leftOver: string };
}
```

How each figure is worked out:

- `getSalesInsight(query, now)`:
  - **kpis** come from `salesBetween` over the window and over the same-length window before it.
    - `averageInvoice = sales ÷ invoices`, to 2 places with `ROUND_HALF_UP`, or null with no invoices.
    - `averageChange = percentChange(previous average, current average)`.
    - `creditShare = percentOf(credit, sales)`.
  - **months:** 12 local months ending with the current one, filled with zeros. Gross profit is line totals minus line cost.
  - **categories:** line totals and line cost by product category.
  - **hours:** local `isodow − 1` and local hour of `Invoice.createdAt`. `from` and `to` widen 8–19 to take in any hour that has a sale.
- `getMoneyInsight(query, now)`:
  - **position:**
    - `cashPosition(dayRange(now))` gives `inHand` and the opening date;
    - receivables and payables come from `owedTotals()`;
    - `netOwed = receivables − payables`.
  - **banks:** `getBankAccountSummary({ dateFrom, dateTo })` mapped to `{ accountId: account?.id ?? null, name: account ? <its display name> : 'No account recorded', moneyIn: receivedTotal, moneyOut: paidOutTotal }`.
  - **flow:** weekly by local `date_trunc('week', …)`.
    - In: customer payments.
    - Out: supplier payments plus expenses.
    - Every week from the window's first Monday is filled, including weeks with nothing.

- [ ] **Step 1: Write the tests.**
  - Sales:
    - `sales kpis, average and credit share for the window`;
    - `twelve months, this month to date, oldest first`;
    - `categories with margin, biggest first`;
    - `an invoice at 11:30 pm local lands on its own day and hour` (Review Focus 1);
    - `cancelled invoices count nowhere` (Review Focus 5);
    - `an empty window gives zeros and nulls` (Review Focus 2);
    - `refused without dashboard.view`.
  - Money:
    - `position nets what customers owe against what is owed to suppliers`;
    - `banks list money in and out per account`;
    - `weekly flow, including empty weeks`;
    - `an empty window gives zeros`.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Commit:** `feat(dashboard): sales and money reads for the new tabs`

### Task 3: Server — stock and customers reads

**Files:**
- Modify: `insights.service.ts`, the controller (`stock`, `customers`), the routes (`GET /stock`, `GET /customers`)
- Test: `server/tests/integration/dashboard-stock.test.ts`, `server/tests/integration/dashboard-customers.test.ts`

**Interfaces (produces):**

```ts
interface StockInsight {
  currency: string;
  days: number;
  valueAtCost: string;
  activeProducts: number;
  inStock: number;
  lowStock: number;
  outOfStock: number;
  daysLeft: {
    productId: string;
    name: string;
    unit: string;
    currentStock: string;
    perDay: string;
    daysLeft: number | null;
  }[]; // up to 8 best sellers by base quantity
  slowMoving: {
    totalValue: string;
    count: number;
    items: {
      productId: string;
      name: string;
      unit: string;
      currentStock: string;
      value: string;
      lastSoldAt: string | null;
    }[];
  }; // up to 10, most value first
}

interface CustomersInsight {
  currency: string;
  days: number;
  boughtInPeriod: number;
  totalCustomers: number;
  receivables: string;
  newThisMonth: {
    count: number;
    items: { customerId: string; name: string; createdAt: string; sales: string }[];
  }; // newest first, up to 6
  stoppedBuying: {
    count: number;
    items: {
      customerId: string;
      name: string;
      area: string | null;
      phone: string | null;
      whatsappOptOut: boolean;
      lastBoughtAt: string;
      daysSince: number;
      usualMonthly: string;
    }[];
  }; // up to 10, biggest usual first
}
```

How each figure is worked out:

- **Stock:**
  - `valueAtCost` is the sum of `currentStock × purchasePrice` over active products with stock above zero.
  - The counts come from `stockCounts`. `activeProducts` is the count of active products.
  - `perDay` is base quantity sold in the window ÷ days, to 3 places. `daysLeft` is the floor of `currentStock ÷ perDay`, or null when `perDay` is 0.
  - Slow-moving products are active, have stock, and have no posted sale in the last 60 days. That includes products never sold and created more than 60 days ago.
- **Customers:**
  - "Bought in period" counts distinct customers with a posted invoice in the window. `totalCustomers` is the active count. `receivables` comes from `owedTotals`.
  - Stopped buying: active customers with at least 2 posted invoices in the 90 local days before the last 30, and none in the last 30. Fixed windows, not the switch. `usualMonthly` is those 90 days' sales ÷ 3.

- [ ] **Step 1: Write the tests.**
  - Stock:
    - `stock value at cost and counts`;
    - `days left for best sellers, null pace never divides` (Review Focus 4);
    - `slow movers: none sold in 60 days, by value`.
  - Customers:
    - `bought in period and new this month`;
    - `stopped buying needs two invoices in the 90 days before and none in 30`;
    - `a cancelled invoice is not a purchase`.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Commit:** `feat(dashboard): stock and customers reads for the new tabs`

### Task 4: Client — tab shell and the new Overview

**Files:**
- Modify: `client/src/features/dashboard/dashboard.api.ts` (all four types and fetchers; `receivedChange`), `dashboard-page.tsx` (becomes the shell)
- Create, all in `client/src/features/dashboard/`:
  - `dashboard-tabs.tsx` (the pill tablist);
  - `overview-tab.tsx`, which keeps `TodayPanel`, the This month strip and recent invoices;
  - `money-received-panel.tsx`, `order-booker-board.tsx`, `top-customers-panel.tsx`, `expenses-ring.tsx`, `stock-health-panel.tsx`, `money-position-card.tsx`.
- Delete, when nothing imports them: `cash-collected-chart.tsx`, `payment-methods-chart.tsx`, `top-customers-chart.tsx`, `order-bookers-chart.tsx`, `expenses-by-category-chart.tsx`, `stock-health-chart.tsx`.
- Test: rewrite `dashboard-page.test.tsx` (shell and Overview) and add `overview-panels.test.tsx`.

**Interfaces:**
- The address is `?tab=overview|sales|money|stock|customers&days=7|30|90`. Anything else falls back to `overview` and `30`, and setting a value replaces the history entry.
- The tab bar:
  - is `DashboardTabs({ value, onChange })`, a tablist of buttons with `role="tab"`, `aria-selected` and arrow-key movement;
  - shows each tab's icon, as in the mockup (Overview `LayoutDashboard`, Sales `TrendingUp`, Money `Wallet`, Stock `Package`, Customers `Users`);
  - colours the chosen tab navy in light mode and emerald in dark.
- The period switch is `SegmentedControl` labelled "Period", with the options "7 days", "30 days" and "90 days".
- On a phone, the tab bar scrolls sideways (`overflow-x-auto`, with the chosen tab scrolled into view) and the period switch wraps under it.
- Overview reads the summary and `charts?days=`:
  - **Money received:** a Recharts `AreaChart` with a gradient, a dashed `ReferenceLine` at the average and the best day marked. Above it: received, average a day, receipts, and `ChangeChip` from `receivedChange`. Below it: a segmented bar of `paymentMethods`.
  - **Order booker board:** ranked rows. Rank 1 gets a gold badge. Each row has a meter of sales against the top seller and a recovery tag:
    - green at 85% or more, amber at 65% or more, rose below;
    - over 100% reads "{n}%, older credit too";
    - no tag when credit is 0.
  - **Top customers:** each row shows its share of `profitSummary.revenue` and a meter.
  - **Expenses ring:** SVG, with the five largest categories plus "Other" and the total in the middle.
  - **Stock health:** "{n}% well stocked", a segmented bar of healthy, low and out, and the three most urgent products: out first, then the lowest stock against its threshold.
  - **Money position card:** from the summary's `cash.inHand`, `receivables.total` and `payables.total`, with net owed.
- Every panel has loading, error and empty states. An empty one reads "No … in this period".

- [ ] **Step 1: Write the tests.**
  - Shell:
    - `opens on Overview and moves to a tab through the address`;
    - `the period switch writes days and refetches the charts while Today stays`;
    - `arrow keys move between tabs`.
  - Overview panels:
    - `money received shows the total, the average and the change`;
    - `booker tags`: one test each for green, amber and rose, plus over 100% and no credit;
    - `expenses past five are grouped as Other`;
    - `stock health puts out of stock first`;
    - `an empty period says so`.
  - Keep, and move, the existing Today and This month assertions.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Commit:** `feat(dashboard): tabs, and an Overview with money received, order bookers, top customers, expenses and stock health`

### Task 5: Client — Sales and Money tabs

**Files:**
- Create in `client/src/features/dashboard/`: `sales-tab.tsx`, `twelve-month-chart.tsx`, `category-bars.tsx`, `busy-hours-heatmap.tsx`, `money-tab.tsx`, `money-flow-chart.tsx`
- Test: `sales-tab.test.tsx`, `money-tab.test.tsx`

**Interfaces:**
- **Sales tab:**
  - **figures:** sales, invoices, average invoice with `ChangeChip`, and the credit share as a meter;
  - **twelve-month chart:** Recharts `ComposedChart` with `Bar`s (the current month in `BAR_STRONG`) and a profit `Line`;
  - **category bars:** meter rows showing the margin;
  - **heat map:**
    - a CSS grid from `hours.from` to `hours.to`, with emerald tints scaled to the busiest cell;
    - "Busiest: {weekday} {hour}" underneath;
    - each cell labelled for screen readers, "Saturday 6 pm, Rs …";
    - the grid keeps its cells at a minimum width and scrolls sideways inside its card on a phone;
  - **existing:** `SalesOverviewChart` and `TopProductsList`.
- **Money tab:**
  - **position:** four figures with − and = signs;
  - **banks:** a row per account, "in Rs …, out Rs …", with the note "The app sees only what passes through it, so it shows no bank balance.";
  - **flow chart:** Recharts grouped `BarChart`, in and out, with the totals above;
  - **existing:** `ReceivablesAgeingChart`.

- [ ] **Step 1: Write the tests.**
  - Sales tab:
    - `figures, the twelve months and categories render`;
    - `the heat map labels the busiest hour`;
    - `empty period`.
  - Money tab:
    - `position arithmetic shows net owed`;
    - `a bank row per account and no balance`;
    - `empty flow`.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Commit:** `feat(dashboard): Sales and Money tabs`

### Task 6: Client — Stock and Customers tabs

**Files:**
- Create in `client/src/features/dashboard/`: `stock-tab.tsx`, `customers-tab.tsx`, `contact-links.ts` (`telHref(phone)` and `whatsappHref(phone)`)
- Test: `stock-tab.test.tsx`, `customers-tab.test.tsx`, `contact-links.test.ts`

**Interfaces:**
- **Stock tab:**
  - **figures:** value at cost, products in stock out of active, low and out;
  - **days left:** rows with a `days` tag: rose under 7, amber under 14, green otherwise, and "30+ days" above 30. A null pace is never shown here, because the server does not list it;
  - **slow-moving:** rows with the value tied up and "last sold N days ago" (or "never sold"), and the total in the header;
  - **existing:** the low stock list from the summary.
- **Customers tab:**
  - **figures:** bought in the period, new this month, stopped buying, customers owe;
  - **stopped buying:** rows with initials, area, usual monthly spend and a "{n} days" tag, plus call and WhatsApp links:
    - `telHref` strips spaces;
    - `whatsappHref` normalises a leading `0` or `+92` to `92` and gives `https://wa.me/92XXXXXXXXXX`;
    - no WhatsApp link when the customer opted out, and no call or WhatsApp link without a phone;
  - **new this month:** rows with the date added and sales so far.

- [ ] **Step 1: Write the tests.**
  - `contact-links`: `0300 1234567`, `+92 300 1234567` and `92300…` each give `https://wa.me/923001234567`; an empty phone gives null. (Review Focus 3.)
  - Stock tab: `days-left tags by colour band`; `slow movers show never sold`.
  - Customers tab: `stopped buying shows call and WhatsApp only where allowed`; `new this month`.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Commit:** `feat(dashboard): Stock and Customers tabs`

### Task 7: Verification

- [ ] **Step 1: Client.** From `client/`: `npm run typecheck`, `npm run lint` (0 errors), `npx vitest run` (all pass), `npm run build`.
- [ ] **Step 2: Server.** From `server/`: `npm run typecheck`, `npm run lint`, then `npx vitest run` on `tests/integration/dashboard.test.ts`, `dashboard-sales.test.ts`, `dashboard-money.test.ts`, `dashboard-stock.test.ts` and `dashboard-customers.test.ts`.
- [ ] **Step 3: Browser.** Restart the dev server first (memory: Tailwind config changes). Check:
  - each tab at 1366 px, light and dark, and the period switch;
  - 375 px, where the tab bar scrolls and panels stack;
  - links in the address (`/?tab=stock`).
- [ ] **Step 4: Commit.** Fix anything found and commit it as one `fix(dashboard): …`.
