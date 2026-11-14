# UI cleanup — design

Date: 2026-11-14 · Status: written from the owner's request; the calls marked
**(my call)** were made without a design conversation and are open to change.

## Intent

The owner wants the app to look clean and plain — "not AI generated" — and to
be easier to use, with profit shown properly. Today the screens read as a
template: the look gets in the way of the figures.

What makes it read that way, seen on the running app:

- Every figure sits in its own card with a coloured icon badge, a soft gradient
  wash, a blurred glow and a large faded icon in the corner, and lifts on hover
  (`components/ui/stat-tile.tsx`, `components/ui/kpi-card.tsx`).
- Labels are tiny, uppercase and letter-spaced.
- The dashboard opens with 14 such cards and no profit figure. Profit appears
  only halfway down, inside the "Revenue & profit" chart card.
- Charts with no data still take a full-height box with an icon in the middle.
- The sign-in page is a marketing hero: a slogan, a feature list with icon
  chips, and blurred colour blobs.

## Goals

1. Figures look like a statement, not a set of stickers: no icon badges, no
   gradients, glows, watermarks or hover lift.
2. Profit is the first thing on the dashboard: today's and this month's.
3. The dashboard is shorter and quieter, without losing any figure the owner
   reads today.
4. Sign-in is a plain form.

## Non-goals

- No new palette, font or sidebar. Navy, the golden accent and Inter stay.
- Tables, forms and the invoice editor are not restyled in this round.
- Profit calculation is not changed (returns and stock write-offs are a separate
  piece of work). The only server change is exposing figures that already exist.
- No Tailwind 4 migration.

## Anti-goals

- A figure the owner uses today disappears with nowhere else to find it.
- Existing tests are weakened or deleted to make the change pass. Tests that
  assert the old layout are rewritten to assert the new one.

## Approaches considered

1. **Restyle the shared building blocks, then reshape the dashboard (chosen,
   my call).** `StatTile`, `KpiCard`, `Card`, `Badge`, `EmptyState` drive every
   screen, so most of the template look goes with a handful of files. The
   dashboard and sign-in get their own tasks. Moderate size; every screen
   changes at once and consistently.
2. Redesign screen by screen. Each screen gets bespoke attention, but the
   shared components keep the old look until the last screen is done, and the
   app is inconsistent for weeks.
3. Adopt a component kit (shadcn/ui or similar). It replaces one generic look
   with another, and the app already has its own token system and tested
   primitives.

## The design

### Figures (`StatTile`, `KpiCard`) (my call)

- A figure is: a sentence-case label in muted ink, the figure in tabular
  numerals, and at most one detail line beneath it (Cash in hand may add a
  warning line). Nothing else. A long figure wraps inside its cell rather than
  spilling into the next one.
- No `icon` and no `accent` props. Colour on a figure only when the figure is a
  state (a loss, low stock): the existing `tone` prop.
- A tile that links somewhere gets a plain hover background
  (`hover:bg-surface-sunken`); no lift, no shadow, no arrow chip.
- The DOM contract both components document stays: the root is a `Card`
  (`data-slot="card"`), the label and the value are `<p>`s with no `<div>`
  between them and the root.

### Bands (`StatGrid`, `KpiBand`) (my call)

A row of figures is one bordered strip with hairline dividers between cells,
like the totals row of a statement, instead of separate floating cards. Cells
are not rounded and have no shadow. Wraps to 2 columns on small screens and 1
on phones, with dividers still correct. `KpiBand` keeps its loading, error,
refreshing and five-card layout behaviour. The "Showing" scope caption loses its
pill chips and becomes plain text separated by middle dots.

### Cards, tags, empty states (my call)

- `Card` loses its shadow; the border alone separates it.
- `Badge` becomes a small square tag (`rounded-md`, `px-2 py-0.5`,
  `font-medium`) instead of a pill.
- `EmptyState` gains a `compact` form: left-aligned title and description, no
  icon, no tall box. Dashboard chart cards use it.

### Dashboard (my call)

Heading: "Dashboard", with the date and time zone beneath it. The
"Welcome, {name}" greeting goes.

Three bands, each with a small heading:

| Band | Figures |
|---|---|
| **Today** | Sales (detail: invoice count and how much went on credit) · Received (detail: receipt count, includes recoveries) · Cash in hand (detail: today's cash in and out, plus a warning line when no opening balance is set) · Gross profit (detail: net after today's expenses; red when negative) |
| **This month** | Sales (invoice count) · Gross profit (goods cost) · Expenses (count recorded; links to Expenses) · Net profit (red when a loss) |
| **Balances and stock** | Customers owe (links to Payments) · Owed to suppliers (links to Payments) · Low stock · Out of stock (both link to Stock) |

Where the old figures went: "Paid on invoices today" is Sales minus credit;
"Credit given today" is in the Sales detail; "Cash in today" and "Cash out
today" are in the Cash in hand detail (the supplier/expense split of cash out
stays on the Payments and Expenses screens); the date the opening balance was
set is in the cash book; the customer and product counts are on their own pages.

Below the bands, the period control and charts stay as they are, except: the
profit row inside "Revenue & profit" goes (profit is now at the top), and an
empty chart shows the compact empty state.

The server adds `profit.today` and `profit.month` to `/api/dashboard/summary`,
each `{ revenue, costOfGoodsSold, grossProfit, expenses, expenseCount,
netProfit }`, from `getExpenseSummary` — the one place net profit is derived —
so the dashboard agrees with the Profit and loss report to the paisa.

### Sign-in (my call)

One centred column on the canvas: the business mark and name, the form card
(border, no heavy shadow), the footer. The navy brand panel, slogan, feature
list and blurred blobs go. The theme toggle stays at the top right.

## Left to the builder

Exact spacing within the scale already in `tailwind.config.ts`, and wording of
detail lines beyond what is fixed above.
