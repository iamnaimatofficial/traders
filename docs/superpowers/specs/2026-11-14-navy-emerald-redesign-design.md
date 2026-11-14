# Navy and emerald redesign — design

Date: 2026-11-14 · Status: mockup approved by the owner; this document awaits
approval. Calls marked **(my call)** were not discussed and are open to change.

The approved mockup is `.superpowers/brainstorm/3560-1794642216/content/navy-v5.html`
(dashboard and Sales invoices, light and dark). Where this document and the
mockup disagree, this document wins; where this document is silent, match the
mockup.

This supersedes the "plain, no icons, no shadows" direction of
`2026-11-14-ui-cleanup-design.md`. The parts of that work that stay: profit on
the dashboard, the `cn` class-merge fix, sentence-case labels, the shared
figure-strip layout logic, and the plain sign-in structure.

## Intent

The owner found the plain pass too flat. They want a high-end, polished look
with icons and a better colour combination, and chose navy and emerald from
three options (navy and emerald, bottle green and brass, maroon and gold). They
then approved a detailed mockup of the dashboard and the Sales invoices screen.
This document turns that mockup into rules for the whole app.

## Goals

1. One palette across the app: the owner's navy #131624 for the chrome and the
   primary action, emerald for money coming in and profit, and a fixed set of
   meaning colours (below).
2. Depth: layered panels with soft shadows, raised buttons, sunken inputs, and
   one bold element: the dark navy "Today" panel on the dashboard.
3. An icon on every headline figure, coloured by what the figure means.
4. The dashboard laid out as in the mockup, with comparisons, margins, a profit
   trend, stock alerts by name, and recent invoices with payment tags.
5. Module screens' figure bands and tables follow the Sales invoices mockup.
6. Light and dark modes both designed, not one derived from the other.

## Non-goals

- No new font: Inter stays. No new dependencies: lucide-react and recharts are
  already installed.
- No notifications feature. The mockup's bell is left out, because there is
  nothing for it to show yet **(my call)**.
- Forms and the invoice editor take the new colours, inputs and buttons, but
  their layouts do not change.
- How profit is calculated does not change.

## Anti-goals

- A colour that means nothing: every tinted icon, tag or bar follows the
  meaning table below.
- A figure removed or moved with nowhere else to find it.
- Tests weakened or deleted to make the change pass.

## Approaches

**Look.** A, navy and emerald (chosen by the owner); B, bottle green and brass;
C, maroon and gold (red brand colour conflicts with red for losses).

**Build.** (1, chosen) Change the design tokens and the shared components
first, so every screen moves together, then build the dashboard and Sales
invoices to the mockup, then give each module screen's figures their icons.
(2) Restyle screen by screen: slower, and the app is inconsistent until the
last screen. (3) Adopt a component kit: replaces one generic look with another
and fights the existing tested components.

## Palette

### Light

| Token | Value | Use |
|---|---|---|
| canvas | #F2F4F9 | page background |
| surface | #FFFFFF | panels, inputs, menus |
| surface-2 | #F7F9FC | table headers, sunken inputs, hovered rows |
| line / line-soft | #E3E7F0 / #EEF1F6 | panel edges / dividers inside panels |
| ink / ink-2 | #0F1424 / #2D3450 | text / secondary emphasis |
| muted / faint | #69718B / #9AA1B7 | labels and captions / placeholders |
| navy / navy-2 / navy-3 | #131624 / #1C2242 / #262D52 | sidebar, Today panel, primary button |
| emerald | #10B981, bright #34D399, ink #047857, soft #E6F7EF | money in, profit, paid, active navigation, links |
| amber | ink #B45309, solid #D97706, soft #FEF3DF | money out, expenses, on credit, low stock |
| rose | ink #BE123C, solid #E11D48, soft #FFE7EC | losses, cancelled, out of stock |
| indigo | ink #3F4AA6, soft #EDEFFB | neutral figures: balances, counts, part paid |

### Dark

| Token | Value |
|---|---|
| canvas / surface / surface-2 | #0A0D18 / #121729 / #171D33 |
| line / line-soft | #232A46 / #1C233B |
| ink / ink-2 / muted / faint | #EBEEF7 / #C9CEE3 / #8E96B4 / #5F6789 |
| emerald ink, amber ink, rose ink, indigo ink | #34D399, #FBBF24, #FB7185, #A5B4FC |
| soft tints | the same hues at 13–15% opacity |

