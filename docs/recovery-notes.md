# Recovery routes and the collector's challan

The sheet a collector carries: pick an area, get everyone on it who still owes
money, print it with a blank column to write collections into.

## What was added

| Piece | Where |
| --- | --- |
| `RecoveryArea` + `RouteDay` enum + `Customer.areaId` | `server/prisma/schema.prisma`, migration `20260914000000_recovery_areas` |
| Area CRUD (reference data) | `server/src/modules/recovery/recovery-area.*` |
| The challan derivation | `server/src/modules/recovery/recovery.service.ts` |
| The printable sheet | `server/src/modules/documents/recovery-challan-pdf.ts` |
| `GET /api/recovery-areas`, `GET /api/recovery/challan`, `.../challan/pdf` | `server/src/modules/recovery/recovery.routes.ts` |
| Screen, print dialog, settings panel | `client/src/features/recovery/` |

## The shape of a round

An area is a name plus the day it is walked — "Iqbal Town, Mondays". The name is
configurable data; the day is an enum, because a business names its own areas
but cannot invent an eighth weekday.

A customer's `areaId` is nullable with `ON DELETE SET NULL`: a walk-in belongs to
no round, existing customers start without one, and an area is deactivated
rather than deleted so nothing is lost either way. An inactive area stays on the
customers already assigned to it and only stops new assignments — the same rule
customer types and units follow.

The challan is always for **one** area. The day filter on the screen narrows the
*picker*, not the customers: a sheet spanning several rounds is not a round
sheet, and the printed header names one area and one day.

## The figures

Nothing on the sheet is a new derivation of money:

- **Outstanding** is `SUM(CustomerTransaction.amount)` — the same expression the
  credits screen, the dashboard and the invoice document use. Positive means the
  customer owes the business, and `HAVING … > 0` keeps settled and in-advance
  accounts off the sheet. Verified live: a challan's total matched the
  dashboard's receivables figure exactly.
- **Last payment** is the one genuinely new figure, read as `MAX(Payment.date)`
  rather than from the ledger. A cancelled invoice reverses its ledger entries
  but deliberately keeps its payment row, because the cash really was received —
  so `Payment` is the honest answer to "when did they last pay us". Money taken
  at the counter with a sale counts, because that writes a `Payment` row too.
  A customer who has never paid reads "Never", not a dash: it is the most useful
  thing on the row for deciding how hard to press, and a blank reads as missing
  data.

### The join that would have been wrong

`Payment` is read with a correlated scalar subquery, **not** a second
`LEFT JOIN` beside `CustomerTransaction`. Joining both fans out — every ledger
row is multiplied by every payment row — and `SUM(t.amount)` then reports a
customer with three payments as owing three times what they do. The integration
suite pins this with a customer who has several of each, and cross-checks the
result against `/api/credits/customers`.

## The sheet itself

A4 portrait, the same letterhead as the invoice, and the columns the brief
asked for: S.No, Customer Name, Address, Last Payment, Balance, Recovery.

It is a working document, not a statement, and the layout follows from that:

- **Recovery is deliberately empty.** It is the box a person writes into with a
  pen, against a wall.
- **Rows are taller than the invoice's**, for the same reason.
- **The totals row leaves Recovery blank too** — the collector adds up what they
  actually took and signs against their own figure, beneath "Recovered by" and
  "Received in office".
- Names and addresses wrap rather than truncate: a cut-off address can send
  someone to the wrong door.

## Access

Areas are configuration — read-open, admin-write, like categories and units.
The challan itself is open to Staff: walking a round is field work, and the
sheet carries nothing the credits screen does not already show them.

## A note on the brief

The brief asked to "follow the existing multi-tenant architecture". This system
is **single-tenant** — exactly one `Business` row, no tenant key on any model,
and no query scoped by one. The feature follows the architecture that is
actually here rather than inventing scoping that nothing else uses.
