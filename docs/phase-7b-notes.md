# Phase 7b notes — units of measure, multi-unit products, line discounts, POS-style sale screen

## Units are reference data

`Product.unit` was free text: "pcs" on one product, "Pcs" on the next, "pieces"
on a third. It is now a foreign key to a `Unit` table managed under Settings →
Reference data, beside categories and customer types, with the same rules:
case-insensitive unique names, deactivation instead of deletion, a usage count
so an administrator can judge impact. First-run setup and the seed create a
standard set — pcs, pkt, box, bundle, ctn, dozen, kg, g, ltr, btl, bag — and
the migration adds any name the catalogue already used, so no product is left
without a unit.

The product API still accepts `unit: "ctn"` by name as well as `baseUnitId`,
so the demo seed and older clients keep working; either way the unit must
exist in Settings.

## One stock figure, several selling units

A product has a **base unit** — what stock is counted in and what the prices on
the product itself are per — and may have **selling units** (`ProductUnit`): a
carton of 24, a bundle of 12, each with a conversion to the base unit, its own
selling and wholesale price, and its own barcode.

Stock stays one number in the base unit. Selling two cartons of 24 deducts 48
pieces; cancelling the sale returns 48. Nothing is derived on the way in or
out: the invoice line stores `baseQuantity = quantity × conversion` and both
the stock movement and the reversal use that stored figure.

Prices are **configured per unit, not multiplied**. A carton's price is whatever
the shop set for a carton, which is rarely 24 × the piece price. The sale screen
loads the configured price when the unit changes and leaves it editable, as it
always was.

Barcodes are unique across the whole catalogue, product-level and unit-level
alike, because a scanner must resolve a code to exactly one thing. A
unit-level barcode resolves to the product *and* the unit, so a scanned carton
is added as a carton without the cashier being asked.

## Invoice lines snapshot the unit

`InvoiceItem` now carries `unitName`, `conversion` and `baseQuantity` alongside
the product name and SKU it already snapshotted. Repacking a product later —
changing a carton from 24 to 30 — does not rewrite what an earlier sale moved,
and a reprint of that invoice says what the original said. Historical lines
were backfilled as one base unit each, so nothing about them changed.

`purchasePrice` on the line is now the **cost per sold unit** (piece cost ×
conversion). The profit report's `quantity × purchasePrice` therefore stays
right whatever unit was sold, and the sales-by-product report sums
`baseQuantity` so a carton and a piece of the same product add up.

## Line discounts, then the invoice discount

Each line may carry a discount, entered as a fixed amount or a percentage of
the line subtotal. The stored line has `lineSubtotal`, `discountType`,
`discountValue` (as entered), `discount` (the money actually taken off) and
`lineTotal`. The invoice gains `itemDiscount`, the sum of the line discounts.

The hierarchy, identical on the screen, in the database and on the PDF:

```
line subtotal   = quantity × unit price
line discount   = percentage of the line subtotal, or a fixed amount
line total      = line subtotal − line discount
subtotal        = Σ line subtotals
item discount   = Σ line discounts
total           = subtotal − item discount − invoice discount
```

A discount may not exceed its line, a percentage may not exceed 100, and the
invoice discount is measured against the total *after* line discounts. The
browser clamps while the operator types; the server refuses and names the
line. Existing invoices have zero line discounts, so their totals are
unchanged.

## The sale screen

Lines are a table — product, unit, quantity, unit price, subtotal, discount,
total — rather than a stack of cards. Quantity has − / + steppers as well as
direct entry, and the stock hint under it is expressed in the chosen unit
("10 ctn available", worked out from the base-unit figure and the conversion).
The hint is advisory; the server checks stock in base units on save.

Three ways to add a product, all keyboard-first:

- **Scan box.** A scanner is a keyboard that types a code and presses Enter.
  A unit-level barcode adds that unit; a product barcode or SKU adds the base
  unit; scanning the same product-and-unit again bumps the quantity.
- **Ctrl+P picker.** Type to search by name, SKU or barcode; ↑ ↓ to move;
  Enter adds a single-unit product outright and shows the units of a
  multi-unit one for a second Enter. The picker stays open for the next
  product and clears its search. The browser's print shortcut is suppressed on
  this one screen only — it has nothing to print.
- **The per-line dropdowns**, for correcting a choice.

The same product in a different unit is a different line; the same product in
the same unit is a quantity bump. The summary reads Subtotal → Product
discounts → Invoice discount → Total, then the payment block the screen
already had (cash received, change due, paid now, method, on credit).

## What was left out on purpose

Draft invoices, tax and shipping lines were in the brief and are not built.
None of them exists in the schema or the business, and each would add
accounting rules the shop does not use. They can be added later without
disturbing anything here.