The sidebar and Today panel stay navy in both modes (slightly deeper in dark).
In dark mode the primary button turns emerald with dark ink, because a navy
button disappears on a navy-black page.

The golden-orange accent is retired. Links become emerald ink.

Every text pair clears 4.5:1 and every meaningful mark 3:1. Measured on the
mockup in dark mode: figures 15.3:1, labels 6.1:1, page title 16.7:1.

## Depth, shape and type

- **Panels:** radius 18px, 1px `line` border, shadow
  `0 1px 2px rgba(15,20,36,.04), 0 14px 32px -16px rgba(15,20,36,.18)`. Dark:
  an inset top highlight plus a deeper shadow.
- **Today panel:** radius 22px; navy gradient at 135° (#1E2547 → #131624 →
  #0F1221) with one soft emerald light in the top-right corner; shadow
  `0 30px 56px -28px rgba(19,22,36,.7)`. This is the only gradient-lit surface
  in the app.
- **Buttons:** radius 11px. Primary: navy gradient with an inner top highlight
  (emerald in dark). Secondary: surface with a `line` border and a small shadow.
- **Inputs and the search box:** sunken (inset shadow) on `surface-2`.
- **Icon chips:** 34px squares, radius 11px, soft tint with a faint inner ring,
  18px lucide icon in the tint's ink.
- **Status tags:** pills with a leading dot and a word: Paid, Part paid,
  On credit, Cancelled, Low, Out. Colour is never the only signal.
- **Corner radii by level:** Today panel 22, panels 18, buttons and chips 11,
  tags fully round. Not one radius everywhere.
- **Type (Inter):** page title 26px/800, −0.03em; Today figures 30px/800;
  panel figures 23px/800; list amounts 14.5px/700; labels 12.5px/500 in
  `muted`; captions 11.5px. Figures use tabular numerals.
- **Money:** the rupees lead; "Rs" is set at 0.56em, weight 600, 62% opacity,
  and the paisa at 0.6em, weight 600, 50% opacity. Built as a `MoneyText`
  component on `Intl.NumberFormat.formatToParts`, so it never re-parses a
  formatted string.

## Shared components

- **StatTile / KpiCard** gain `icon` (a lucide icon) and `tint` (indigo,
  emerald, amber or rose), plus two optional extras: `change` (a percentage
  and its direction, shown as a ▲/▼ chip) and `meter` (a percentage, a tint and
  a caption, shown as a thin bar). The DOM contract the tests rely on stays:
  label and figure are `<p>` elements inside the `Card` root with no `<div>`
  between.
- **StatGrid / KpiBand** become one panel: an optional header row (title and a
  scope chip, for example "Totals, All time") over cells divided by soft lines.
  KpiBand keeps its loading, error, refreshing and five-figure layouts.
- **Badge** becomes the dotted status pill.
- **Sidebar:** navy gradient; icons (already defined in `nav-model.ts`); the
  active item is a raised pill with an emerald bar and a soft glow; group names
  in sentence case; a count badge on Recovery; the user card at the bottom.
- **Top bar:** translucent surface with a blur; the search trigger (the
  existing command palette) with its Ctrl K hint; the theme switch; New sale.
  The theme switch keeps its three choices (Light, Dark, System) rather than
  the mockup's single sun button **(my call: System is the default today and
  should stay reachable)**.
- **DataTable:** header row on `surface-2`, sentence case, 12px `muted`; rows
  13px high padding; hovered row `surface-2`; money right-aligned.
- **Initials avatar:** two letters on one of four soft tints, chosen by a
  stable hash of the name, so a customer keeps their colour.
