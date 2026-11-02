# Bulk stock entry

Receive stock for many products in one go — a delivery, a supplier's invoice. Found on
**Stock → Bulk entry**, for anyone with the *Record stock movements* permission.

## Using it

1. Optionally choose the **supplier** and write a **note** (an invoice number, say). The
   note is written on every movement in the delivery.
2. **Add products** with the box at the top: type a name or SKU, or scan a barcode. Each
   choice is a product *in a unit*, so "Rice 5kg · ctn" and "Rice 5kg · bag" are separate
   rows in the list, and scanning a carton's barcode adds the carton.
   Adding the same product and unit again adds one to its quantity.
3. Set each line's **quantity** and **cost per unit**. The cost starts as the product's
   purchase price (times the pack size, for a carton) and follows the unit until you type
   one yourself. Clear it for stock that simply turned up: no purchase is recorded for
   that line.
4. **Record stock.** The result shows what each product now holds, the total cost, and
   each product's new cost price.

Each row shows what the product holds now and what it will hold after this delivery.

## What gets recorded

For each line exactly what recording that one stock entry on its own does:

- the quantity is converted to the product's base unit (a carton of 10 is 10 bags), using
  the product's own packing, never a figure from the browser;
- a line with a cost is a **purchase**: its cost is averaged into the product's cost price,
  weighted by what is on hand;
- with a **supplier** named, the cost of every line is added to what you owe them, one
  ledger entry per line pointing back at its movement. So every line needs a cost.

The arithmetic is the same code as the single entry (`convertEntered`,
`weightedAverageCost`), and an integration test enters the same lines both ways and
compares the results.

A product may appear on more than one line (received in cartons and in bags). Lines are
worked through in order against a running figure for each product, as two entries made
one after the other would be.

Only stock *entries* can be received this way. Opening stock, returns and adjustments are
one-product corrections with rules of their own and are recorded one at a time. Opening
stock for a whole catalogue is done with the product import.

## Safety

- **All or nothing.** Every line is checked first and every problem is reported on its own
  line (an inactive product, a unit the product is not sold in, a missing cost). Only a
  delivery with no problems is written, in a single transaction.
- **Once.** The form makes a batch id when it opens and stamps it on every movement
  (`referenceType = BULK_ENTRY`, `referenceId = batch id`). Sending the same delivery
  again — a double click, a retry after a dropped connection — returns what the first send
  did instead of receiving the goods twice. After a failed attempt the retry uses the same
  id; starting a new delivery makes a new one.
- **No lost updates.** The products are locked before they are read, so a sale or another
  entry happening at the same moment is waited for, not overwritten.
- At most **200 lines** per delivery.

## Speed

A delivery is written in a handful of statements however many lines it has: one lock and
read, one update of every product, one batch of movements and one batch of supplier
entries. On a hosted database that is the same few round trips for 5 lines or 150.

## Endpoint

`POST /api/stock/movements/bulk` — needs `stock.record`.

```json
{
  "batchId": "uuid",
  "supplierId": "uuid (optional)",
  "notes": "text (optional)",
  "lines": [{ "productId": "uuid", "unitId": "uuid (omit for the base unit)", "quantity": "24", "unitCost": "2300 (optional)" }]
}
```

`201` with the result for a delivery recorded now, `200` with `replayed: true` for one
already recorded under that batch id, `422` with `lines.N.field` messages when any line is
wrong.
