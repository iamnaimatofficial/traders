# Phase 7 notes — reports, invoice PDF, Excel export

## Ten fixed reports, no report builder

The plan rules out a custom report builder, so `REPORT_KEYS` is a closed list and
each entry is a named query. An unknown key is rejected at validation rather than
returning an empty table — a report that silently produces nothing is worse than
one that says it does not exist.

| Group | Report | Filters honoured |
| --- | --- | --- |
| Sales | Daily sales | dates |
| Sales | Monthly sales | dates |
| Sales | Sales by customer | dates, search, customer |
| Sales | Sales by product | dates, search, product, category |
| Stock | Current stock | search, category |
| Stock | Low stock | search, category |
| Stock | Stock movement | dates, search, product, category |
| Credit | Customer outstanding | search, customer |
| Credit | Supplier outstanding | search, supplier |
| Profit | Gross profit | dates, search, product, category |

Each report declares which filters it honours, and the screen renders only those.
A customer picker above a stock report would be a control that does nothing,
which is worse than a missing one.

## One derivation, three renderings

A report returns its **column definitions** alongside its rows:

```
runReport() → ReportResult { columns, rows, totals, rangeLabel, currency, timezone }
                  ├── ReportTable      (browser)
                  ├── renderReportPdf  (documents/report-pdf.ts)
                  └── renderReportExcel(documents/report-excel.ts)
```

The three renderers are generic over those definitions, so adding a report adds
no rendering code — and, more to the point, the table, the sheet and the document
cannot format or total the same column three different ways. The phase gate is
that a report matches its underlying data for a given filter range; the way to
keep that true is to have one derivation rather than three.

Exports re-run `runReport` server-side with the query string the screen used.
Rows are never accepted from the client: that would let an export drift from the
data, and would let anyone put arbitrary figures on a company-branded document.

## The invoice document pipeline

The plan asks for `Invoice Service → Invoice DTO → Document Renderer → PDF`, and
that is literally the file layout:

| Step | File |
| --- | --- |
| Invoice service | `modules/invoices/invoice.service.ts` |
| DTO | `modules/documents/invoice-document.service.ts` |
| Renderer | `modules/documents/invoice-pdf.ts` |

The renderer receives a plain object and knows nothing about Prisma. It performs
no arithmetic on money — every figure on the page is a string the invoice service
produced — so the printed document cannot disagree with the invoice screen. A
second output format (a thermal-printer layout, an HTML preview) means another
renderer, not another query.

The logo is read through the storage abstraction rather than the filesystem, and
a logo pdfkit cannot decode — a WebP, which the uploader accepts — degrades to a
document without a logo rather than a failed download.

## Amount in words

`utils/amount-in-words.ts` works from the decimal **string**, holds the whole part
as a `bigint`, and rounds the fraction on its digits:

- the fractional part is spelled, not dropped — an invoice that loses the paisa
  is not usable;
- `.5` is fifty, `.05` is five;
- rounding carries: `9.999` is "Ten", not "Nine and One Hundred";
- `0.005 × 100` is `0.5000000000000001` as a float, so the rounding decision is
  made on the third digit rather than through a multiplication.

The archived prototype's version was deliberately not reused: it floors the
fraction away and operates on floats.

## A latent time-zone bug, found and fixed

Prisma maps `DateTime` to `timestamp` **without** a time zone (holding UTC) but
binds a JavaScript `Date` parameter as `timestamptz`. In hand-written SQL,
comparing the two makes PostgreSQL convert one side using the **session's**
`TimeZone` setting — whatever the database server happens to be configured with.

On the machine this was built on the session zone is `America/Los_Angeles`, and
the first date-filtered report quietly returned nothing for its closing day. The
same defect was already present in the dashboard's chart window queries, where a
wide trailing-N-day range had been hiding it.

`utils/sql.ts` now exposes `utcInstant(date)`, which emits
`('…Z'::timestamptz AT TIME ZONE 'UTC')` and takes the session setting out of the
comparison. It is used by every raw date bound in the reports and the dashboard.

Date bucketing was already correct — `i.date AT TIME ZONE 'UTC' AT TIME ZONE
<business zone>` states both zones explicitly — which is why the dashboard's
per-day grouping was right while its window was slightly wrong.

## Ranges are half-open

`dateTo` resolves to the start of the **following** local day, so a sale at 23:59
on the closing day is inside the range. Implemented as `<= dateTo` it would drop
the last day's trade, which an integration test pins directly.

## Profit uses the cost captured at sale time

`InvoiceItem.purchasePrice` is snapshotted when the sale is posted, and the profit
report uses it rather than the product's current cost. Using today's cost would
restate the profit of every historical sale the moment a price changed; a test
changes a product's purchase price after a sale and asserts the report does not
move.

