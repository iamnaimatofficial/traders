# Phase 6 notes — dashboard

## A day belongs to the shop, not to the server

Every timestamp is stored as a UTC instant, so "today's sales" has no answer until
something states which zone the day belongs to. `Business.timezone` (new column,
editable in settings) supplies it.

Without this the figure would silently follow whatever the server clock happens to
be. On this machine the server sits in `Asia/Dubai` (+4) while the shop trades in
`Asia/Karachi` (+5) — enough to file an hour of every evening's trade on the wrong
day, and enough that nobody would notice until the totals were queried a second
time.

Boundary arithmetic lives in `src/utils/date-range.ts`, deliberately pure and
free of database access, because it is the part most likely to be subtly wrong.
25 unit tests pin it against known instants, including:

- an instant one millisecond before local midnight, and one exactly at it;
- a **23-hour day** where a zone springs forward and a **25-hour day** where it
  falls back;
- `Pacific/Chatham`, whose offset is +12:45 rather than a whole hour;
- a month that begins in the previous UTC month.

The offset is resolved in two passes, because the offset itself depends on the
instant being resolved. One pass is correct on ordinary days and wrong on the two
days a year a zone changes.

## Aggregation happens in PostgreSQL

Nothing is summed in the browser and nothing is cached. The plan's rule is that a
displayed number must trace to persisted data, and the way to keep that true is
never to let a total exist anywhere but in a query.

Two endpoints rather than one:

| Endpoint | Serves |
| --- | --- |
| `GET /api/dashboard/summary` | Headline figures, recent invoices, low stock |
| `GET /api/dashboard/charts?days=N` | Sales overview series, top products |

Split so changing the chart window refetches the charts alone. A single endpoint
would make the headline figures flash on every period change, and a chart failure
would blank the whole page — an integration test covers that second case
specifically.

`days` is a bounded choice (7 / 30 / 90), not an open number, so no request can
ask the database to bucket several years of sales.

## Two rules run through every figure

**Cancelled invoices are not sales.** Every revenue figure filters on
`status = 'POSTED'`. A cancelled invoice has had its stock and ledger reversed;
counting its total as turnover would overstate the business. It still appears in
*recent invoices*, marked cancelled — that is history, not revenue. Verified live:
a cancelled 11,000 sale shows in the list while today's total reports only the
2,750 that stands.

**Receivables and payables sum positive balances only.** Netting an advance held
for one customer against what another owes would hide both, and neither figure
would then match its own ledger.

## Days with no sales are zeroes, not gaps

The series is zero-filled across the whole window before it reaches the client.
Left unfilled, the chart would join across missing days and imply trade that never
happened.

## Chart decisions

Both charts show one measure each, so each uses **one hue** — `#3449B0`, checked
with the palette validator against the `#FCFCFC` surface for lightness band and
contrast. Colouring the product bars by rank would encode length twice: the bar
already shows which is biggest, and products have no natural order for a ramp to
represent.

Other choices worth recording:

- **No dual axis.** Invoice count is not plotted beside revenue; two scales on one
  plot invent a relationship the data does not contain. The count is on hover.
- **Solid hairline gridlines**, horizontal only on the time series and vertical
  only on the bars — along the measured axis in each case. Dashed grids read as
  "threshold" when they are just scaffolding.
- **Horizontal bars** for products, because the names are long and rotated labels
  are the usual way that chart fails.
- **Selective direct labels.** The area chart labels its peak, not every point;
  the bar chart lists exact figures beneath it, which doubles as the readable
  version.
- **Status colour is never alone.** Low-stock and out-of-stock badges carry text.
  The validator flags the amber/red pair as close under deuteranopia, which is
  exactly why the label matters.
- **A table for every chart.** Recharts emits SVG a screen reader cannot read as
  data, so each figure carries a visually-hidden table of the same numbers.

## Verification

Cross-checked live against the screens the figures come from:

| Figure | Dashboard | Source screen |
| --- | --- | --- |
| Receivables | 80,576 | Credits screen 80,576 |
| Low / out of stock | 1 / 1 | Stock screen 1 / 1 |

Both agree because both read the same ledgers and the same stock rows — there is
no second calculation to drift.