- **Charts:** sales bars in a navy tint (#D5DBEA light, #2A3354 dark) with
  today's bar solid navy (#4C5794 in dark); profit in emerald with a soft area
  fill; grid lines in `line-soft`. The accessible table versions stay.

## Dashboard

In order, as in the mockup:

1. **Heading:** "Dashboard", a date line with a calendar icon ("Saturday,
   14 November 2026, Asia/Karachi"), and Payments, Stock and New sale.
2. **Today panel:** Sales (change vs the same weekday last week; invoice count;
   how much went on credit), Received (change; receipt count; "including
   recoveries"), Cash in hand (today's cash in and out; the no-opening-balance
   warning when it applies), Gross profit (emerald figure; change; margin; net
   after today's expenses; a 7-day trend line).
3. **This month panel**, headed "This month" with a "1 to 14 Nov" chip and a
   link to the Profit and loss report: Sales (change vs the same days of last
   month; invoice count), Gross profit (margin bar), Expenses (share-of-sales
   bar, count), Net profit (emerald figure, margin bar; rose when a loss).
4. **Revenue and profit** chart with the 7/30/90-day switch, legend totals for
   the window (from the server's window summary, never summed in the browser),
   beside **Balances**: customers owe ("3 customers, 1 over 90 days"), owed to
   suppliers, and a stock-alert list naming each product with a Low or Out tag.
5. **Recent invoices** (initials, customer, invoice number and time, payment
   tag, amount) beside **Top products** (bars, for the chart window).
6. The remaining charts, restyled, in their current order: Money received,
   Outstanding by age, Expenses by category, Top customers, How money arrived,
   Order booker performance, Stock health.

Every figure keeps linking to the screen or report behind it, for the same
days.

A payment tag is read from the invoice: Cancelled when cancelled; otherwise
Paid when nothing is on credit, On credit when all of it is, Part paid in
between **(my call)**.

## Server additions

All to `GET /api/dashboard/summary`, computed by the server so the browser only
formats:

- `comparison.today`: sales, received and gross profit for the same local
  weekday one week earlier.
- `comparison.month`: sales for the first N days of last month, where N is
  today's day of the month (capped at that month's length).
- Percentage changes against those, one decimal, `null` when the earlier figure
  is zero (shown as "New" rather than an infinite rise) **(my call)**.
- `profit.month` margins: gross margin, net margin and expenses as a share of
  sales, one decimal, `null` when there were no sales.
- `profitTrend`: gross profit for each of the last 7 local days, for the trend
  line, from the same daily sales-and-cost query the Revenue and profit chart
  uses, run for a 7-day window **(my call: one grouped query, not seven profit
  calculations)**.
- `receivables.over90`: how many customers are in the over-90-days ageing band,
  from the same ageing query the chart uses.

And one new endpoint for the sidebar badge:

- `GET /api/recovery/attention` returns `{ count }`: customers whose cached
  recovery status is Warning or Needs a visit **(my call: Late alone is too
  common to badge)**. Behind the same permission as the Recovery screen;
  refreshed every few minutes, not on every page change.

## Sales invoices screen

- **Totals panel:** Total sales (indigo), Paid at sale (emerald, with a
  share-of-sales bar), On credit (amber), Invoices (indigo, with the average),
  Cancelled (rose, with drafts waiting); two wide cells over three.
- **Table:** invoice number and date; customer with initials and item count;
  Total, Paid and On credit right-aligned (credit in amber, "None" when zero);
  the payment tag; a row actions button.

## Other screens

Customers, Products, Suppliers, Stock, Payments, Expenses, Payroll, Recovery,
the customer ledger and the Reports overview: their figure bands get icons and
tints by the meaning table, and their tables get the shared table styling. No
layout changes. **(my call)** on each figure's icon, following the table.

## Sign-in

The same tokens: canvas page, the emerald "NT" mark, the form card with the
panel shadow, a navy primary button (emerald in dark). There is no mockup for
it **(my call)**.

## Smaller screens (my call)

The mockup is a 1366px laptop. Below 1024px the side-by-side panels stack and
the sidebar becomes the existing drawer. The Today and This month panels show
their four figures two by two down to phone width, as the figure strips do now.
The trend line drops below the Gross profit figure when the cell is narrow.
Tables keep scrolling sideways inside their panel.

## Figures and changes

A change shows one decimal unless it is whole ("12%", "8.2%"), with ▲ in
emerald for a rise and ▼ in rose for a fall **(my call)**. With no earlier
figure the chip reads "New". Only sales, received and gross profit carry
changes; expenses do not, so a rise never has to mean two things.

## Accessibility and motion

- Contrast as above; tags always carry a word; focus rings stay visible,
  drawn inside clipped panels.
- The theme switch fades colours over 200ms; nothing else animates on its own.
  Reduced-motion settings are respected.

## Left to the builder

Exact spacing within the existing scale, the icon for each module-screen
figure (following the meaning table), and the wording of minor captions.