The invoice-level discount is deliberately **not** apportioned across lines. The
plan forbids inventing accounting rules, and the MVP captures no basis for
splitting it.

## Excel writes numbers, not text

Money and quantity cells hold numbers with a display `numFmt`, not formatted
strings. A spreadsheet whose totals cannot be re-summed is a screenshot with
extra steps. This is the one place a money string is deliberately converted to a
float, because a spreadsheet cell *is* a float — the stored value keeps its full
precision, and `Decimal(14,2)` sits inside a double's exact integer range once
scaled.

Above the table sit the shop's letterhead (logo, name, address and phones) and the
title, description, period, currency and generation time, so a file that leaves
the app still says whose it is and what it covers. The header row follows, frozen —
its row number depends on whether there is a logo, so tests find it from the frozen
pane — and the totals row follows the data. A spreadsheet has no time zone, so a
date and time is written as the shop's clock showed it, the time the screen and the
PDF print. Text columns are sized to what they hold, up to 50 characters, and wrap.

## Truncation is stated, never implied

A report has a 5000-row ceiling, defaulting to 1000. When it is reached,
`truncated` is set and the screen, the PDF and the sheet each say the totals cover
only the rows shown. A partial total presented as a complete one is the worst
failure a report can have.

## Print, Export PDF, Export Excel

Three controls, one document. `format=pdf` is sent as an attachment; the Print
control adds `inline=true` and opens the same PDF in a new tab, where the browser's
viewer prints it. Printing the web layout instead would produce a page whose
pagination, headers and totals are decided by a print stylesheet rather than by
the document itself.

All three are plain links: the request carries the session cookie and the server
sets the disposition. Nothing is assembled in the browser, so a large report
cannot fail silently in memory.

## Access

Reports and the invoice PDF are readable by any signed-in user. Every report is a
shaped view of a screen Staff can already open — the invoice list, stock levels,
the credit balances — so a role gate here would restrict the presentation without
restricting the data.

## Tests

| Suite | Count |
| --- | --- |
| `tests/unit/amount-in-words.test.ts` | 15 |
| `tests/unit/document-format.test.ts` | 15 |
| `tests/unit/document-render.test.ts` | 18 |
| `tests/integration/reports.test.ts` | 50 |
| `client/src/features/reports/reports-page.test.tsx` | 13 |

The integration tests deliberately avoid hard-coded figures where they can:
`sales-daily` is checked against `/api/invoices`, `stock-current` against
`/api/stock`, `credit-customers` against `/api/credits/customers`, and the
exported spreadsheet cell-by-cell against the JSON report it was generated from.
A shared bug would have to corrupt both derivations identically to pass.

## The invoice document: layout, the standing note, and the blank-page bug

The template follows the paper sales invoice the trade already uses, so a
customer who has signed a hundred of those recognises this one: a boxed
letterhead with **Sales Invoice** in its own cell, the customer and invoice
facts beneath, a fully ruled items grid (`#`, Code, Description, Qty, Unit,
Rate, Amount) closed by a total row, then the standing note beside a balance
box — *this invoice, previous balance, total balance, cash received, balance
due* — the amount in words ("Rupees: … Only"), and two signature rules. A
cancelled invoice carries a diagonal CANCELLED watermark on every page as well
as the label in the header.

**Previous balance** is the customer's ledger summed *before the invoice row's
`createdAt`*. The invoice's own entries are written in the same transaction,
so everything earlier is exactly the history that preceded the sale; later
entries — including a cancellation's reversals — are excluded, so a reprint
says what the original said. Total balance and balance due are then derived
with `Prisma.Decimal` in the document service, the one place the DTO adds
figures rather than copying them.

**The standing note** ("Please check the stock and amount against this bill on
the spot…") is `Business.invoiceNote`. It is data because its wording — and its
language — belongs to the shop, not the release. The migration defaults it so
existing installations print it immediately; clearing it in settings prints
nothing.

**Why exports produced blank pages.** pdfkit's line wrapper appends a page
whenever text *starts* below `page.maxY()`. `paginate` stamps the footer inside
the bottom margin — below that line by definition — twice per page, and each
stamp added a page. A one-page invoice therefore printed as three, and the
report export did the same. `paginate` now removes the bottom margin while it
writes and restores it after; `countPages` lets the renderer tests assert an
exact page count so the regression cannot return silently.

**Print preview.** The invoice screen no longer hands the PDF to a new tab and
hopes. `InvoicePrintDialog` fetches the bytes, previews them in a frame, and
prints the frame. Browsers cannot say whether a printer is connected, but they
can fail to print, and that is treated as "no printer here": the dialog
downloads the PDF and tells the user to print it from a machine that has one.
A plain **Download PDF** link (`?download=true`) covers the same case without
opening the preview.
